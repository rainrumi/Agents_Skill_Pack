"use strict";

const el = id => document.getElementById(id);
const statuses = { pending: "未承認", approved: "承認済み", unknown: "不明" };
const tabIds = ["read", "compare", "changes-only"];
const openGroups = new Set();
const isStatic = document.querySelector('meta[name="plan-viewer-static"]') !== null;
const mobileLayout = matchMedia("(max-width: 700px), (max-width: 960px) and (pointer: coarse)");
let plans = [];
let selectedId = null;
let plan = null;
let difference = null;
let view = "read";
let sidebarClosed = false;
let mobileListClosed = false;
let pendingCount = 0;
let planRequest;
let comparisonRequest;

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content != null) element.textContent = content;
  if (className) element.className = className;
  return element;
}

async function request(route, params, signal) {
  if (isStatic) {
    signal?.throwIfAborted();
    const archive = globalThis.planViewerArchive;
    if (!archive?.comparisons) throw new Error("静的データを読み込めません。ZIP全体を展開してください。");
    if (route === "/api/plans") return archive.plans;
    const entry = archive.byId[params.id];
    if (!entry) throw new Error("計画書が見つかりません。");
    if (route === "/api/plan") return { ...entry, ...archive.details[params.id] };
    const comparison = archive.comparisons[params.id]?.[params.code];
    if (!comparison) throw new Error("比較するコードが見つかりません。");
    return comparison;
  }
  const response = await fetch(`${route}?${new URLSearchParams(params)}`, { signal });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "読み込みに失敗しました。");
  return payload;
}

function normalized(text) {
  return text.normalize("NFKC").toLocaleLowerCase("ja");
}

function visiblePlans() {
  const words = normalized(el("search").value).trim().split(/\s+/).filter(Boolean);
  return plans.filter(item => words.every(word => item.search.includes(word)));
}

function renderList() {
  const visible = visiblePlans();
  const searching = Boolean(el("search").value.trim());
  const list = el("plans");
  list.replaceChildren();
  for (const [status, label] of Object.entries(statuses)) {
    const matching = visible.filter(item => item.status === status);
    const group = node("details", null, "plan-group");
    group.id = `group-${status}`;
    group.open = searching ? matching.length > 0 : openGroups.has(status);
    const heading = node("summary");
    heading.append(node("span", label));
    const badge = node("span", matching.length, status === "pending" && matching.length ? "badge" : "group-count");
    badge.setAttribute("aria-label", `${matching.length}件`);
    heading.append(badge, node("span", null, "chevron"));
    heading.addEventListener("click", () => {
      if (group.open) openGroups.delete(status);
      else openGroups.add(status);
    });
    const entries = node("div", null, "group-plans");
    for (const item of matching) {
      const button = node("button", item.title, "plan");
      button.type = "button";
      button.dataset.id = item.id;
      entries.append(button);
    }
    if (!matching.length) entries.append(node("p", "該当なし", "notice group-empty"));
    group.append(heading, entries);
    list.append(group);
  }
  if (searching && !visible.length) list.append(node("p", "該当する計画書はありません。", "notice"));
  markSelection();
}

function renderSidebar() {
  const isMobile = mobileLayout.matches;
  const closed = isMobile ? mobileListClosed : sidebarClosed;
  el("workspace").classList.toggle("sidebar-closed", closed);
  el("open-sidebar").hidden = !closed;
  el("pending").hidden = closed || pendingCount === 0;
  el("sidebar-pending-count").hidden = pendingCount === 0;
  el("open-sidebar").setAttribute(
    "aria-label",
    pendingCount ? `計画書一覧を開く、未承認${pendingCount}件` : "計画書一覧を開く",
  );
  el("close-sidebar").setAttribute("aria-expanded", String(!closed));
  el("sidebar").inert = closed;
  el("main").inert = isMobile && !closed;
}

function showMobilePlan() {
  mobileListClosed = true;
  renderSidebar();
  window.scrollTo(0, 0);
  el("main").focus({ preventScroll: true });
}

