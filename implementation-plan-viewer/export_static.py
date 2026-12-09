import argparse
import json
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile

from server import ASSETS, HERE, PLAN_INDEX, ordered_plans, plan_details, plan_metadata


BODY_GROUPS = 64


def compact_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def write_plan_data(archive, plans):
    groups = {}
    body_files = {}
    catalog = []
    written = set()

    def write_data(kind, value):
        content = compact_json(value)
        digest = sha256(content.encode("utf-8")).hexdigest()[:20]
        path = f"data/{kind}-{digest}.js"
        if path not in written:
            archive.writestr(path, f'globalThis.planViewerArchive.deliver("./{path}",{content});\n')
            written.add(path)
        return f"./{path}"

    for plan in plans:
        group = sha256(plan["id"].encode("utf-8")).digest()[0] % BODY_GROUPS
        groups.setdefault(group, {})[plan["id"]] = plan["body"]

    for bodies in groups.values():
        body_file = write_data("body", dict(sorted(bodies.items())))
        for plan_id in bodies:
            body_files[plan_id] = body_file

    for plan in plans:
        catalog.append({
            **plan_metadata(plan),
            "bodyFile": body_files[plan["id"]],
            "detailFile": write_data("detail", plan_details(plan["body"])),
        })
    archive.writestr("data/catalog.js", f"globalThis.planViewerArchive = {compact_json({'catalog': catalog})};\n")


def export_archive(destination):
    if not PLAN_INDEX.is_file():
        raise ValueError("先に実装計画書のExcel一覧を作成してください。")
    plans = ordered_plans()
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
                    scripts = '<script defer src="./data/catalog.js"></script>\n  <script defer src="./viewer.js"></script>'
                    archive.writestr(name, html.replace('<script defer src="/viewer.js"></script>', scripts, 1))
                else:
                    archive.write(HERE / name, name)
            archive.writestr("_headers", """/*
  X-Content-Type-Options: nosniff
  X-Robots-Tag: noindex, nofollow
  Content-Security-Policy: default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'
""")

            write_plan_data(archive, plans)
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
