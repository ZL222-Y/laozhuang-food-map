"""Build the independent public map from a complete, verified source observation."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

if __package__:
    from .offline import offline_document
else:
    from offline import offline_document

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_URL = "https://zl222-y.github.io/laozhuang-food-map/"


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def records(snapshot):
    rows = snapshot["places"]
    by_id = {str(row["id"]): row for row in rows}
    if len(rows) != snapshot["sourceCount"] or len(rows) != len(by_id):
        raise ValueError("Inconsistent public restaurant count or identifiers")
    return by_id


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def prepare_web_page(out):
    """Render the shell without waiting for stylesheets and load the app in one request."""
    page = out / "index.html"
    html = page.read_text(encoding="utf-8")
    for filename in ("assets/leaflet/leaflet.css", "style.css"):
        sheet = (out / filename).read_text(encoding="utf-8")
        if filename.startswith("assets/leaflet/"):
            sheet = sheet.replace("url(images/", "url(./assets/leaflet/images/")
        html = html.replace(f'<link rel="stylesheet" href="./{filename}">', f"<style>{sheet}</style>")

    # Keep vendor JS separate, so it stays cached when the application changes.
    tags = re.compile(r'<script defer src="\./([\w-]+\.js)"></script>')
    sources = tags.findall(html)
    if not sources or sources[-1] != "app.js":
        raise ValueError("Check the application script order")
    bundle = out / "atlas-client.js"
    code = "\n".join((out / name).read_text(encoding="utf-8") for name in sources)
    bundle.write_bytes(code.encode("utf-8"))
    html = tags.sub(lambda m: '<script defer src="./atlas-client.js"></script>' if m[1] == "app.js" else "", html)
    paths = [bundle, out / "assets" / "brand.svg",
             out / "assets" / "basemap.json", out / "assets" / "places.json"]
    for asset in paths:
        key = "./" + asset.relative_to(out).as_posix()
        version = hashlib.sha256(asset.read_bytes()).hexdigest()[:12]
        html = html.replace(f'"{key}"', f'"{key}?v={version}"')
    page.write_text(html, encoding="utf-8")


def previous_snapshot(directory):
    url = PUBLIC_URL + "assets/places.json?check=" + str(time.time_ns())
    try:
        with urlopen(Request(url, headers={"Accept": "application/json"}), timeout=30) as response:
            contents = response.read()
    except HTTPError as exc:
        if exc.code == 404:
            return None
        raise
    previous = directory / "previous.json"
    previous.write_bytes(contents)
    records(load(previous))
    return previous


def collect_snapshot(directory, previous):
    path = directory / "verified.json"
    command = [sys.executable, str(ROOT / "sync" / "collect.py"), "--output", str(path)]
    if previous:
        command.extend(["--baseline", str(previous)])
    for attempt in range(2):
        result = subprocess.run(command, check=False)
        if result.returncode == 0:
            return path
        if attempt == 0:
            time.sleep(6)
    raise RuntimeError("Could not verify the public catalogue")


def assemble(snapshot, prior, out):
    current = records(snapshot)
    before = records(prior) if prior else {}
    previous_status = prior.get("_sync", {}) if prior else {}
    data = {
        "updated": snapshot["updated"],
        "sourceCount": len(current),
        "places": [current[key] for key in sorted(current)],
    }
    revision = hashlib.sha256(encode(data).encode("utf-8")).hexdigest()
    observed = snapshot["observedAt"]
    if previous_status.get("observedAt", "") > observed:
        raise ValueError("A newer verified observation is already published")
    changes = {
        "added": len(current.keys() - before.keys()),
        "changed": sum(current[key] != before[key] for key in current.keys() & before.keys()),
        "removed": len(before.keys() - current.keys()),
    }
    same = previous_status.get("revision") == revision
    status = {
        "revision": revision,
        "observedAt": observed,
        "changedAt": previous_status["changedAt"] if same else observed,
        "sourceCount": len(current),
        "diff": previous_status["diff"] if same else changes,
    }
    data["_sync"] = status
    shutil.copytree(ROOT / "site", out, dirs_exist_ok=True)
    places = out / "assets" / "places.json"
    places.write_text(encode(data), encoding="utf-8")
    shutil.copyfile(places, out / "assets" / "seed.json")
    offline_document(out)
    prepare_web_page(out)
    (out / "sync-status.json").write_text(encode(status), encoding="utf-8")
    (out / ".nojekyll").touch()
    print(f"Verified {len(current)} places at {observed}, revision {revision[:12]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path, help="Build from an already verified local snapshot")
    parser.add_argument("--previous", type=Path, help="Use a local comparison snapshot")
    parser.add_argument("--out", type=Path, default=ROOT / "_site")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp)
        previous = args.previous
        if not args.snapshot and not previous:
            previous = previous_snapshot(directory)
        fresh = args.snapshot or collect_snapshot(directory, previous)
        assemble(load(fresh), load(previous) if previous else None, args.out)


if __name__ == "__main__":
    main()