function markSelection() {
  for (const button of el("plans").querySelectorAll("button")) {
    if (button.dataset.id === selectedId) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

function appendInline(parent, text) {
  const markup = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)/g;
  let offset = 0;
  for (const match of text.matchAll(markup)) {
    parent.append(text.slice(offset, match.index));
    if (match[1]) parent.append(node("code", match[1]));
    else if (match[2]) parent.append(node("strong", match[2]));
    else {
      const link = /^https?:\/\//i.test(match[4]) ? node("a", match[3]) : null;
      if (link) {
        link.href = match[4];
        parent.append(link);
      } else parent.append(match[0]);
    }
    offset = match.index + match[0].length;
  }
  parent.append(text.slice(offset));
}

function renderOverview({ assignee, changes } = {}) {
  const owner = el("overview-assignee");
  owner.replaceChildren();
  appendInline(owner, assignee || "記載なし");
  const content = el("overview-changes");
  content.replaceChildren();
  if (!changes?.length) {
    content.textContent = "記載なし";
  } else if (changes.length === 1) {
    appendInline(content, changes[0]);
  } else {
    const list = node("ul");
    for (const description of changes) {
      const item = node("li");
      appendInline(item, description);
      list.append(item);
    }
    content.append(list);
  }
}

function renderMarkdown(body) {
  const content = document.createDocumentFragment();
  let fence = null;
  let code = [];
  let paragraph = [];
  const lists = [];
  let skippedTitle = false;
  let table = null;
  const flushParagraph = () => {
    if (paragraph.length) {
      const text = node("p");
      appendInline(text, paragraph.join("\n"));
      content.append(text);
      paragraph = [];
    }
  };
  const flushCode = () => {
    const block = node("pre", null, "code-block");
    block.append(node("code", code.join("\n")));
    content.append(block);
    code = [];
  };
  const lines = body.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        flushCode();
        fence = null;
      } else code.push(line);
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const listItem = /^(\s*)([-+*]|\d+[.)])\s+(.+)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    const cells = line.trim().startsWith("|") && line.trim().endsWith("|");
    if (!cells) table = null;
    if (!listItem && line.trim()) lists.length = 0;
    if (marker || heading || listItem || quote || cells || !line.trim()) flushParagraph();
    if (marker) fence = marker[1];
    else if (heading) {
      if (heading[1].length === 1 && !skippedTitle) {
        skippedTitle = true;
        continue;
      }
      const section = node(`h${Math.max(3, Math.min(6, heading[1].length + 1))}`);
      appendInline(section, heading[2]);
      content.append(section);
    } else if (listItem) {
      const indent = listItem[1].replace(/\t/g, "    ").length;
      const tag = /^\d/.test(listItem[2]) ? "ol" : "ul";
      while (lists.length && lists.at(-1).indent > indent) lists.pop();
      if (lists.at(-1)?.indent === indent && lists.at(-1).element.tagName.toLowerCase() !== tag) lists.pop();
      if (!lists.length || lists.at(-1).indent < indent) {
        const element = node(tag);
        const container = lists.at(-1)?.element.lastElementChild || content;
        container.append(element);
        lists.push({ indent, element });
      }
      const item = node("li");
      const task = /^\[([xX ])\]\s+(.+)$/.exec(listItem[3]);
      if (task) {
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.checked = task[1].toLowerCase() === "x";
        checkbox.disabled = true;
        checkbox.setAttribute("aria-label", checkbox.checked ? "完了" : "未完了");
        item.append(checkbox);
      }
      appendInline(item, task ? task[2] : listItem[3]);
      lists.at(-1).element.append(item);
    } else if (quote) {
      const block = node("blockquote");
      appendInline(block, quote[1]);
      content.append(block);
    } else if (cells && (table || /^\s*\|(?:\s*:?-+:?\s*\|)+/.test(lines[index + 1] || ""))) {
      const header = !table;
      if (header) {
        table = node("table");
        content.append(table);
      } else if (/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line)) continue;
      const row = table.insertRow();
      for (const cell of line.trim().slice(1, -1).split("|")) {
        const value = node(header ? "th" : "td");
        appendInline(value, cell.trim());
        row.append(value);
      }
    } else if (line.trim()) paragraph.push(line);
  }
  flushParagraph();
  if (fence) flushCode();
  el("body").replaceChildren(content);
}

function options(select, items) {
  select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
}

function versionsForSelect() {
  return plan.versions.map(version => [
    version.id, `${version.date} · ${version.subject} · ${version.id.slice(0, 7)}`,
  ]);
}

function updateOlderVersions(preferred) {
  const versions = versionsForSelect();
  const newerIndex = versions.findIndex(([id]) => id === el("after").value);
  const eligible = versions.slice(newerIndex + 1);
  options(el("before"), eligible);
  if (eligible.some(([id]) => id === preferred)) el("before").value = preferred;
}

