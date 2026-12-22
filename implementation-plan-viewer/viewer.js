"use strict";

const el = id => document.getElementById(id);
const statuses = { pending: "未承認", approved: "承認済み", unknown: "不明" };
const tabIds = ["read", "changes-only", "member-memo"].filter(id => el(id));
const fullCodeHeading = /^(?:■\s*)?実装予定のコード$/;
const openGroups = new Set();
const isStatic = document.querySelector('meta[name="plan-viewer-static"]') !== null;
const mobileLayout = matchMedia("(max-width: 700px), (max-width: 960px) and (pointer: coarse)");
const archive = globalThis.planViewerArchive;
const staticCatalog = archive?.catalog;
const staticFiles = new Map();
const staticLoads = new Map();
const plansById = new Map();
const listGroups = new Map();
const searchIndex = new Map();
const comparisonViews = new Map();
const comparisonSlots = { read: [], "changes-only": [], "member-memo": [] };
const renderedTabs = new Set();
const readingStyles = new Map();
const nextReadingStyles = new Map();
const readingRects = new Map();
const readingHeadings = new Map();
const topbar = document.querySelector(".topbar");
const readingBlendDistance = 48;
const staticFileLimit = 6;
const searchBatchSize = 20;
const searchParallelism = 4;
let plans = [];
let listReady = false;
let searchNotice;
let searchVersion = 0;
let searchActive = false;
let searchWork;
let selectedId = null;
let plan = null;
let view = "read";
// プロジェクトごとに前回の閲覧先を分ける。
const readingKey = "plan-viewer:" + location.pathname;

function previousReading() {
  try { return JSON.parse(localStorage.getItem(readingKey)) || {}; }
  catch { return {}; }
}
let sidebarClosed = false;
let mobileListClosed = false;
let pendingCount = 0;
let planRequest;
let readingScripts = [];
let readingSteps = [];
let readingFrame = 0;
let readingTitle;
const readingHeightObserver = new ResizeObserver(entries => {
  const changed = [];
  for (const record of entries) {
    const entry = readingHeadings.get(record.target);
    if (!entry) continue;
    const height = record.borderBoxSize?.[0]?.blockSize ?? record.target.getBoundingClientRect().height;
    if (height !== entry.height) changed.push([entry, height]);
  }
  applyReadingHeights(changed);
  if (changed.length) queueReadingContext();
});

if (staticCatalog) {
  archive.deliver = (file, value) => staticLoads.get(file)?.receive(value);
}

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content != null) element.textContent = content;
  if (className) element.className = className;
  return element;
}

async function request(route, params, signal) {
  if (isStatic) {
    signal?.throwIfAborted();
    if (staticCatalog) {
      if (route === "/api/catalog") return staticCatalog;
      const entry = plansById.get(params.id);
      if (!entry) throw new Error("計画書が見つかりません。");
      const [bodies, detail] = await Promise.all([loadStaticFile(entry.bodyFile), loadStaticFile(entry.detailFile)]);
      signal?.throwIfAborted();
      const body = bodies[params.id];
      if (typeof body !== "string") throw new Error("計画書の本文を読み込めません。");
      return { ...entry, ...detail, body };
    }
    if (!archive?.comparisons) throw new Error("静的データを読み込めません。ZIP全体を展開してください。");
    if (route === "/api/catalog") return archive.plans;
    const entry = archive.byId[params.id];
    if (!entry) throw new Error("計画書が見つかりません。");
    return { ...entry, ...archive.details[params.id], comparisons: archive.comparisons[params.id] ?? [] };
  }
  const response = await fetch(`${route}?${new URLSearchParams(params)}`, { signal });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "読み込みに失敗しました。");
  return payload;
}

function loadStaticFile(file) {
  if (staticFiles.has(file)) {
    const value = staticFiles.get(file);
    staticFiles.delete(file);
    staticFiles.set(file, value);
    return Promise.resolve(value);
  }
  const inFlight = staticLoads.get(file);
  if (inFlight) return inFlight.promise;
  const script = document.createElement("script");
  let value;
  const promise = new Promise((resolve, reject) => {
    const finish = () => {
      staticLoads.delete(file);
      script.remove();
      if (value === undefined) {
        reject(new Error("計画書のデータを読み込めません。ZIP全体を展開するか、もう一度お試しください。"));
        return;
      }
      staticFiles.set(file, value);
      if (staticFiles.size > staticFileLimit) staticFiles.delete(staticFiles.keys().next().value);
      resolve(value);
    };
    script.onload = finish;
    script.onerror = finish;
    script.src = file;
  });
  staticLoads.set(file, { promise, receive: data => { value = data; } });
  document.head.append(script);
  return promise;
}

function normalized(text) {
  return text.normalize("NFKC").toLocaleLowerCase("ja");
}

