"""Builds the project site into an output folder.

python site/build.py OUT [--release release.json] [--base-url URL] [--demo DIR]

release.json is the GitHub API answer for releases/latest. Without it the
download links point at the latest release page.

--demo is the console's ui folder, synced (node app/scripts/sync.mjs), that the
hero runs as a live demo; by default app/ui. The site workflow passes the
released version's, so the demo never runs ahead of the download.
"""
import argparse
import hashlib
import html
import re
import json
import shutil
import time
from datetime import datetime
from pathlib import Path

import i18n

REPO = "https://github.com/pcanilho/edge-cockpit"
# Microsoft Store product ID (Partner Center > Product identity > Store ID). Empty hides the Store badge.
STORE_ID = "9N40T11TSHC1"
ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
FONTS = {"chakra-petch": [600, 700], "inter": [400, 500, 600], "jetbrains-mono": [500]}
IMAGES = ["panel", "panel-telemetry", "panel-mining", "panel-signature", "panel-alert", "panel-log", "panel-approach", "panel-chart", "panel-editor", "panel-gauges", "phone-flight", "phone-power", "phone-role", "social-preview"]


# Release dates the way each language writes them, month in full.
MONTHS = {
    "en": "January February March April May June July August September October November December",
    "pt-PT": "janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro",
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre",
    "de": "Januar Februar März April Mai Juni Juli August September Oktober November Dezember",
    "es": "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre",
}
DATE_FORMAT = {"en": "{d} {m} {y}", "pt-PT": "{d} de {m} de {y}", "fr": "{d} {m} {y}", "de": "{d}. {m} {y}", "es": "{d} de {m} de {y}"}
OG_LOCALE = {"en": "en_GB", "pt-PT": "pt_PT", "fr": "fr_FR", "de": "de_DE", "es": "es_ES"}


def release_fields(path):
    latest = f"{REPO}/releases/latest"
    f = {"VERSION": "Latest release", "DATE": "", "DATE_SEP": "", "RELEASE_URL": latest,
         "SETUP_URL": latest, "PORTABLE_URL": latest, "SUMS_URL": latest,
         "APPIMAGE_URL": "", "DEB_URL": "", "RPM_URL": "", "SYSTEMS": "Windows 10, Windows 11"}
    try:
        rel = json.loads(Path(path).read_text(encoding="utf-8")) if path else {}
    except (OSError, ValueError):
        rel = {}
    if not rel.get("tag_name"):
        return f
    f["VERSION"] = rel["tag_name"]
    f["RELEASE_URL"] = rel.get("html_url") or latest
    if rel.get("published_at"):
        f["PUBLISHED"] = datetime.fromisoformat(rel["published_at"].replace("Z", "+00:00"))
        f["DATE_SEP"] = " · "
    for a in rel.get("assets", []):
        name, url = a.get("name", ""), a.get("browser_download_url", "")
        if name.endswith("-setup.exe"):
            f["SETUP_URL"] = url
        elif name.endswith("-portable.exe"):
            f["PORTABLE_URL"] = url
        elif name.startswith("SHA256SUMS"):
            f["SUMS_URL"] = url
        for end in ("AppImage", "deb", "rpm"):
            if name.endswith("." + end):
                f[end.upper() + "_URL"] = url
    if f["APPIMAGE_URL"]:
        f["SYSTEMS"] += ", Linux"
    return f


# The live demo: the console itself, in a browser, playing its recorded sessions. It may only
# load its own files, so ship art from FleetYards stays off and nothing else is fetched.
DEMO_CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
            "font-src 'self'; connect-src 'self'; media-src 'self' data:")


def build_demo(ui, out):
    if not (ui / "vendor" / "star-citizen.json").is_file():
        raise SystemExit(f"{ui} is not synced: run node app/scripts/sync.mjs first")
    shutil.copytree(ui, out, ignore=shutil.ignore_patterns("manifest.webmanifest", "icon-*.png"))
    page = (out / "index.html").read_text(encoding="utf-8")
    head = (f'<meta http-equiv="Content-Security-Policy" content="{DEMO_CSP}">\n'
            '<meta name="robots" content="noindex">\n')
    page = page.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' + head, 1)
    page = re.sub(r'<link rel="(manifest|apple-touch-icon)"[^>]*>\n?', "", page)
    assert "Content-Security-Policy" in page, "demo page has no charset meta to follow"
    (out / "index.html").write_text(page, encoding="utf-8")


