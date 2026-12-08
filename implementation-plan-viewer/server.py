import argparse
import json
import posixpath
import re
import subprocess
from difflib import SequenceMatcher
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from xml.etree import ElementTree
from zipfile import BadZipFile, ZipFile


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DOCS = ROOT / "docs"
PLAN_FOLDER = DOCS / "plans"
PLAN_INDEX = PLAN_FOLDER / "plan-index.xlsx"
SPREADSHEET_NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
HEADING = re.compile(r"^(#{1,6})[ \t]+(.+)$")
STATUS = re.compile(
    r"^\s*(?:-\s*)?\*{0,2}(?:実装(?:計画(?:書)?)?の?)?承認(?:状態|状況)"
    r"\*{0,2}\s*[:：]\*{0,2}\s*\*{0,2}(未承認|承認待ち|承認済み|承認済|状態不明)"
    r"\*{0,2}\s*[。.]?\s*$"
)
APPROVAL = {"未承認": "pending", "承認待ち": "pending", "承認済み": "approved", "承認済": "approved"}
PLAN_NAME = re.compile(r"(?:implementation-plan|(?:^|-)plan$|実装計画)", re.I)
FENCE = re.compile(r"^\s*(`{3,}|~{3,})(.*)$")
OVERVIEW_FIELD = re.compile(
    r"^\s*(?:[-*+]\s+)?(?:\*\*)?(担当(?:者)?|実装担当(?:者)?|変更概要|変更内容)"
    r"(?:\*\*)?\s*[:：](?:\*\*)?\s*(.+?)\s*$"
)
OVERVIEW_ITEM = re.compile(r"^(?:[-*+]|\d+[.)])\s+(?:\[[xX ]\]\s+)?")
PURPOSE_SECTIONS = {"目的", "目的と対象", "目的と受入条件", "目的・受入条件", "目的と完了条件", "目的・完了条件"}
CHANGE_SECTIONS = {"変更概要", "変更内容"}
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/viewer.css": ("viewer.css", "text/css; charset=utf-8"),
    "/viewer.js": ("viewer.js", "text/javascript; charset=utf-8"),
    "/fonts/MPLUSRounded1c-Regular.ttf": ("fonts/MPLUSRounded1c-Regular.ttf", "font/ttf"),
    "/fonts/MPLUSRounded1c-Bold.ttf": ("fonts/MPLUSRounded1c-Bold.ttf", "font/ttf"),
    "/fonts/OFL.txt": ("fonts/OFL.txt", "text/plain; charset=utf-8"),
}


def markdown_lines(body):
    fence = None
    for index, line in enumerate(body.splitlines()):
        marker = FENCE.match(line)
        if fence:
            if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not marker[2].strip():
                fence = None
            continue
        if marker:
            fence = marker[1]
            continue
        yield index, line


def plan_overview(body):
    assignee = ""
    summary_field = ""
    changes = []
    purpose = []
    section_items = None
    paragraph = None
    for _, line in markdown_lines(body):
        field = OVERVIEW_FIELD.fullmatch(line)
        if field:
            name, value = field.groups()
            value = value.strip()
            if name in CHANGE_SECTIONS:
                summary_field = summary_field or value
            else:
                assignee = assignee or value
            paragraph = None
            continue
        heading = HEADING.match(line)
        if heading:
            title = heading[2].strip()
            if title in CHANGE_SECTIONS:
                section_items = changes
            elif title in PURPOSE_SECTIONS:
                section_items = purpose
            else:
                section_items = None
            paragraph = None
            continue
        if section_items is None:
            continue
        text = line.strip()
        if not text:
            paragraph = None
            continue
        bullet = OVERVIEW_ITEM.match(text)
        if paragraph is not None and not bullet:
            section_items[paragraph] += " " + text
        elif len(section_items) < 2:
            section_items.append(text[bullet.end():] if bullet else text)
            paragraph = len(section_items) - 1
        else:
            paragraph = None
    return {"assignee": assignee, "changes": [summary_field] if summary_field else changes or purpose}


