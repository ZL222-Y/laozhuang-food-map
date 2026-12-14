"""Export a self-contained copy for browsers without access to the hosted map."""
import base64
import html
from pathlib import Path
import re


def offline_document(root: Path) -> None:
    def image(path: Path) -> str:
        mime = {".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml"}[path.suffix]
        return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")

    def inline_styles(match):
        path = root / match[1]

        def css_url(ref):
            return 'url("' + image(path.parent / ref[1]) + '")'

        css = path.read_text(encoding="utf-8")
        css = re.sub(r"""url\(["']?((?:\./assets|images)/[^"')]+)["']?\)""", css_url, css)
        return "<style>" + css + "</style>"

    # Use only the project's own static files. Restaurant strings are always data.
    page = (root / "index.html").read_text(encoding="utf-8")
    page = re.sub(r'<link [^>]*rel="preload"[^>]*>', '', page)
    page = re.sub(r'<link rel="stylesheet" href="\./([^"?]+)(?:\?[^"]*)?">', inline_styles, page)
    page = re.sub(r'\./assets/(brand\.svg|chengdu\.webp)(?:\?v=\w+)?',
                  lambda m: image(root / "assets" / m[1]), page)
    sources = re.findall(r'<script defer src="\./([^"?]+)(?:\?[^"]*)?"></script>', page)
    page = re.sub(r'<script defer [^>]+></script>', '', page)
    page = page.replace('<title>老庄食图', '<meta name="robots" content="noindex"><title>老庄食图 · 离线版')
    page = page.replace('class="brand" href="./"', 'class="brand" href="#"')
    if not sources or sources[-1] != 'app.js' or '<link rel="stylesheet"' in page or '<script defer' in page:
        raise ValueError("Check the offline page after changing the HTML asset tags")

    embedded = []
    assets = root / "assets"
    datasets = [assets / f"{name}.json" for name in ["places", "basemap", "overview"]]
    datasets.extend(sorted((assets / "streets").glob("*.json")))
    for path in datasets:
        name = path.relative_to(assets).with_suffix("").as_posix()
        data = path.read_text(encoding="utf-8").replace('<', r'\u003c')
        embedded.append(f'<script type="application/json" id="embedded-{name}">{data}</script>')
    for source in sources:
        js = (root / source).read_text(encoding="utf-8")
        js = re.sub(r'^\s*//# sourceMappingURL=.*$', '', js, flags=re.M)
        embedded.append("<script>" + js.replace("</script", r"<\/script") + "</script>")
    licenses = [assets / "leaflet" / "LICENSE.txt", assets / "basemap-license.txt"]
    terms = "\n".join(p.read_text(encoding="utf-8") for p in licenses)
    embedded.append('<pre hidden id="map-licenses">' + html.escape(terms) + '</pre>')
    page = page.replace("</body>", "\n".join(embedded) + "\n</body>")
    (root / "food-map-offline.html").write_text(page, encoding="utf-8")