def href(lang, page):
    """URL of a page in a language, from the site's root."""
    return i18n.LANGS[lang][1] + ("" if page == "index.html" else page)


# Root pages only: send a visitor on to the language they picked before, or else to the first of
# their browser's languages the site speaks (pt-BR stays English, as in the console). A page in
# another language is never moved, so a shared link opens as sent.
REDIRECT = ("(()=>{try{const F=%s;let w=localStorage.getItem('site-lang');if(!(w in F))for(const l of navigator.languages||[]){"
            "const x=l.toLowerCase(),b=x.split('-')[0];if(x==='pt-pt'||x==='pt'){w='pt-PT';break}if(b in F){w=b;break}}"
            "if(F[w])location.replace(F[w]+location.pathname.split('/').pop()+location.search+location.hash)}catch{}})()")
SHOW_404 = ("(()=>{const F=%s;let w=Object.keys(F).find(l=>F[l]&&location.pathname.startsWith('/'+F[l]));"
            "try{w=w||localStorage.getItem('site-lang')}catch{}if(!(w in F))for(const l of navigator.languages||[]){"
            "const x=l.toLowerCase(),b=x.split('-')[0];if(x==='pt-pt'||x==='pt'){w='pt-PT';break}if(b in F){w=b;break}}"
            "if(!(w in F)||w==='en')return;document.documentElement.lang=w;"
            "document.querySelectorAll('main').forEach(m=>{m.hidden=m.lang!==w})})()")
FOLDERS = json.dumps({lang: folder for lang, (_, folder) in i18n.LANGS.items()}, separators=(",", ":"))
REDIRECT, SHOW_404 = REDIRECT % FOLDERS, SHOW_404 % FOLDERS


def localize(name, lang, t, fields, tags):
    """One page of the site in one language, placeholders filled, links pointing back to the root."""
    page = i18n.translate((SITE / name).read_text(encoding="utf-8"), t)
    # The Store badge shows once the app is listed.
    if STORE_ID:
        page = re.sub(r"<!--store-->|<!--/store-->", "", page)
    else:
        page = re.sub(r"<!--store-->.*?<!--/store-->", "", page, flags=re.S)
    # Linux shows once the latest release has its files.
    if fields["APPIMAGE_URL"]:
        page = re.sub(r"<!--linux-->|<!--/linux-->", "", page)
    else:
        page = re.sub(r"<!--linux-->.*?<!--/linux-->", "", page, flags=re.S)
    root = "../" if i18n.LANGS[lang][1] else ""
    base = fields["BASE_URL"]
    f = dict(fields)
    f.pop("PUBLISHED", None)
    if "PUBLISHED" in fields:
        d = fields["PUBLISHED"]
        f["DATE"] = DATE_FORMAT[lang].format(d=d.day, m=MONTHS[lang].split()[d.month - 1], y=d.year)
    else:
        f["DATE"] = ""
    if f["VERSION"] == "Latest release":
        f["VERSION"] = t.get("Latest release", "Latest release")
    f["PAGE_URL"] = base + href(lang, name)
    f["HOME_URL"] = base + href(lang, "index.html")
    f["LANG_NAME"] = i18n.LANGS[lang][0]
    f["LANG_MENU"] = ""
    for other, (own, _) in i18n.LANGS.items():
        cur = ' aria-current="true"' if other == lang else ""
        f["LANG_MENU"] += (f'<li><a href="{root}{href(other, name) or "./"}" hreflang="{other}" lang="{other}" '
                           f'data-lang="{other}"{cur}>{own}</a></li>')
    if root:
        # Shared files sit at the root; a page in a language folder reaches them one level up.
        page = re.sub(r'((?:href|src)=")(?!#|\./"|[a-z]+:|/|\{\{)', r"\1" + root, page)
    for name_ in tags:
        page = page.replace(f'img/{name_}.png"', f'img/{name_}.png?v={tags[name_]}"')
    alternates = "".join(f'<link rel="alternate" hreflang="{other}" href="{base}{href(other, name)}">\n' for other in i18n.LANGS)
    alternates += f'<link rel="alternate" hreflang="x-default" href="{base}{href("en", name)}">\n'
    alternates += f'<meta property="og:locale" content="{OG_LOCALE[lang]}">\n'
    if lang == "en" and name != "404.html":
        alternates = f"<script>{REDIRECT}</script>\n" + alternates
    if name != "404.html":
        page = page.replace("</head>", alternates + "</head>", 1)
    page = page.replace('<html lang="en">', f'<html lang="{lang}" data-root="{root}" data-version="{html.escape(f["VERSION"])}">', 1)
    for k, v in f.items():
        page = page.replace("{{" + k + "}}", v if k == "LANG_MENU" else html.escape(v))
    assert "{{" not in page, f"unfilled placeholder in {name} ({lang})"
    return page