def excel_approvals(index):
    try:
        with ZipFile(index) as book:
            workbook = ElementTree.fromstring(book.read("xl/workbook.xml"))
            relationships = ElementTree.fromstring(book.read("xl/_rels/workbook.xml.rels"))
            sheet = workbook.find(".//s:sheet[@name='実装計画書一覧']", SPREADSHEET_NS)
            if sheet is None:
                raise ValueError("シート「実装計画書一覧」がありません")
            relation = next(item for item in relationships if item.get("Id") == sheet.get(REL_ID))
            target = relation.attrib["Target"]
            sheet_path = target.lstrip("/") if target.startswith("/") else posixpath.join("xl", target)
            rows = ElementTree.fromstring(book.read(posixpath.normpath(sheet_path))).findall(
                "s:sheetData/s:row", SPREADSHEET_NS
            )
            strings = []
            if "xl/sharedStrings.xml" in book.namelist():
                shared = ElementTree.fromstring(book.read("xl/sharedStrings.xml"))
                strings = ["".join(part.text or "" for part in item.iterfind(".//s:t", SPREADSHEET_NS))
                           for item in shared]
    except FileNotFoundError:
        return None
    except (BadZipFile, ElementTree.ParseError, KeyError, StopIteration) as error:
        raise ValueError("計画書のExcel一覧を読み込めません。Excelを保存してから更新してください。") from error

    columns = {}
    records = {}
    for row in rows:
        cells = {}
        for cell in row.findall("s:c", SPREADSHEET_NS):
            column = cell.get("r", "").rstrip("0123456789")
            value = cell.findtext("s:v", "", SPREADSHEET_NS)
            kind = cell.get("t")
            if kind == "s":
                try:
                    value = strings[int(value)]
                except (IndexError, ValueError) as error:
                    raise ValueError("計画書のExcel一覧に読み込めないセルがあります。") from error
            elif kind == "inlineStr":
                value = "".join(part.text or "" for part in cell.iterfind("s:is//s:t", SPREADSHEET_NS))
            cells[column] = value.strip()
        if not columns:
            columns = {value: column for column, value in cells.items()}
            if not {"保存先", "承認状態"}.issubset(columns):
                raise ValueError("計画書のExcel一覧に「保存先」または「承認状態」の列がありません。")
            continue
        key = cells.get(columns["保存先"], "").replace("\\", "/")
        if not key:
            continue
        if key in records:
            raise ValueError(f"計画書のExcel一覧に同じ保存先が複数あります。 {key}")
        records[key] = APPROVAL.get(cells.get(columns["承認状態"]), "unknown")
    if not columns:
        raise ValueError("計画書のExcel一覧に見出しがありません。")
    return records


def read_plans():
    plans = {}
    approvals = excel_approvals(PLAN_INDEX)
    if approvals is None:
        paths = sorted(DOCS.rglob("*.md"))
    else:
        paths = sorted(set(PLAN_FOLDER.rglob("*.md")) | {ROOT / key for key in approvals})
    for path in paths:
        if not path.resolve().is_relative_to(DOCS) or path.is_symlink():
            continue
        if path.suffix.lower() != ".md" or path.name.lower() in {"readme.md", "agents.md"}:
            continue
        key = path.resolve().relative_to(ROOT).as_posix()
        try:
            body = path.read_text(encoding="utf-8-sig")
            modified = path.stat().st_mtime
        except (OSError, UnicodeDecodeError):
            continue
        lines = list(markdown_lines(body))
        title = next((line[2:].strip() for _, line in lines if line.startswith("# ")), path.stem)
        if approvals is None:
            if not (PLAN_NAME.search(path.stem) or re.search(r"実装\s*計画", title)):
                continue
            status = "unknown"
            for _, line in lines:
                match = STATUS.fullmatch(line)
                if match:
                    status = APPROVAL.get(match[1], "unknown")
        else:
            status = approvals.get(key, "unknown")
        plans[key] = {
            "id": key,
            "title": title,
            "status": status,
            "body": body,
            "modified": modified,
        }
    return plans


