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
    for i, line in enumerate(lines):
        if fence:
            if line.strip() == fence:
                fence = ""
                continue
            if section == "## ■ 処理ごとのコード差分":
                duplicates[line] += 1
            elif section == "## ■ 実装予定のコード" and duplicates[line]:
                duplicates[line] -= 1
                continue
        elif marker := re.match(r"^(`{3,}|~{3,})", line):
            fence = marker[1]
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
            active = []
            steps[key] = (i, active, stamp[0].split("（")[-1] if stamp else "")
        if active is not None:
            active.append(line)
        normalized.append(line)
    if fence:
        raise ValueError("コードブロックが閉じていません")
    return version, lines, normalized, steps


def revised(previous, draft):
    version, _, before, old = inspect_plan(previous)
    _, lines, after, current = inspect_plan(draft)
    new = next_version(version, before, after)
    for key, (i, content, _) in current.items():
        prior = old.get(key)
        if prior and prior[1] == content:
            if prior[2]:
                lines[i] += "（" + prior[2]
        else:
            lines[i] += f"（ver {new}更新）"
    lines.insert(1, "版: " + new)
    return "\n".join(line for line in lines if line is not None) + "\n"


if __name__ == "__main__":
    previous, draft = map(Path, sys.argv[1:])
    if previous.name != draft.name or previous.resolve() == draft.resolve():
        raise ValueError("同じ計画書の前回提出版と今回の原稿を指定してください")
    sys.stdout.buffer.write(revised(previous.read_text(encoding="utf-8-sig"),
                                    draft.read_text(encoding="utf-8-sig")).encode("utf-8"))
