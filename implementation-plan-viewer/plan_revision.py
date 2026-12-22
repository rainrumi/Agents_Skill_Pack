"""前回提出版と原稿から次の提出候補を標準出力に作る。"""
import json
import re
import sys
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

VERSION = re.compile(r"版: (\d+\.\d+\.\d+)")
STAMP = re.compile(r"(?:（(?:一部)?ver \d+\.\d+\.\d+更新）)+$")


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


def inspect_plan(text, blocks=None):
    lines = text.splitlines()
    version = "1.0.0"
    steps, normalized, duplicates = {}, [], Counter()
    section = script = fence = ""
    active = None
    prefix = 0
    key = None
    block = None
    has_context = False
    for i, line in enumerate(lines):
        if fence:
            if line.strip() == fence:
                if block and blocks is not None:
                    blocks.append((script, key, tuple(map(tuple, block)), has_context))
                block = None
                fence = ""
                continue
            if block and line.startswith((" ", "+" * prefix, "-" * prefix)):
                # 変更内容の共通行は見出し整理時の増減を無視する。
                if line.startswith(" "):
                    has_context = True
                    if key is None:
                        for side in block:
                            side.append(line[1:])
                else:
                    block[int(line[0] == "+")].append(line[prefix:])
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
            if prefix:
                block = [[], []]
                has_context = False
        elif not section and line.startswith("<!-- code-versions:"):
            lines[i] = None
            continue
        elif not section and (match := VERSION.fullmatch(line)):
            version = match[1]
            lines[i] = None
            continue
        elif line.startswith("## "):
            section, script, active, key = line, "", None, None
        elif line.startswith("### "):
            script, active, key = line, None, None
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


def side_versions(before, after, previous, version, marks):
    # 以前の印はブロック単位で読み、未記録の側に版を推測しない。
    raw = next((line for line in previous.split("\n## ", 1)[0].splitlines()
                if line.startswith("<!-- code-versions:")), "")
    saved = json.loads(raw.split(":", 1)[1].removesuffix("-->")) if raw else {}
    available, pairs, result = {}, {}, {}
    for i, (file, key, sides, _) in enumerate(before):
        available.setdefault((file, key is None, sides), []).append(i)
    used = set()
    for j, (file, key, sides, has_context) in enumerate(after):
        matches = available.get((file, key is None, sides))
        if matches:
            i = matches.pop(0)
            pairs[j] = i
            used.add(i)
    # 未対応の比較は同じ処理内の順に照合する。
    rest = {}
    for i, (file, key, _, _) in enumerate(before):
        if i not in used:
            rest.setdefault((file, key), []).append(i)
    counts = {}
    for j, (file, key, sides, has_context) in enumerate(after):
        if j in pairs:
            if str(pairs[j]) in saved:
                result[str(j)] = saved[str(pairs[j])]
            changes = [False, False]
        else:
            candidates = rest.get((file, key))
            prior = before[candidates.pop(0)][2] if candidates else ((), ())
            changes = [a != b for a, b in zip(prior, sides)]
            if any(changes) and (key is None or key not in marks):
                result[str(j)] = [version if flag and (side or has_context) else ""
                                  for flag, side in zip(changes, sides)]
        if key is not None:
            # 共通行があれば追加のみの差分でも左右の表示欄がある。
            counts.setdefault(key, []).extend(flag for flag, side in zip(changes, sides) if side or has_context)
    # 同一処理の再更新時は前回分の印を重ねない。
    for j, (_, key, _, _) in enumerate(after):
        if key is not None and key not in marks and j in pairs:
            result.pop(str(j), None)
    return result, counts


def revised(previous, draft):
    old_blocks, blocks = [], []
    version, _, before, old = inspect_plan(previous, old_blocks)
    _, lines, after, current = inspect_plan(draft, blocks)
    new = next_version(version, before, after)
    marks = previous_marks(old, current)
    labels, counts = side_versions(old_blocks, blocks, previous, new, marks)
    for key, (i, _, _, _) in current.items():
        flags = counts.get(key, [])
        partial = "一部" if flags and not all(flags) else ""
        lines[i] += marks.get(key, f"（{partial}ver {new}更新）")
    if labels:
        lines.insert(1, "<!-- code-versions:" + json.dumps(labels, separators=(",", ":")) + "-->")
    lines.insert(1, "版: " + new)
    return "\n".join(line for line in lines if line is not None) + "\n"


if __name__ == "__main__":
    previous, draft = map(Path, sys.argv[1:])
    if previous.name != draft.name or previous.resolve() == draft.resolve():
        raise ValueError("同じ計画書の前回提出版と今回の原稿を指定してください")
    sys.stdout.buffer.write(revised(previous.read_text(encoding="utf-8-sig"),
                                    draft.read_text(encoding="utf-8-sig")).encode("utf-8"))