def git(*args):
    try:
        return subprocess.run(
            ["git", "-c", "core.quotepath=false", "-c", "i18n.logOutputEncoding=UTF-8", *args],
            cwd=ROOT, capture_output=True, encoding="utf-8", errors="replace", timeout=8,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return None


def history(path):
    result = git("log", "--follow", "--format=%x1e%H%x1f%as%x1f%s", "--name-status", "-z", "--", path)
    if result is None or result.returncode != 0:
        return []
    versions = []
    for entry in result.stdout.split("\x1e")[1:]:
        header, _, changes = entry.partition("\0")
        commit, date, subject = header.strip().split("\x1f", 2)
        fields = changes.strip("\n\0").split("\0")
        status = fields[0]
        if not status.startswith("D"):
            versions.append({"id": commit, "date": date, "subject": subject, "path": path})
        if status.startswith("R") and len(fields) == 3:
            path = fields[1]
    return versions


def version_body(version):
    result = git("show", f"{version['id']}:{version['path']}")
    if result is None or result.returncode != 0:
        raise ValueError("Git の版を読み込めませんでした。")
    return result.stdout.removeprefix("\ufeff")


def sections(body):
    label = "本文"
    result = [(0, label)]
    for index, line in markdown_lines(body):
        heading = HEADING.match(line)
        if heading:
            label = heading[2].strip()
            result.append((index, label))
    return result


def embedded_comparisons(body):
    lines = body.splitlines()
    comparisons = []
    latest_heading = "本文"
    previous = None
    for index, line in markdown_lines(body):
        label = line.strip().strip("*").rstrip("：:").strip()
        heading = HEADING.match(label)
        if heading:
            label = heading[2].strip().strip("*").rstrip("：:")
        if label not in ("変更前", "変更後"):
            if heading:
                latest_heading = label
                previous = None
            continue
        start = index + 1
        while start < len(lines) and not lines[start].strip():
            start += 1
        if start == len(lines):
            continue
        opening = FENCE.match(lines[start])
        if not opening:
            continue
        end = start + 1
        while end < len(lines):
            closing = FENCE.match(lines[end])
            if closing and closing[1][0] == opening[1][0] and len(closing[1]) >= len(opening[1]) and not closing[2].strip():
                break
            end += 1
        if end == len(lines):
            continue
        code = "\n".join(lines[start + 1:end])
        if label == "変更前":
            previous = code
        elif previous is not None:
            comparisons.append((latest_heading, previous, code))
            previous = None
    return comparisons


def compare_lines(previous, current, *, document=True):
    left, right = previous.splitlines(), current.splitlines()
    left_sections, right_sections = sections(previous), sections(current)
    groups = {}
    rows = []
    additions = removals = 0
    for operation, a, b, c, d in SequenceMatcher(None, left, right, autojunk=False).get_opcodes():
        if operation != "equal":
            labels = []
            if document and a != b:
                labels.extend(affected_sections(left_sections, a, b))
            if document and c != d:
                labels.extend(affected_sections(right_sections, c, d))
            first = len(rows)
            for label in labels or ["コード"]:
                groups.setdefault(label, first)
            removals += b - a
            additions += d - c
        for offset in range(max(b - a, d - c)):
            old_index, new_index = a + offset, c + offset
            old = [old_index + 1, left[old_index]] if old_index < b else None
            new = [new_index + 1, right[new_index]] if new_index < d else None
            rows.append([operation, old, new])
    return {"rows": rows, "additions": additions, "removals": removals, "sections": list(groups.items())}


def affected_sections(headings, start, stop):
    active = headings[0][1]
    labels = []
    for index, label in headings:
        if index <= start:
            active = label
        elif index < stop:
            labels.append(label)
        else:
            break
    return [active, *labels]


class ViewerHandler(BaseHTTPRequestHandler):
    def reply(self, content, mime, status=HTTPStatus.OK):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(content)

    def json_reply(self, payload, status=HTTPStatus.OK):
        self.reply(json.dumps(payload, ensure_ascii=False).encode(), "application/json; charset=utf-8", status)

    def do_GET(self):
        if not re.fullmatch(r"127\.0\.0\.1(?::\d+)?", self.headers.get("Host", "")):
            self.json_reply({"error": "127.0.0.1 から開いてください。"}, HTTPStatus.FORBIDDEN)
            return
        url = urlsplit(self.path)
        if url.path in ASSETS:
            name, mime = ASSETS[url.path]
            self.reply((HERE / name).read_bytes(), mime)
            return
        if url.path not in ("/api/plans", "/api/plan", "/api/compare"):
            self.json_reply({"error": "ページが見つかりません。"}, HTTPStatus.NOT_FOUND)
            return
        try:
            self.serve_api(url.path, parse_qs(url.query))
        except (ValueError, OSError) as error:
            self.json_reply({"error": str(error)}, HTTPStatus.BAD_REQUEST)

    def serve_api(self, route, query):
        plans = read_plans()
        if route == "/api/plans":
            self.json_reply(sorted(plans.values(), key=lambda plan: (-plan["modified"], plan["id"])))
            return
        plan_id = query.get("id", [""])[0]
        if plan_id not in plans:
            self.json_reply({"error": "計画書が見つかりません。"}, HTTPStatus.NOT_FOUND)
            return
        plan = plans[plan_id]
        versions = history(plan_id)
        embedded = embedded_comparisons(plan["body"])
        if route == "/api/plan":
            self.json_reply({
                **plan,
                "overview": plan_overview(plan["body"]),
                "versions": [{key: value for key, value in version.items() if key != "path"} for version in versions],
                "embedded": [item[0] for item in embedded],
                "matchesLatest": bool(versions and version_body(versions[0]) == plan["body"]),
            })
            return
        code_index = query.get("code", [None])[0]
        if code_index is not None:
            if not code_index.isascii() or not code_index.isdecimal() or int(code_index) >= len(embedded):
                raise ValueError("比較するコードが見つかりません。")
            _, before, after = embedded[int(code_index)]
            self.json_reply(compare_lines(before, after, document=False))
            return
        by_id = {version["id"]: version for version in versions}
        bodies = []
        for side in ("before", "after"):
            ref = query.get(side, [""])[0]
            if ref == "working":
                bodies.append(plan["body"])
            elif ref in by_id:
                bodies.append(version_body(by_id[ref]))
            else:
                raise ValueError("比較する版が見つかりません。")
        self.json_reply(compare_lines(*bodies))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="実装計画書のローカルビューア",
        epilog="docs/plans/plan-index.xlsx があれば、保存先と承認状態をExcel一覧から読み込みます。",
    )
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), ViewerHandler) as server:
        print(f"実装計画書ビューア http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