async function indexSearchRows(entries, bodyFor) {
  let count = 0;
  for (const item of entries) {
    if (!searchActive) return;
    if (searchIndex.has(item.id)) continue;
    const body = bodyFor(item);
    if (typeof body !== "string") throw new Error("計画書の本文を読み込めません。");
    searchIndex.set(item.id, normalized(`${item.title} ${item.id} ${body}`));
    if (++count % searchBatchSize === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
}

async function buildSearchIndex() {
  if (staticCatalog) {
    const batches = new Map();
    for (const item of plans) {
      if (searchIndex.has(item.id)) continue;
      if (!batches.has(item.bodyFile)) batches.set(item.bodyFile, []);
      batches.get(item.bodyFile).push(item);
    }
    const remaining = batches.entries();
    let failed = false;
    async function indexNext() {
      try {
        while (searchActive && !failed) {
          const batch = remaining.next();
          if (batch.done) return;
          const [file, entries] = batch.value;
          const bodies = await loadStaticFile(file);
          await indexSearchRows(entries, item => bodies[item.id]);
        }
      } catch (error) {
        failed = true;
        throw error;
      }
    }
    const results = await Promise.allSettled(Array.from({ length: Math.min(searchParallelism, batches.size) }, indexNext));
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
    return;
  }
  const bodies = isStatic ? null : await request("/api/search");
  await indexSearchRows(plans, item => isStatic ? item.body : bodies[item.id]);
}

function showSearchNotice(text, visible) {
  if (searchNotice.textContent !== text) searchNotice.textContent = text;
  if (searchNotice.hidden === visible) searchNotice.hidden = !visible;
}

async function searchPlans() {
  const version = ++searchVersion;
  if (!listReady) return;
  const query = el("search").value;
  const searching = Boolean(query.trim());
  const words = normalized(query).trim().split(/\s+/).filter(Boolean);
  searchActive = words.length > 0;
  if (!searchActive) {
    renderList(words, searching);
    return;
  }
  while (version === searchVersion && searchIndex.size !== plans.length) {
    try {
      searchWork ??= buildSearchIndex().finally(() => { searchWork = null; });
      await searchWork;
    } catch {
      if (version === searchVersion) {
        showSearchNotice("検索データを読み込めません。もう一度お試しください。", true);
      }
      return;
    }
  }
  if (version === searchVersion) renderList(words, searching);
}

function createPlanList() {
  const list = el("plans");
  const fragments = document.createDocumentFragment();
  for (const [status, label] of Object.entries(statuses)) {
    const group = node("details", null, "plan-group");
    group.id = `group-${status}`;
    group.open = openGroups.has(status);
    const heading = node("summary");
    heading.append(node("span", label));
    const badge = node("span");
    heading.append(badge, node("span", null, "chevron"));
    heading.addEventListener("click", () => {
      if (group.open) openGroups.delete(status);
      else openGroups.add(status);
    });
    const entries = node("div", null, "group-plans");
    group.append(heading, entries);
    fragments.append(group);
    listGroups.set(status, { group, badge, entries, empty: node("p", "該当なし", "notice group-empty"), count: -1 });
  }
  for (const item of plans) {
    const button = node("button", item.title, "plan");
    button.type = "button";
    button.dataset.id = item.id;
    item.button = button;
    listGroups.get(item.status)?.entries.append(button);
  }
  for (const { entries, empty } of listGroups.values()) entries.append(empty);
  searchNotice = node("p", "該当する計画書はありません。", "notice");
  searchNotice.hidden = true;
  fragments.append(searchNotice);
  list.append(fragments);
  listReady = true;
}

function renderList(words, searching) {
  const counts = { pending: 0, approved: 0, unknown: 0 };
  let visible = 0;
  for (const item of plans) {
    const show = !words.length || words.every(word => searchIndex.get(item.id).includes(word));
    if (item.button.hidden === show) item.button.hidden = !show;
    if (show) {
      counts[item.status]++;
      visible++;
    }
  }
  for (const [status, entry] of listGroups) {
    const count = counts[status];
    if (entry.count !== count) {
      entry.count = count;
      entry.badge.textContent = String(count);
      entry.badge.className = status === "pending" && count ? "badge" : "group-count";
      entry.badge.setAttribute("aria-label", `${count}件`);
      entry.empty.hidden = count > 0;
    }
    const open = searching ? count > 0 : openGroups.has(status);
    if (entry.group.open !== open) entry.group.open = open;
  }
  showSearchNotice("該当する計画書はありません。", searching && visible === 0);
}

let sidebarSlide;

function slideDesktopSidebar(workspace, closed) {
  const main = el("main");
  const start = main.getBoundingClientRect().left - workspace.getBoundingClientRect().left;
  const style = getComputedStyle(workspace);
  const duration = Number.parseFloat(style.getPropertyValue("--sidebar-motion"));
  const easing = style.getPropertyValue("--ease").trim();
  const end = closed ? 0 : Number.parseFloat(style.getPropertyValue("--sidebar-width"));
  sidebarSlide?.cancel();
  sidebarSlide = undefined;

  const sliding = Boolean(duration && main.animate && Math.abs(end - start) > .5);
  workspace.classList.toggle("sidebar-sliding", sliding);
  workspace.classList.toggle("sidebar-closed", closed);
  if (!sliding) return;

  // Keep the reading pane at a fixed width while it moves with the sidebar.
  const slide = main.animate({ translate: [`${start}px 0`, `${end}px 0`] }, { duration, easing, fill: "both" });
  sidebarSlide = slide;
  slide.onfinish = () => {
    if (sidebarSlide !== slide) return;
    workspace.classList.remove("sidebar-sliding");
    slide.cancel();
    sidebarSlide = undefined;
    queueReadingContext();
  };
}

function renderSidebar(animate = false) {
  const isMobile = mobileLayout.matches;
  const closed = isMobile ? mobileListClosed : sidebarClosed;
  const workspace = el("workspace");
  if (isMobile && sidebarSlide) {
    sidebarSlide.cancel();
    sidebarSlide = undefined;
    workspace.classList.remove("sidebar-sliding");
  }
  if (animate && !isMobile) slideDesktopSidebar(workspace, closed);
  else workspace.classList.toggle("sidebar-closed", closed);
  el("open-sidebar").hidden = !closed;
  el("sidebar-pending-count").hidden = pendingCount === 0;
  el("open-sidebar").setAttribute(
    "aria-label",
    pendingCount ? `計画書一覧を開く、未承認${pendingCount}件` : "計画書一覧を開く",
  );
  el("close-sidebar").setAttribute("aria-expanded", String(!closed));
  el("sidebar").inert = closed;
  el("main").inert = isMobile && !closed;
  queueReadingContext();
}

function showMobilePlan() {
  mobileListClosed = true;
  renderSidebar();
  window.scrollTo(0, 0);
  el("main").focus({ preventScroll: true });
}

function readingRect(element) {
  let rect = readingRects.get(element);
  if (!rect) {
    rect = element.getBoundingClientRect();
    readingRects.set(element, rect);
  }
  return rect;
}

function readingOrigin({ section, anchor, inset }) {
  return anchor ? readingRect(anchor).bottom + inset : readingRect(section).top + inset;
}

function readingStyle(entry, top) {
  const { heading, section, body } = entry;
  if (body && !section.open) return null;
  const bounds = readingRect(heading);
  const origin = readingOrigin(entry);
  if (!bounds.height) return null;
  const inScope = readingRect(section).bottom > top;
  const progress = inScope ? Math.max(0, Math.min(1, 1 - (origin - top) / readingBlendDistance)) : 0;
  let clip = 0;
  if (body && origin <= top) {
    const bodyBounds = readingRect(body);
    clip = Math.min(bodyBounds.height, Math.max(0, Math.max(top, bounds.bottom) - bodyBounds.top));
  }
  if (!progress && !clip) return null;
  return { progress, body, clip };
}

function collectReadingStyles(entries, top, styles) {
  let first = 0;
  let last = entries.length;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    const entry = entries[middle];
    if (readingOrigin(entry) <= top + (entry.script?.height ?? 0)) first = middle + 1;
    else last = middle;
  }
  for (let index = Math.max(0, first - 1); index < Math.min(entries.length, first + 1); index++) {
    const entry = entries[index];
    const style = readingStyle(entry, top + (entry.script?.height ?? 0));
    if (style) styles.set(entry.heading, style);
  }
}

function updateReadingContext() {
  readingFrame = 0;
  readingRects.clear();
  nextReadingStyles.clear();
  const topbarInset = !mobileLayout.matches && !sidebarClosed
    ? Math.max(0, readingRect(topbar).bottom)
    : null;
  const title = readingTitle && readingStyle(readingTitle, 0);
  if (title) {
    nextReadingStyles.set(readingTitle.heading, title);
    collectReadingStyles(readingScripts, readingTitle.height, nextReadingStyles);
    collectReadingStyles(readingSteps, readingTitle.height, nextReadingStyles);
  }
  readingRects.clear();

  if (topbarInset !== null) {
    const sidebarStyle = el("sidebar").style;
    const inset = `${topbarInset}px`;
    if (sidebarStyle.getPropertyValue("--sidebar-topbar-inset") !== inset) {
      sidebarStyle.setProperty("--sidebar-topbar-inset", inset);
    }
  }
  for (const [heading, previous] of readingStyles) {
    if (nextReadingStyles.has(heading)) continue;
    heading.style.removeProperty("--reading-tone");
    previous.body?.style.removeProperty("--reading-body-clip");
    readingStyles.delete(heading);
  }
  for (const [heading, style] of nextReadingStyles) {
    const previous = readingStyles.get(heading);
    if (previous?.progress !== style.progress) {
      heading.style.setProperty("--reading-tone", `${100 * style.progress}%`);
    }
    if (style.body && previous?.clip !== style.clip) {
      if (style.clip) style.body.style.setProperty("--reading-body-clip", `inset(${style.clip}px 0 0)`);
      else style.body.style.removeProperty("--reading-body-clip");
    }
    readingStyles.set(heading, style);
  }
}

function queueReadingContext() {
  if (!readingFrame) readingFrame = requestAnimationFrame(updateReadingContext);
}

function applyReadingHeights(changed) {
  for (const [entry, height] of changed) {
    entry.height = height;
    entry.section.style.setProperty(entry.heightProperty, `${height}px`);
  }
}

function indexReadingContext() {
  const panel = el(view === "changes-only" ? "changes-body" : el(view).getAttribute("aria-controls"));
  const scriptSelector = ".source-section, .reading-script-section";
  const title = el("reading-title");
  readingTitle = {
    heading: title, section: el("selected"), anchor: el("path"),
    inset: parseFloat(getComputedStyle(title).marginTop),
    heightProperty: "--reading-title-height",
  };
  readingScripts = Array.from(panel.querySelectorAll(scriptSelector), section => {
    const heading = section.querySelector(".reading-script-heading");
    return {
      section, heading, inset: parseFloat(getComputedStyle(heading).marginTop),
      heightProperty: "--reading-script-height",
    };
  });
  const scripts = new Map(readingScripts.map(entry => [entry.section, entry]));
  readingSteps = Array.from(panel.querySelectorAll(".plan-step:not(.source-section)"), section => ({
    section, heading: section.querySelector("summary"), body: section.querySelector(".plan-step-body"), inset: section.clientTop,
    script: scripts.get(section.closest(scriptSelector)),
    heightProperty: "--reading-step-height",
  }));
  readingHeightObserver.disconnect();
  readingHeadings.clear();
  const changed = [];
  for (const entry of [readingTitle, ...readingScripts, ...readingSteps]) {
    readingHeadings.set(entry.heading, entry);
    changed.push([entry, entry.heading.getBoundingClientRect().height]);
    readingHeightObserver.observe(entry.heading, { box: "border-box" });
  }
  applyReadingHeights(changed);
  queueReadingContext();
}

function markSelection(id) {
  if (id === selectedId) return;
  plansById.get(selectedId)?.button.removeAttribute("aria-current");
  selectedId = id;
  plansById.get(id)?.button.setAttribute("aria-current", "true");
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
    if (Array.from(content.textContent.trim()).length < 20) {
      for (const emphasis of content.querySelectorAll("strong")) emphasis.replaceWith(emphasis.textContent);
    }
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

function createStep(title) {
  const step = node("details", null, "plan-step");
  step.open = true;
  const summary = node("summary");
  const label = node("span", null, "plan-step-label");
  const stamp = title.startsWith("・") && title.match(/（(?:一部)?ver \d+\.\d+\.\d+更新）$/);
  appendInline(label, stamp ? title.slice(0, stamp.index) : title);
  if (stamp) label.append(node("span", stamp[0], "revision-stamp"));
  summary.append(label);
  const body = node("div", null, "plan-step-body");
  step.append(summary, body);
  return { step, summary, body };
}

function registerComparison(target, comparison, tab) {
  if (!comparisonViews.has(comparison)) comparisonViews.set(comparison, {});
  const slot = document.createComment("code comparison");
  comparisonSlots[tab].push({ comparison, slot, entry: comparisonViews.get(comparison) });
  target.append(slot);
}

function renderMarkdown(body, comparisons) {
  const content = document.createDocumentFragment();
  const memoPanel = el("member-memo-body");
  const memo = document.createDocumentFragment();
  let fence = null;
  let isDiffBlock = false;
  let codeLanguage = ""; // コード欄の言語
  let target = content;
  let activeDepth = 0;
  let activeLabel = null;
  const byLabel = new Map();
  for (const comparison of comparisons) {
    if (!byLabel.has(comparison.label)) byLabel.set(comparison.label, []);
    byLabel.get(comparison.label).push(comparison);
  }
  let code = [];
  let paragraph = [];
  const lists = [];
  let skippedTitle = false;
  let inPlanHeader = true;
  let comparisonDepth = 0;
  let hiddenDepth = 0;
  let memoDepth = 0;
  let table = null;
  const headerField = /^(?:[-*+][ \t]+)?(?:\*\*)?(?:版|担当ID|担当(?:者)?|実装担当(?:者)?|変更基準ID|変更内容|変更概要)(?:\*\*)?[ \t]*[:：](?:\*\*)?[ \t]*\S/;
  const flushParagraph = () => {
    if (paragraph.length) {
      const text = node("p");
      appendInline(text, paragraph.join("\n"));
      target.append(text);
      paragraph = [];
    }
  };
  const flushCode = () => {
    const comparison = isDiffBlock && byLabel.get(activeLabel)?.shift();
    if (isDiffBlock && comparison) {
      registerComparison(target, comparison, memoDepth ? "member-memo" : "changes-only");
    } else {
      const block = node("pre", null, "code-block");
      block.append(node("code", code.join("\n")));
      const frame = node("div", null, "copy-frame");
      frame.append(codeCopyButton("コード", () => block.textContent), block);
      target.append(frame);
      block.dataset.language = codeLanguage;
      watchCode(block);
    }
    code = [];
  };
  const lines = body.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        if (!hiddenDepth) flushCode();
        fence = null;
      } else if (!hiddenDepth) code.push(line);
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (hiddenDepth) {
      if (marker) fence = marker[1];
      if (!heading || heading[1].length > hiddenDepth) continue;
      hiddenDepth = 0;
    }
    if (heading && fullCodeHeading.test(heading[2].trim())) {
      flushParagraph();
      hiddenDepth = heading[1].length;
      if (hiddenDepth <= memoDepth) memoDepth = 0;
      target = memoDepth ? memo : content;
      activeDepth = 0;
      activeLabel = null;
      comparisonDepth = 0;
      lists.length = 0;
      table = null;
      inPlanHeader = false;
      continue;
    }
    if (/^\s*<!--\s*(?:full-code-source|code-versions):/.test(line)) continue;
    if (/^\s*<!--\s*compare:\s*[a-zA-Z0-9_-]+\s+(?:before|after)\s*-->\s*$/.test(line)) continue;
    if (inPlanHeader && headerField.test(line)) continue;
    const listItem = /^(\s*)([-+*]|\d+[.)])\s+(.+)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    const cells = line.trim().startsWith("|") && line.trim().endsWith("|");
    if (!cells) table = null;
    if (!listItem && line.trim()) lists.length = 0;
    if (marker || heading || listItem || quote || cells || !line.trim()) flushParagraph();
    if (marker) {
      fence = marker[1];
      codeLanguage = marker[2].trim().split(/\s+/)[0].toLowerCase();
      isDiffBlock = ["diff", "diff plan"].includes(marker[2].trim());
    }
    else if (heading) {
      if (heading[1].length === 1 && !skippedTitle) {
        skippedTitle = true;
        continue;
      }
      inPlanHeader = false;
      const level = heading[1].length;
      if (memoDepth && level <= memoDepth) {
        memoDepth = 0;
        target = content;
      }
      if (memoPanel && /^(?:■\s*)?実装メンバーのメモ$/.test(heading[2].trim())) {
        memoDepth = level;
        target = memo;
        memo.append(node("h3", "実装メンバーのメモ"));
        activeDepth = 0;
        activeLabel = null;
        comparisonDepth = 0;
        continue;
      }
      if (level <= comparisonDepth) comparisonDepth = 0;
      if (/^(?:■\s*)?処理ごとのコード差分$/.test(heading[2].trim())) comparisonDepth = level;
      if (level <= activeDepth) {
        target = memoDepth ? memo : content;
        activeDepth = 0;
        activeLabel = null;
      }
      if (heading[2].startsWith("・")) {
        const { step, body } = createStep(heading[2]);
        (memoDepth ? memo : content).append(step);
        target = body;
        activeDepth = level;
        activeLabel = heading[2].trim();
        continue;
      }
      const section = node(`h${Math.max(3, Math.min(6, heading[1].length + 1))}`);
      section.dataset.outlineLevel = String(level);
      if (/^(?:□\s*|`?[^\s`]+\.(?:cs|gd|py|js|ts|shader|hlsl|css|json)`?$)/.test(heading[2].trim())) {
        section.classList.add("reading-script-heading");
        const label = node("span", null, "reading-script-text");
        if (comparisonDepth) label.classList.add("comparison-script-name");
        appendInline(label, heading[2].replace(/`([^`]+)`/g, "$1"));
        section.append(label);
      } else {
        appendInline(section, heading[2]);
      }
      target.append(section);
    } else if (listItem) {
      const indent = listItem[1].replace(/\t/g, "    ").length;
      const tag = /^\d/.test(listItem[2]) ? "ol" : "ul";
      while (lists.length && lists.at(-1).indent > indent) lists.pop();
      if (lists.at(-1)?.indent === indent && lists.at(-1).element.tagName.toLowerCase() !== tag) lists.pop();
      if (!lists.length || lists.at(-1).indent < indent) {
        const element = node(tag);
        const container = lists.at(-1)?.element.lastElementChild || target;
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
      target.append(block);
    } else if (cells && (table || /^\s*\|(?:\s*:?-+:?\s*\|)+/.test(lines[index + 1] || ""))) {
      const header = !table;
      if (header) {
        table = node("table");
        target.append(table);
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
  if (fence && !hiddenDepth) flushCode();
  // 変更内容とメモの両方で、コードとファイル見出しをまとめる。
  for (const panel of [content, memo]) {
    let scriptSection;
    let scriptLevel = 0;
    for (const block of Array.from(panel.children)) {
      const level = Number(block.dataset.outlineLevel);
      if (level && level <= scriptLevel) scriptSection = null;
      if (block.classList.contains("reading-script-heading")) {
        scriptSection = node("section", null, "reading-script-section");
        scriptLevel = level;
        panel.insertBefore(scriptSection, block);
      }
      scriptSection?.append(block);
    }
  }
  el("changes-body").replaceChildren(content);
  if (memoPanel) {
    if (!memo.childElementCount) memo.append(node("p", "実装メンバーのメモはありません。", "notice"));
    memoPanel.replaceChildren(memo);
  }
}

function renderView() {
  if (!plan) return;
  for (const id of tabIds) {
    el(el(id).getAttribute("aria-controls")).hidden = id !== view;
  }
  if (!renderedTabs.has(view)) {
    if (view === "read") renderCode(plan.body, plan.comparisons);
    else {
      renderMarkdown(plan.body, plan.comparisons);
      renderedTabs.add("changes-only");
      renderedTabs.add("member-memo");
    }
    renderedTabs.add(view);
  }
  for (const { comparison, slot, entry } of comparisonSlots[view]) {
    entry.board ??= renderBeforeAfter(comparison);
    if (slot.nextSibling !== entry.board) slot.after(entry.board);
  }
  indexReadingContext();
  try { localStorage.setItem(readingKey, JSON.stringify({ id: plan.id, view })); }
  catch { /* 保存できない環境でも閲覧を続ける。 */ }
  // Prepare the panel's layout before starting the tab button transition.
  for (const id of tabIds) {
    const tab = el(id);
    tab.setAttribute("aria-selected", String(id === view));
    tab.tabIndex = id === view ? 0 : -1;
  }
}

async function selectPlan(id) {
  planRequest?.abort();
  codeObserver?.disconnect();
  columnWidthObserver.disconnect();
  markCodeWord(null, "");
  codeIndexes.clear();
  plan = null;
  markSelection(id);
  el("selected").hidden = true;
  queueReadingContext();
  el("message").hidden = false;
  el("message").textContent = id ? "計画書を読み込み中…" : "計画書を選択してください。";
  if (!id) return;
  const controller = new AbortController();
  planRequest = controller;
  try {
    const loaded = await request("/api/plan", { id }, controller.signal);
    if (controller.signal.aborted) return;
    plan = loaded;
    // 計画書の冒頭にある比較番号と左右の版だけを読む。
    const meta = plan.body.split(/^## /m, 1)[0].match(/^<!-- code-versions:(.+)-->$/m);
    if (meta) {
      try {
        for (const [index, stamps] of Object.entries(JSON.parse(meta[1]))) {
          if (Array.isArray(stamps) && plan.comparisons[index]) plan.comparisons[index].stamps = stamps;
        }
      } catch { /* 版情報を読めない場合も本文を表示する。 */ }
    }
    const version = plan.body.split(/^## /m, 1)[0].match(/^版: (\d+\.\d+\.\d+)\s*$/m)?.[1] ?? "1.0.0";
    el("title").textContent = plan.title + "　ver " + version;
    el("path").textContent = plan.id;
    el("status").textContent = statuses[plan.status];
    el("status").dataset.status = plan.status;
    el("approval-text").textContent = `${plan.id.split("/").at(-1)}（ver ${version}）の内容を承認します。`;
    el("copy-status").textContent = "";
    renderOverview(plan.overview);
    comparisonViews.clear();
    renderedTabs.clear();
    for (const slots of Object.values(comparisonSlots)) slots.length = 0;
    el("body").replaceChildren();
    el("changes-body").replaceChildren();
    el("member-memo-body")?.replaceChildren();
    el("message").hidden = true;
    el("selected").hidden = false;
    renderView();
  } catch (error) {
    if (!controller.signal.aborted) el("message").textContent = error.message;
  }
}

// 拡張子と言語指定の対応
const codeLanguages = new Map([
  ["cs", "csharp"], ["csharp", "csharp"], ["c#", "csharp"],
  ["gd", "gdscript"], ["gdscript", "gdscript"],
  ["js", "javascript"], ["javascript", "javascript"],
  ["ts", "typescript"], ["typescript", "typescript"],
  ["py", "python"], ["python", "python"],
  ["shader", "hlsl"], ["hlsl", "hlsl"], ["css", "css"], ["json", "json"]
]);

// 同梱した文法だけを選ぶ
function codeGrammar(group, scope) {
  // 見出しのファイル名
  const heading = scope.querySelector(".reading-script-text")?.textContent ??
    group.closest(".diff-board")?.dataset.script ?? "";
  const suffix = heading.trim().split(".").pop().toLowerCase();
  const language = codeLanguages.get(group.dataset.language || suffix);
  return language ? globalThis.Prism?.languages[language] : null;
}

// Prismの分類と表示色
const codeTones = new Map([
  ["comment", "comment"], ["string", "string"], ["char", "string"],
  ["class-name", "type"], ["builtin", "type"], ["type", "type"],
  ["function", "method"], ["function-definition", "method"],
  ["keyword", "keyword"], ["boolean", "keyword"], ["number", "number"],
  ["selector", "type"], ["property", "variable"], ["variable", "variable"]
]);

// 同じ計画書内の各タブでファイル単位の索引を共有する。
const codeIndexes = new Map();

function codeKey(scope) {
  const heading = scope.querySelector(".reading-script-text, .script-heading .plan-step-label");
  // 見出しがない場合は他のファイルと混ぜない。
  return heading?.textContent.replace(/^□\s*/, "").trim() || scope;
}
let selectedCodeIndex = null; // 選択元の索引
let selectedCodeWord = ""; // 選択中の単語
let selectionFrame = 0; // 選択更新の予約

// 一致した語だけ更新
function markCodeWord(index, word) {
  if (index === selectedCodeIndex && word === selectedCodeWord) return;
  // 前の強調を解除
  for (const token of selectedCodeIndex?.get(selectedCodeWord) ?? []) {
    token.classList.remove("code-match");
  }
  selectedCodeIndex = index;
  selectedCodeWord = word;
  // 新しい一致箇所を強調
  for (const token of index?.get(word) ?? []) token.classList.add("code-match");
}

// 同一スクリプト内の選択を反映
function syncCodeSelection() {
  selectionFrame = 0;
  // 単語を選んだ範囲
  const selection = document.getSelection();
  const range = selection?.rangeCount === 1 && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  // タブ操作でブラウザの選択が消えても強調は維持する。
  if (!range) return;
  const token = range.startContainer.parentElement?.closest(".code-word");
  if (!token || !token.closest("code").contains(range.endContainer) ||
      range.toString().trimEnd() !== token.textContent) {
    markCodeWord(null, "");
    return;
  }
  // 変更前後で共通の索引
  const scope = codeScope(token);
  if (scope) markCodeWord(codeIndexes.get(codeKey(scope)), token.textContent);
}

// タブ操作以外の押下とEscapeで強調を解除する。
document.addEventListener("pointerdown", event => {
  if (!event.target.closest("#view-tabs")) markCodeWord(null, "");
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") markCodeWord(null, "");
});

// ドラッグ中は描画ごとにまとめる
document.addEventListener("selectionchange", () => {
  if (!selectionFrame) selectionFrame = requestAnimationFrame(syncCodeSelection);
});

// 見出しのない旧形式は比較表単位
function codeScope(element) {
  return element.closest(".source-section, .reading-script-section") ??
    element.closest(".diff-board, .code-block");
}

// 原文を保持して単語を登録
function appendCodePart(fragment, text, tone, index) {
  if (!text) return;
  if (tone === "comment" || tone === "string") {
    fragment.append(node("span", text, "syntax-" + tone));
    return;
  }
  // 一致検索用の単語境界
  let offset = 0;
  for (const match of text.matchAll(/[\p{L}\p{N}_$][\p{L}\p{N}\p{M}_$]*/gu)) {
    // 色分け済みの単語
    const word = match[0];
    const flow = tone === "keyword" && /^(if|else|elif|for|foreach|while|return|yield|await|try|catch|throw|break|continue|switch|case|match)$/.test(word);
    const token = node("span", word, "code-word syntax-" + (flow ? "flow" : tone));
    if (!index.has(word)) index.set(word, []);
    index.get(word).push(token);
    if (index === selectedCodeIndex && word === selectedCodeWord) token.classList.add("code-match");
    if (match.index > offset) fragment.append(text.slice(offset, match.index));
    fragment.append(token);
    offset = match.index + word.length;
  }
  if (offset < text.length) fragment.append(text.slice(offset));
}

// 変更前後は別々に解析
function colorCodeColumn(cells, grammar, index) {
  if (!cells.length) return;
  // 区切り内の原文
  const source = Array.from(cells, cell => cell.textContent).join("\n");
  let tokens;
  try {
    tokens = grammar ? Prism.tokenize(source, grammar) : [source];
  } catch {
    // 未対応の構文でも原文を表示
    tokens = [source];
  }
  // 改行位置で元のセルに戻す
  let row = 0;
  const fragment = document.createDocumentFragment();
  // 分類を引き継いで展開
  function appendToken(token, tone) {
    if (Array.isArray(token)) {
      // 入れ子の分類を展開
      for (const child of token) appendToken(child, tone);
    } else if (typeof token === "string") {
      // 改行を含むコメントや文字列
      const lines = token.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (i && cells.length === 1) fragment.append("\n");
        else if (i) cells[row++].replaceChildren(fragment);
        appendCodePart(fragment, lines[i], tone, index);
      }
    } else {
      // コメントと文字列は検索対象外
      const fixed = tone === "comment" || tone === "string";
      const color = fixed ? tone : codeTones.get(token.type) ?? tone;
      appendToken(token.content, color);
    }
  }
  appendToken(tokens, grammar ? "variable" : "plain");
  cells[row].replaceChildren(fragment);
}

// 近くの行を一度だけ装飾
function colorCodeGroup(group) {
  // スクリプトごとの索引と文法
  const scope = codeScope(group);
  if (!scope) return;
  const key = codeKey(scope);
  if (!codeIndexes.has(key)) codeIndexes.set(key, new Map());
  const index = codeIndexes.get(key);
  if (group.dataset.colored || group.querySelector(":scope > .mobile-columns")) return;
  group.dataset.colored = "1";
  const grammar = codeGrammar(group, scope);
  if (group.closest(".mobile-column")) {
    colorCodeColumn(group.querySelectorAll("code"), grammar, index);
    return;
  }
  if (group.matches(".code-block")) {
    colorCodeColumn(group.querySelectorAll("code"), grammar, index);
    return;
  }
  colorCodeColumn(group.querySelectorAll(".diff-cell:first-child code"), grammar, index);
  colorCodeColumn(group.querySelectorAll(".diff-cell + .diff-cell code"), grammar, index);
}

// 既存の48行区切りを利用
const codeObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
  // 画面に近づいた行だけ処理
  for (const entry of entries) {
    if (!entry.isIntersecting || !entry.target.isConnected) continue;
    codeObserver.unobserve(entry.target);
    colorCodeGroup(entry.target);
  }
}, { rootMargin: "400px 0px" }) : null;

// 初回表示を予約
function watchCode(group) {
  if (codeObserver) codeObserver.observe(group);
  else queueMicrotask(() => { if (group.isConnected) colorCodeGroup(group); });
}

function diffCell(line, kind, previous, next) {
  const cell = node("div", null, `diff-cell ${line ? kind : "empty"}`);
  if (line) {
    if (kind !== "context") {
      cell.classList.toggle("joined-above", previous?.[0] === line[0] - 1);
      cell.classList.toggle("joined-below", next?.[0] === line[0] + 1);
      const marker = node("span", kind === "added" ? "+" : "−", "diff-mark");
      marker.setAttribute("role", "img");
      marker.setAttribute("aria-label", kind === "added" ? "追加" : "削除");
      cell.append(marker);
    }
    const number = node("span", line[0], "number");
    number.setAttribute("aria-hidden", "true");
    cell.append(number, node("code", line[1] || "\u00a0"));
  } else cell.setAttribute("aria-hidden", "true");
  return cell;
}

/*
 * Bootstrap Icons 1.11.3 — arrows-angle-expand, arrows-angle-contract
 * The MIT License (MIT)
 * Copyright (c) 2019-2024 The Bootstrap Authors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
const expandPath = "M5.828 10.172a.5.5 0 0 0-.707 0l-4.096 4.096V11.5a.5.5 0 0 0-1 0v3.975a.5.5 0 0 0 .5.5H4.5a.5.5 0 0 0 0-1H1.732l4.096-4.096a.5.5 0 0 0 0-.707m4.344-4.344a.5.5 0 0 0 .707 0l4.096-4.096V4.5a.5.5 0 1 0 1 0V.525a.5.5 0 0 0-.5-.5H11.5a.5.5 0 0 0 0 1h2.768l-4.096 4.096a.5.5 0 0 0 0 .707";
const contractPath = "M.172 15.828a.5.5 0 0 0 .707 0l4.096-4.096V14.5a.5.5 0 1 0 1 0v-3.975a.5.5 0 0 0-.5-.5H1.5a.5.5 0 0 0 0 1h2.768L.172 15.121a.5.5 0 0 0 0 .707M15.828.172a.5.5 0 0 0-.707 0l-4.096 4.096V1.5a.5.5 0 1 0-1 0v3.975a.5.5 0 0 0 .5.5H14.5a.5.5 0 0 0 0-1h-2.768L15.828.879a.5.5 0 0 0 0-.707";

// 表示用の行番号・差分記号・空の補助セルはコピーしない。
function codeCopyButton(label, read) {
  const button = node("button", null, "code-copy");
  button.type = "button";
  button.title = label + "をコピー";
  button.setAttribute("aria-label", button.title);
  const status = node("span", "", "copy-feedback");
  status.setAttribute("role", "status");
  button.append(el("copy-approval").querySelector("svg").cloneNode(true), status);
  let timer;
  button.addEventListener("click", async () => {
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(read());
      status.textContent = "✓";
    } catch {
      status.textContent = "コピーできません";
    }
    timer = setTimeout(() => { status.textContent = ""; }, 1800);
  });
  return button;
}

function addWidthControls(board, labels) {
  const controls = Array.from(labels.children, (container, index) => {
    const side = index === 0 ? "before" : "after";
    const title = container.dataset.title;
    const button = node("button", null, "version-width");
    button.type = "button";
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(icon.namespaceURI, "path");
    path.setAttribute("fill-rule", "evenodd");
    icon.append(path);
    button.append(container.firstElementChild, icon);
    container.prepend(button);
    button.addEventListener("click", () => {
      setWidth(board.dataset.wide === side ? "" : side);
      queueReadingContext();
    });
    return { side, title, button, path };
  });

  function setWidth(wide) {
    const previous = board.dataset.wide;
    board.dataset.wide = wide;
    // 左右表示に戻すときは、拡大して読んでいた列を基準にする。
    if (!wide && previous) {
      const columns = board.querySelector(":scope > .mobile-columns");
      if (columns) {
        const [left, right] = columns.children;
        if (previous === "before") right.scrollLeft = left.scrollLeft;
        else left.scrollLeft = right.scrollLeft;
      }
    }
    for (const { side, title, button, path } of controls) {
      const expanded = wide === side;
      button.title = expanded ? "左右を同じ幅に戻す" : title + "を拡大";
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(expanded));
      path.setAttribute("d", expanded ? contractPath : expandPath);
    }
  }
  setWidth("");
}

function renderBeforeAfter(comparison) {
  const board = node("div", null, "diff-board");
  board.dataset.script = comparison.script || comparison.label || "";
  board.style.setProperty("--diff-board-rows", comparison.rows.length);
  const labels = node("div", null, "version-bar");
  const hasBefore = comparison.rows.some(([, before]) => before !== null);
  const hasAfter = comparison.rows.some(([, , after]) => after !== null);
  board.classList.toggle("single-side", !hasBefore || !hasAfter);
  for (const side of [0, 1]) {
    if (!(side ? hasAfter : hasBefore)) continue;
    const title = side ? "変更後" : "変更前";
    const container = node("div");
    container.dataset.title = title;
    const stamp = comparison.stamps?.[side];
    const heading = node("strong", side && !hasBefore && !stamp ? "" : title);
    if (/^\d+\.\d+\.\d+$/.test(stamp)) {
      heading.append(node("span", "（ver " + stamp + "更新）", "revision-stamp"));
    }
    container.append(heading, codeCopyButton(title, () => comparison.rows
      .filter(row => row[side + 1] !== null).map(row => row[side + 1][1]).join("\n")));
    labels.append(container);
  }
  if (hasBefore && hasAfter) addWidthControls(board, labels);
  if (labels.childElementCount) board.append(labels);
  const rowsPerGroup = 48;
  let rows = board;
  for (const [index, [operation, old, current]] of comparison.rows.entries()) {
    if (comparison.rows.length > rowsPerGroup && index % rowsPerGroup === 0) {
      rows = node("div", null, "diff-row-group");
      rows.style.setProperty("--diff-group-rows", Math.min(rowsPerGroup, comparison.rows.length - index));
      board.append(rows);
      watchCode(rows);
    }
    const changed = operation !== "equal";
    const previous = comparison.rows[index - 1];
    const next = comparison.rows[index + 1];
    const prevChanged = previous && previous[0] !== "equal" ? previous : [];
    const nextChanged = next && next[0] !== "equal" ? next : [];
    const row = node("div", null, changed ? "diff-row changed" : "diff-row");
    if (hasBefore) row.append(diffCell(old, changed ? "removed" : "context", prevChanged[1], nextChanged[1]));
    if (hasAfter) row.append(diffCell(current, changed ? "added" : "context", prevChanged[2], nextChanged[2]));
    rows.append(row);
  }
  if (rows === board) watchCode(board);
  if (mobileLayout.matches) arrangeColumns(board, true);
  return board;
}

// コードの実幅が変わった比較だけ、短い列の末尾に同じ幅まで余白を設ける。
const columnWidthObserver = new ResizeObserver(entries => {
  const pairs = new Set();
  for (const { target } of entries) {
    const pair = target.closest(".mobile-columns");
    if (pair) pairs.add(pair);
  }
  const widths = new Map();
  for (const pair of pairs) {
    let width = 0;
    for (const column of pair.children) {
      for (const group of column.children) width = Math.max(width, group.offsetWidth);
    }
    if (width) widths.set(pair, width);
  }
  for (const [pair, width] of widths) pair.style.setProperty("--pair-width", width + "px");
});

// 横スクロールできる列とPCの左右比較行を相互に切り替える。
function arrangeColumns(board, mobile) {
  const columns = board.querySelector(":scope > .mobile-columns");
  if (Boolean(columns) === mobile) return;
  board.classList.toggle("mobile-board", mobile);
  if (!mobile) {
    const [left, right] = columns.children;
    const groups = Array.from(left.children);
    for (const [i, group] of groups.entries()) {
      const other = right?.children[i];
      codeObserver?.unobserve(group);
      if (other) {
        columnWidthObserver.unobserve(group);
        columnWidthObserver.unobserve(other);
        codeObserver?.unobserve(other);
        // 一方だけ表示済みの場合は未処理の列を揃える。
        if (group.dataset.colored || other.dataset.colored) {
          colorCodeGroup(group);
          colorCodeGroup(other);
        }
        for (const [j, row] of Array.from(group.children).entries()) {
          row.append(other.children[j].firstElementChild);
        }
      }
      board.append(group);
      if (!group.dataset.colored) watchCode(group);
    }
    columns.remove();
    return;
  }
  const lanes = node("div", null, "mobile-columns");
  const left = node("div", null, "mobile-column");
  const right = board.classList.contains("single-side") ? null : node("div", null, "mobile-column");
  lanes.append(left);
  if (right) {
    lanes.append(right);
    // 左右の移動量が揃ったら、反対側からの通知では書き戻さない。
    function syncScroll({ currentTarget: source }) {
      if (board.dataset.wide) return;
      const target = source === left ? right : left;
      if (target.scrollLeft !== source.scrollLeft) target.scrollLeft = source.scrollLeft;
    }
    left.addEventListener("scroll", syncScroll, { passive: true });
    right.addEventListener("scroll", syncScroll, { passive: true });
  }
  const groups = Array.from(board.querySelectorAll(":scope > .diff-row-group"));
  if (!groups.length) {
    codeObserver?.unobserve(board);
    const group = node("div", null, "diff-row-group");
    if (board.dataset.colored) group.dataset.colored = "1";
    group.append(...board.querySelectorAll(":scope > .diff-row"));
    groups.push(group);
  }
  board.append(lanes);
  for (const group of groups) {
    codeObserver?.unobserve(group);
    left.append(group);
    if (right) {
      const other = group.cloneNode(false);
      right.append(other);
      columnWidthObserver.observe(group);
      columnWidthObserver.observe(other);
      for (const row of group.children) {
        const twin = row.cloneNode(false);
        twin.append(row.lastElementChild);
        other.append(twin);
      }
      if (!other.dataset.colored) watchCode(other);
    }
    if (!group.dataset.colored) watchCode(group);
  }
}

function fullCodeComparisons(body, comparisons) {
  const files = [];
  let comparisonIndex = 0;
  let fullCodeLevel = 0;
  let heading = "本文";
  let script = null;
  let fence = null;
  // 書き出し済みの比較も、diff フェンスの出現順に対応する。
  for (const line of body.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence.delimiter[0] && marker[1].length >= fence.delimiter.length && !marker[2].trim()) {
        if (fence.hasRows && fence.valid) {
          const comparison = comparisons[comparisonIndex++];
          if (script && comparison?.label === heading) {
            files.push({ script, comparison });
            script = null;
          }
        }
        fence = null;
      } else if (fence.prefix) {
        fence.hasRows = true;
        fence.valid &&= line.startsWith(" ") || line.startsWith(fence.prefix) || line.startsWith(fence.removalPrefix);
      }
      continue;
    }

    const section = /^(#{1,6})\s+(.+)$/.exec(line);
    if (section) {
      const level = section[1].length;
      heading = section[2].trim();
      if (level <= fullCodeLevel) fullCodeLevel = 0;
      if (fullCodeHeading.test(heading)) fullCodeLevel = level;
      script = fullCodeLevel && level === fullCodeLevel + 1
        ? /^□\s*(.+)$/.exec(heading)?.[1].replace(/^`(.+)`$/, "$1") : null;
    }
    if (marker) {
      const language = marker[2].trim();
      const prefix = language === "diff plan" ? "++" : language === "diff" ? "+" : "";
      fence = { delimiter: marker[1], prefix, removalPrefix: "-".repeat(prefix.length), hasRows: false, valid: true };
    }
  }
  return files;
}

function keepPinnedScriptInView(step, summary, duration) {
  if (!step.open) return;
  const pinnedTop = summary.getBoundingClientRect().top;
  if (pinnedTop <= step.getBoundingClientRect().top + step.clientTop + 1) return;

  const deadline = performance.now() + duration + 80;
  const revealHeading = now => {
    if ((step.open && !step.classList.contains("is-collapsing")) || !step.isConnected) return;
    const distance = summary.getBoundingClientRect().top - pinnedTop;
    if (distance < -1) window.scrollBy({ top: distance, behavior: "instant" });
    if (now < deadline) requestAnimationFrame(revealHeading);
  };
  requestAnimationFrame(revealHeading);
}

function animateSourceSection(step, summary) {
  let motion;
  let expanding;

  summary.addEventListener("click", event => {
    const style = getComputedStyle(step);
    const duration = Number.parseFloat(style.getPropertyValue("--dropdown-motion"));
    const easing = style.getPropertyValue("--dropdown-ease").trim();
    const open = motion ? !expanding : !step.open;
    if (!open) keepPinnedScriptInView(step, summary, duration);
    if (!duration || !step.animate) {
      if (motion) {
        event.preventDefault();
        motion.cancel();
        motion = undefined;
        step.open = open;
        step.classList.remove("is-expanding", "is-collapsing");
        queueReadingContext();
      }
      return;
    }

    event.preventDefault();
    const bounds = step.getBoundingClientRect();
    const heading = summary.getBoundingClientRect();
    const start = bounds.height;
    motion?.cancel();
    expanding = open;
    step.classList.toggle("is-expanding", open);
    step.classList.toggle("is-collapsing", !open);
    step.open = true;
    const end = open ? step.getBoundingClientRect().height : summary.getBoundingClientRect().height;
    const viewportSpace = Math.max(144, window.innerHeight - heading.bottom);
    const viewportEdge = heading.bottom - bounds.top + viewportSpace;
    const keyframes = [{ blockSize: `${start}px`, easing }];
    if (Math.min(start, end) < viewportEdge && Math.max(start, end) > viewportEdge + 48) {
      // Give the on-screen part of a long script most of the duration.
      keyframes.push({ blockSize: `${viewportEdge}px`, offset: open ? .84 : .16, easing });
    }
    keyframes.push({ blockSize: `${end}px` });
    const animation = step.animate(keyframes, { duration, fill: "both" });
    motion = animation;
    animation.onfinish = () => {
      if (motion !== animation) return;
      step.open = open;
      step.classList.remove("is-expanding", "is-collapsing");
      animation.cancel();
      motion = undefined;
      queueReadingContext();
    };
  });
}

function renderCode(body, comparisons) {
  const content = document.createDocumentFragment();
  for (const { script, comparison } of fullCodeComparisons(body, comparisons)) {
    const { step, summary, body: code } = createStep("□ " + script);
    step.classList.add("source-section");
    summary.classList.add("script-heading", "reading-script-heading");
    animateSourceSection(step, summary);
    const counts = node("span", null, "stats");
    counts.setAttribute("aria-label", "このスクリプトの追加・削除行数");
    counts.append(node("span", "+" + comparison.additions + " 行", "code-added"),
      node("span", "−" + comparison.removals + " 行", "code-removed"));
    summary.append(counts);
    registerComparison(code, comparison, "read");
    content.append(step);
  }
  if (!content.childElementCount) content.append(node("p", "実装予定のコード全文が記載されていません。", "notice"));
  el("body").replaceChildren(content);
}

async function start() {
  try {
    plans = await request("/api/catalog");
    for (const item of plans) {
      plansById.set(item.id, item);
      if (item.status === "pending") pendingCount++;
    }
    const saved = previousReading();
    const last = plansById.get(saved.id);
    if (last) {
      openGroups.add(last.status);
      if (tabIds.includes(saved.view)) view = saved.view;
      if (mobileLayout.matches) mobileListClosed = true;
    }
    el("sidebar-pending-count").textContent = String(pendingCount);
    renderSidebar();
    if (pendingCount) openGroups.add("pending");
    if (plans.length) openGroups.add(plans[0].status);
    createPlanList();
    searchPlans();
    if (plans.length) await selectPlan(last?.id ?? plans[0].id);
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
el("search").addEventListener("input", searchPlans);
el("copy-approval").addEventListener("click", async () => {
  const current = plan;
  const text = el("approval-text").textContent;
  try {
    await navigator.clipboard.writeText(text);
    if (plan === current) el("copy-status").textContent = "（コピーしました！）";
  } catch {
    if (plan === current) el("copy-status").textContent = "（コピーできませんでした。文を選択してコピーしてください）";
  }
});
el("close-sidebar").addEventListener("click", () => {
  if (mobileLayout.matches) {
    showMobilePlan();
    el("open-sidebar").focus({ preventScroll: true });
    return;
  }
  sidebarClosed = true;
  renderSidebar(true);
  el("open-sidebar").focus({ preventScroll: true });
});
el("open-sidebar").addEventListener("click", () => {
  if (mobileLayout.matches) {
    mobileListClosed = false;
    renderSidebar();
    const current = plansById.get(selectedId)?.button;
    (current?.getClientRects().length ? current : el("close-sidebar")).focus({ preventScroll: true });
    return;
  }
  sidebarClosed = false;
  renderSidebar(true);
  el("close-sidebar").focus({ preventScroll: true });
});
const backToTop = el("back-to-top");
if (backToTop && topbar) {
  const topbarObserver = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && document.activeElement === backToTop) {
      topbar.focus({ preventScroll: true });
    }
    backToTop.hidden = entry.isIntersecting;
  });
  topbarObserver.observe(topbar);
  backToTop.addEventListener("click", () => {
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
  });
}
mobileLayout.addEventListener("change", () => {
  for (const { board } of comparisonViews.values()) {
    if (board) arrangeColumns(board, mobileLayout.matches);
  }
  renderSidebar();
});
window.addEventListener("scroll", queueReadingContext, { passive: true });
window.addEventListener("resize", queueReadingContext);
el("selected").addEventListener("toggle", queueReadingContext, true);
el("selected").addEventListener("transitionend", queueReadingContext);
for (const id of tabIds) {
  el(id).addEventListener("click", () => {
    if (view === id) return;
    view = id;
    renderView();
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
renderSidebar();
start();
