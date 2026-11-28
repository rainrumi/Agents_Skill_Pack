"""Package a Godot Web export as Cloudflare Workers static assets."""

import argparse
import gzip
from pathlib import Path
import shutil
import tempfile


MAX_ASSET_BYTES = 25 * 1024 * 1024
RAW_WASM_LOAD = 'preloader.loadPromise(`${loadPath}.wasm`, size, true)'
GZIP_WASM_LOAD = 'preloader.loadPromise(`${loadPath}.wasm.gz`, size, true)'
RAW_RESPONSE = """			const tr = getTrackedResponse(response, tracker[file]);
			if (raw) {
				return Promise.resolve(tr);
			}
			return tr.arrayBuffer();"""
GZIP_RESPONSE = """			if (raw) {
				const body = response.body.pipeThrough(new DecompressionStream('gzip'));
				const wasm = new Response(body, { headers: { 'Content-Type': 'application/wasm' } });
				return getTrackedResponse(wasm, tracker[file]);
			}
			return getTrackedResponse(response, tracker[file]).arrayBuffer();"""


def prepare_site(raw):
    site = raw.parent / "site"
    if site.exists():
        raise ValueError(f"Choose a fresh export directory. Already exists: {site}")

    for name in ("index.html", "index.js", "index.pck", "index.wasm"):
        if not (raw / name).is_file():
            raise ValueError(f"Missing Godot export file: {raw / name}")

    loader = (raw / "index.js").read_text(encoding="utf-8")
    for expected, replacement in ((RAW_WASM_LOAD, GZIP_WASM_LOAD), (RAW_RESPONSE, GZIP_RESPONSE)):
        if loader.count(expected) != 1:
            raise ValueError("Godot's Web loader changed. Review its Wasm loading code before publishing.")
        loader = loader.replace(expected, replacement)

    with tempfile.TemporaryDirectory(dir=raw.parent) as temporary:
        staging = Path(temporary) / "site"
        shutil.copytree(raw, staging, ignore=shutil.ignore_patterns("index.wasm", ".gdignore"))
        (staging / "index.js").write_text(loader, encoding="utf-8", newline="\n")
        with (raw / "index.wasm").open("rb") as wasm, gzip.open(staging / "index.wasm.gz", "wb") as compressed:
            shutil.copyfileobj(wasm, compressed)
        (staging / "_headers").write_text("/*\n  Cache-Control: private, no-store\n", encoding="utf-8", newline="\n")
        oversized = [str(path.relative_to(staging)) for path in staging.rglob("*")
                     if path.is_file() and path.stat().st_size > MAX_ASSET_BYTES]
        if oversized:
            raise ValueError("Cloudflare's 25 MiB limit was exceeded by " + ", ".join(sorted(oversized)))
        staging.rename(site)
    return site


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path, help="New Godot export directory containing index.html")
    args = parser.parse_args()
    try:
        print(prepare_site(args.raw.resolve()))
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
