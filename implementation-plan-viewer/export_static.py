import argparse
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile

from server import ASSETS, HERE, PLAN_INDEX, compare_lines, embedded_comparisons, plan_overview, read_plans


def export_archive(destination):
    if not PLAN_INDEX.is_file():
        raise ValueError("先に実装計画書のExcel一覧を作成してください。")
    plans = sorted(read_plans().values(), key=lambda plan: (-plan["modified"], plan["id"]))
    destination.parent.mkdir(parents=True, exist_ok=True)
    output = NamedTemporaryFile(dir=destination.parent, suffix=".tmp", delete=False)
    temporary = Path(output.name)
    try:
        with output, ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
            for name, _ in ASSETS.values():
                if name == "index.html":
                    html = (HERE / name).read_text(encoding="utf-8")
                    html = html.replace("<head>", '<head>\n  <meta name="plan-viewer-static">', 1)
                    html = html.replace('href="/viewer.css"', 'href="./viewer.css"', 1)
                    scripts = "\n  ".join(
                        f'<script defer src="./{script}"></script>'
                        for script in ("data/plans.js", "data/details.js", "data/comparisons.js", "viewer.js")
                    )
                    archive.writestr(name, html.replace('<script defer src="/viewer.js"></script>', scripts, 1))
                else:
                    archive.write(HERE / name, name)
            archive.writestr("_headers", """/*
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex, nofollow
  Content-Security-Policy: default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'
""")

            def write_data(name, value, suffix=""):
                content = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
                archive.writestr(f"data/{name}.js", "globalThis.planViewerArchive ??= {};\n"
                                 f"globalThis.planViewerArchive.{name} = {content};\n{suffix}")

            # Define the array and path lookup in the same script so file URLs need no fetch().
            write_data("plans", plans, "globalThis.planViewerArchive.byId = Object.fromEntries("
                       "globalThis.planViewerArchive.plans.map(plan => [plan.id, plan]));\n")
            details = {}
            all_comparisons = {}
            for plan in plans:
                comparisons = embedded_comparisons(plan["body"])
                details[plan["id"]] = {
                    "overview": plan_overview(plan["body"]),
                    "versions": [],
                    "embedded": [label for label, _, _ in comparisons],
                    "matchesLatest": False,
                }
                if comparisons:
                    all_comparisons[plan["id"]] = [
                        compare_lines(previous, current, document=False) for _, previous, current in comparisons
                    ]
            write_data("details", details)
            write_data("comparisons", all_comparisons)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)
    return len(plans)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="実装計画書ビューアを静的配信用のZIPに書き出します。")
    parser.add_argument("output", type=Path)
    arguments = parser.parse_args()
    count = export_archive(arguments.output.resolve())
    print(f"{count} plans -> {arguments.output}")
