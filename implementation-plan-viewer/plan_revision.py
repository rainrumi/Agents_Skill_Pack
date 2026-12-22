"""前回提出版と原稿から次の提出候補を標準出力に作る。"""
import re
import sys
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

VERSION = re.compile(r"版: (\d+\.\d+\.\d+)")
STAMP = re.compile(r"(?:（ver \d+\.\d+\.\d+更新）)+$")


def next_version(version, previous, current):
    if previous == current:
        return version
    # 行の置換は挿入と削除に二重計上しない。
    total = max(len(previous), len(current))
    common = sum(block.size for block in SequenceMatcher(
        None, previous, current, autojunk=False).get_matching_blocks())
    changed = (total - common) * 100
    step = 10 if changed >= total * 50 else 5 if changed >= total * 30 else 1
    major, minor, patch = map(int, version.split("."))
    carry, patch = divmod((patch // step + 1) * step, 10)
    return f"{major}.{minor + carry}.{patch}"


def inspect_plan(text):
    lines = text.splitlines()
    version = "1.0.0"
    steps, normalized, duplicates = {}, [], Counter()
    section = script = fence = ""
    active = None
    prefix = 0
    for i, line in enumerate(lines):
        if fence:
            if line.strip() == fence:
                fence = ""
                continue
            if section == "## ■ 処理ごとのコード差分":
                duplicates[line] += 1
                if active is not None and prefix and line.startswith(("+" * prefix, "-" * prefix)):
                    edits.append((line[0], line[prefix:]))
            elif section == "## ■ 実装予定のコード" and duplicates[line]:
                duplicates[line] -= 1
                continue
        elif marker := re.match(r"^(`{3,}|~{3,})", line):
            fence = marker[1]
            language = line[len(fence):].strip()
            prefix = {"diff plan": 2, "diff": 1}.get(language, 0)
        elif not section and (match := VERSION.fullmatch(line)):
            version = match[1]
            lines[i] = None
            continue
        elif line.startswith("## "):
            section, script, active = line, "", None
        elif line.startswith("### "):
            script, active = line, None
        elif section == "## ■ 処理ごとのコード差分" and line.startswith("#### ・"):
            stamp = STAMP.search(line)
            line = lines[i] = STAMP.sub("", line)
            key = (script, line)
            if key in steps:
                raise ValueError("同一ファイル内の処理名が重複しています")
            active, edits = [], []
            steps[key] = (i, active, "（" + stamp[0].split("（")[-1] if stamp else "", edits)
        if active is not None:
            active.append(line)
        normalized.append(line)
    if fence:
        raise ValueError("コードブロックが閉じていません")
    return version, lines, normalized, steps


def group_edits(steps):
    # 見出しの分割・統合をまたいで、ファイル内の差分を掲載順に並べる。
    grouped = {}
    for (script, _), (_, _, stamp, edits) in steps.items():
        rows, marks = grouped.setdefault(script, ([], []))
        rows.extend(edits)
        marks.extend([stamp] * len(edits))
    return grouped


def previous_marks(old, current):
    """以前の印を対応付ける。空文字は印なし、対応がない処理は今回の更新。"""
    previous = group_edits(old)
    draft = group_edits(current)
    offsets, result = Counter(), {}
    for key, (_, text, _, edits) in current.items():
        script, _ = key
        start = offsets[script]
        offsets[script] += len(edits)
        prior = old.get(key)
        if not edits:
            if prior and not prior[3] and prior[1] == text:
                result[key] = prior[2]
            continue
        if prior and prior[3] == edits:
            result[key] = prior[2]
            continue

        rows, marks = previous.get(script, ([], []))
        if rows == draft[script][0]:
            # 統合前の更新時期が異なる場合は最も新しい印を残す。
            stamps = marks[start:start + len(edits)]
            result[key] = max(stamps, key=lambda s: tuple(map(int, re.findall(r"\d+", s))))
        elif prior is None:
            # 別の処理も変わった場合、改名は新旧で一意に一致するときだけ引き継ぐ。
            matches = [k for k, v in old.items() if k[0] == script and v[3] == edits]
            count = sum(k[0] == script and v[3] == edits for k, v in current.items())
            if len(matches) == count == 1 and matches[0] not in current:
                result[key] = old[matches[0]][2]
    return result


def revised(previous, draft):
    version, _, before, old = inspect_plan(previous)
    _, lines, after, current = inspect_plan(draft)
    new = next_version(version, before, after)
    marks = previous_marks(old, current)
    for key, (i, _, _, _) in current.items():
        lines[i] += marks.get(key, f"（ver {new}更新）")
    lines.insert(1, "版: " + new)
    return "\n".join(line for line in lines if line is not None) + "\n"


if __name__ == "__main__":
    previous, draft = map(Path, sys.argv[1:])
    if previous.name != draft.name or previous.resolve() == draft.resolve():
        raise ValueError("同じ計画書の前回提出版と今回の原稿を指定してください")
    sys.stdout.buffer.write(revised(previous.read_text(encoding="utf-8-sig"),
                                    draft.read_text(encoding="utf-8-sig")).encode("utf-8"))