function configureComparison() {
  const historyOption = plan.versions.length && (!plan.matchesLatest || plan.versions.length > 1);
  const kinds = plan.embedded.map((label, index) => [`code:${index}`, `コード · ${label}`]);
  if (historyOption) kinds.unshift(["history", "計画書の履歴"]);
  options(el("kind"), kinds);
  for (const id of tabIds.slice(1)) {
    el(id).disabled = !kinds.length;
    el(id).title = kinds.length ? "" : "比較できる版がありません";
  }
  el("kind-field").hidden = kinds.length < 2;
  const versions = versionsForSelect();
  options(el("after"), [["working", "現在のファイル"], ...versions.slice(0, -1)]);
  updateOlderVersions(plan.matchesLatest ? versions[1]?.[0] : versions[0]?.[0]);
  el("version-settings").open = false;
  if (!kinds.length) view = "read";
}

function renderView() {
  for (const id of tabIds) {
    el(id).setAttribute("aria-selected", String(id === view));
    el(id).tabIndex = id === view ? 0 : -1;
  }
  el("body").hidden = view !== "read";
  el("comparison").hidden = view === "read";
  if (view !== "read") el("comparison").setAttribute("aria-labelledby", view);
}

async function selectPlan(id) {
  planRequest?.abort();
  comparisonRequest?.abort();
  comparisonRequest = null;
  selectedId = id;
  plan = null;
  difference = null;
  markSelection();
  el("selected").hidden = true;
  el("message").hidden = false;
  el("message").textContent = id ? "計画書を読み込み中…" : "計画書を選択してください。";
  if (!id) return;
  const controller = new AbortController();
  planRequest = controller;
  try {
    const loaded = await request("/api/plan", { id }, controller.signal);
    if (controller.signal.aborted) return;
    plan = loaded;
    el("title").textContent = plan.title;
    el("path").textContent = plan.id;
    el("status").textContent = statuses[plan.status];
    el("status").dataset.status = plan.status;
    renderOverview(plan.overview);
    renderMarkdown(plan.body);
    configureComparison();
    renderView();
    el("message").hidden = true;
    el("selected").hidden = false;
    if (view !== "read") loadComparison();
  } catch (error) {
    if (!controller.signal.aborted) el("message").textContent = error.message;
  }
}

function diffCell(line, kind, previous, next) {
  const cell = node("div", null, `diff-cell ${line ? kind : "empty"}`);
  if (line) {
    if (kind !== "context") {
      cell.classList.toggle("joined-above", previous?.[0] === line[0] - 1);
      cell.classList.toggle("joined-below", next?.[0] === line[0] + 1);
    }
    const marker = node("span", { added: "+", removed: "−" }[kind], "diff-mark");
    if (kind === "context") marker.setAttribute("aria-hidden", "true");
    else {
      marker.setAttribute("role", "img");
      marker.setAttribute("aria-label", kind === "added" ? "追加" : "削除");
    }
    const number = node("span", line[0], "number");
    number.setAttribute("aria-hidden", "true");
    cell.append(marker, number, node("code", line[1] || "\u00a0"));
  } else cell.setAttribute("aria-hidden", "true");
  return cell;
}

function renderDifference() {
  const rows = document.createDocumentFragment();
  const sections = document.createDocumentFragment();
  el("additions").textContent = `+${difference.additions} 行`;
  el("removals").textContent = `−${difference.removals} 行`;
  for (const [label, index] of difference.sections) {
    const button = node("button", label);
    button.type = "button";
    button.addEventListener("click", () => {
      const row = el(`diff-line-${index}`);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    });
    sections.append(button);
  }
  if (!difference.sections.length) sections.append(node("span", "変更なし", "notice"));
  for (const [index, [operation, old, current]] of difference.rows.entries()) {
    const changed = operation !== "equal";
    if (view === "changes-only" && !changed) continue;
    const previous = difference.rows[index - 1];
    const next = difference.rows[index + 1];
    const prevChanged = previous && previous[0] !== "equal" ? previous : [];
    const nextChanged = next && next[0] !== "equal" ? next : [];
    const row = node("div", null, changed ? "diff-row changed" : "diff-row");
    if (view === "changes-only" && previous?.[0] === "equal" && rows.childElementCount) {
      row.classList.add("after-omitted-lines");
    }
    row.id = `diff-line-${index}`;
    row.tabIndex = -1;
    row.append(
      diffCell(old, changed ? "removed" : "context", prevChanged[1], nextChanged[1]),
      diffCell(current, changed ? "added" : "context", prevChanged[2], nextChanged[2]),
    );
    rows.append(row);
  }
  el("sections").replaceChildren(sections);
  el("rows").replaceChildren(rows);
  el("diff-board").scrollTop = 0;
}