def sitemap(base):
    urls = []
    for name in ("index.html", "privacy.html"):
        links = "".join(f'<xhtml:link rel="alternate" hreflang="{l}" href="{base}{href(l, name)}"/>' for l in i18n.LANGS)
        for lang in i18n.LANGS:
            urls.append(f"<url><loc>{base}{href(lang, name)}</loc>{links}</url>")
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
            'xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' + "\n".join(urls) + "\n</urlset>\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--release")
    ap.add_argument("--base-url", default="https://edge-cockpit.com/")
    ap.add_argument("--demo", default=str(ROOT / "app" / "ui"))
    args = ap.parse_args()
    out = Path(args.out)
    shutil.rmtree(out, ignore_errors=True)
    (out / "img").mkdir(parents=True)
    (out / "fonts").mkdir()

    fields = release_fields(args.release)
    # Pages reports http:// until HTTPS is enforced; the site is served over HTTPS.
    fields["BASE_URL"] = re.sub(r"^http://", "https://", args.base_url.rstrip("/") + "/")
    fields["STORE_URL"] = f"https://apps.microsoft.com/detail/{STORE_ID}"
    fields["STAMP"] = str(int(time.time()))
    tags = {}
    # Images are cached for hours: a hash of each one in its URL makes a retaken screenshot show at once.
    for name in IMAGES:
        tags[name] = hashlib.sha256((ROOT / "docs" / f"{name}.png").read_bytes()).hexdigest()[:10]
    missing = {}
    for lang, (_, folder) in i18n.LANGS.items():
        t = i18n.table(lang)
        if lang != "en":
            i18n.check(lang, t)
        (out / folder).mkdir(exist_ok=True)
        for name in ("index.html", "privacy.html", "404.html"):
            page = localize(name, lang, t, fields, tags)
            if name == "404.html":
                missing[lang] = re.search(r"<main>.*</main>", page, re.S).group(0)
            else:
                (out / folder / name).write_text(page, encoding="utf-8")
    # Pages serves one 404 for every path: it shows the language of the folder asked for, else the visitor's.
    page = localize("404.html", "en", {}, fields, tags).replace(missing["en"], "".join(
        m.replace("<main>", f'<main lang="{lang}"' + (">" if lang == "en" else " hidden>"), 1) for lang, m in missing.items()))
    page = page.replace("</body>", f"<script>{SHOW_404}</script>\n</body>", 1)
    (out / "404.html").write_text(page, encoding="utf-8")
    (out / "sitemap.xml").write_text(sitemap(fields["BASE_URL"]), encoding="utf-8")
    robots = (SITE / "robots.txt").read_text(encoding="utf-8").rstrip("\n")
    (out / "robots.txt").write_text(f"{robots}\nSitemap: {fields['BASE_URL']}sitemap.xml\n", encoding="utf-8")

    for name in ("style.css", "site.js"):
        shutil.copy(SITE / name, out / name)
    for name in IMAGES:
        shutil.copy(ROOT / "docs" / f"{name}.png", out / "img" / f"{name}.png")
    shutil.copy(ROOT / "docs" / "logo.svg", out / "img" / "logo.svg")
    shutil.copy(ROOT / "docs" / "ms-store-badge.svg", out / "img" / "ms-store-badge.svg")
    icons = ROOT / "app" / "src-tauri" / "icons"
    shutil.copy(icons / "32x32.png", out / "img" / "favicon-32.png")
    shutil.copy(icons / "128x128@2x.png", out / "img" / "apple-touch-icon.png")
    fontsource = ROOT / "app" / "node_modules" / "@fontsource"
    for fam, weights in FONTS.items():
        for w in weights:
            shutil.copy(fontsource / fam / "files" / f"{fam}-latin-{w}-normal.woff2", out / "fonts" / f"{fam}-{w}.woff2")
    build_demo(Path(args.demo), out / "demo")
    # Real game-link recordings (Settings > Game link > Record telemetry) the demo plays.
    shutil.copytree(SITE / "recordings", out / "tele")
    print(f"site built in {out} ({fields['VERSION']})")


if __name__ == "__main__":
    main()