async function loadComparison() {
  comparisonRequest?.abort();
  const controller = new AbortController();
  comparisonRequest = controller;
  difference = null;
  el("diff").hidden = true;
  el("compare-message").hidden = false;
  el("compare-message").textContent = "差分を読み込み中…";
  const kind = el("kind").value;
  const isHistory = kind === "history";
  el("version-settings").hidden = !isHistory;
  el("old-label").textContent = isHistory ? "旧版" : "変更前";
  el("new-label").textContent = isHistory ? "新版" : "変更後";
  el("old-version").textContent = isHistory ? el("before").selectedOptions[0].textContent : "";
  el("new-version").textContent = isHistory ? el("after").selectedOptions[0].textContent : "";
  const params = isHistory
    ? { id: plan.id, before: el("before").value, after: el("after").value }
    : { id: plan.id, code: kind.slice("code:".length) };
  try {
    const loaded = await request("/api/compare", params, controller.signal);
    if (controller.signal.aborted) return;
    difference = loaded;
    renderDifference();
    el("compare-message").hidden = true;
    el("diff").hidden = false;
  } catch (error) {
    if (!controller.signal.aborted) el("compare-message").textContent = error.message;
  } finally {
    if (comparisonRequest === controller) comparisonRequest = null;
  }
}

async function start() {
  try {
    plans = (await request("/api/plans")).map(item => ({
      ...item, search: normalized(`${item.title} ${item.id} ${item.body}`),
    }));
    pendingCount = plans.filter(item => item.status === "pending").length;
    el("pending-count").textContent = String(pendingCount);
    el("sidebar-pending-count").textContent = String(pendingCount);
    renderSidebar();
    if (pendingCount) openGroups.add("pending");
    if (plans.length) openGroups.add(plans[0].status);
    renderList();
    if (plans.length) await selectPlan(plans[0].id);
    else {
      el("message").textContent = "計画書が見つかりません。";
      if (mobileLayout.matches) showMobilePlan();
    }
  } catch (error) {
    el("message").textContent = error.message;
    if (mobileLayout.matches) showMobilePlan();
  }
}

el("plans").addEventListener("click", event => {
  const button = event.target.closest("button[data-id]");
  if (!button) return;
  if (mobileLayout.matches) showMobilePlan();
  if (button.dataset.id !== selectedId || !plan) selectPlan(button.dataset.id);
});
el("search").addEventListener("input", renderList);
el("close-sidebar").addEventListener("click", () => {
  if (mobileLayout.matches) {
    showMobilePlan();
    el("open-sidebar").focus({ preventScroll: true });
    return;
  }
  sidebarClosed = true;
  renderSidebar();
  el("open-sidebar").focus({ preventScroll: true });
});
el("open-sidebar").addEventListener("click", () => {
  if (mobileLayout.matches) {
    mobileListClosed = false;
    renderSidebar();
    const current = el("plans").querySelector('button[aria-current="true"]');
    (current?.getClientRects().length ? current : el("close-sidebar")).focus({ preventScroll: true });
    return;
  }
  sidebarClosed = false;
  renderSidebar();
  el("close-sidebar").focus({ preventScroll: true });
});
mobileLayout.addEventListener("change", renderSidebar);
el("pending").addEventListener("click", () => {
  openGroups.add("pending");
  el("search").value = "";
  renderList();
  const summary = el("group-pending").querySelector("summary");
  summary.focus();
  summary.scrollIntoView({ block: "nearest" });
});
for (const id of tabIds) {
  el(id).addEventListener("click", () => {
    if (view === id) return;
    view = id;
    renderView();
    if (view === "read") return;
    if (difference) renderDifference();
    else if (!comparisonRequest) loadComparison();
  });
}
el("view-tabs").addEventListener("keydown", event => {
  const tabs = tabIds.map(el).filter(tab => !tab.disabled);
  const current = tabs.indexOf(event.target);
  if (current < 0) return;
  const next = {
    ArrowLeft: (current - 1 + tabs.length) % tabs.length,
    ArrowRight: (current + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs[next].focus();
  tabs[next].click();
});
for (const id of ["kind", "before"]) el(id).addEventListener("change", loadComparison);
el("after").addEventListener("change", () => {
  updateOlderVersions(el("before").value);
  loadComparison();
});
renderSidebar();
start();
