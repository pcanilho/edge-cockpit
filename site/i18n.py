"""The site in every language the console speaks.

The pages are written in English. Each run of text a visitor reads (an element's text with its
inline markup, or an alt, aria-label, title, description or caption) is a segment, found by
reading the page; site/locales/<lang>.json maps each segment, whitespace folded, to its
translation. The build fails when a language lacks a segment or keeps one the page no longer has,
so an English edit can't leave a stale or missing translation behind.

python site/i18n.py todo LANG   prints the segments LANG lacks, as JSON to fill in
"""
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

SITE = Path(__file__).resolve().parent
# Tag, own name and folder of each language, as in the console's picker (app/ui/lib/i18n.js).
LANGS = {"en": ("English", ""), "pt-PT": ("Português", "pt/"), "fr": ("Français", "fr/"),
         "de": ("Deutsch", "de/"), "es": ("Español", "es/")}
PAGES = ["index.html", "privacy.html", "404.html"]
# Text a build fills in rather than a page.
EXTRA = ["Latest release"]

SKIP = {"script", "style", "svg", "code"}
INLINE = {"a", "b", "code", "em", "i", "span", "strong"}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
ATTRS = {"alt", "aria-label", "title", "data-caption-live", "data-demo-title"}
META = {"description", "og:title", "og:description", "og:image:alt"}


def fold(s):
    return re.sub(r"\s+", " ", s).strip()


def wordy(s):
    """Text worth translating: letters that aren't only a {{PLACEHOLDER}}."""
    return re.search(r"[^\W\d_]", re.sub(r"\{\{\w+\}\}", "", s)) is not None


class _Segments(HTMLParser):
    def __init__(self, src):
        super().__init__(convert_charrefs=False)
        self.src, self.stack, self.spans, self.made = src, [], [], []
        self.lines = [0]
        for m in re.finditer("\n", src):
            self.lines.append(m.end())

    def at(self):
        line, col = self.getpos()
        return self.lines[line - 1] + col

    def handle_starttag(self, tag, attrs):
        start = self.at()
        text = self.get_starttag_text()
        a = dict(attrs)
        parent = self.stack[-1] if self.stack else None
        skip = tag in SKIP or a.get("translate") == "no" or (parent and parent["skip"])
        if not skip:
            for name, value in attrs:
                if value and wordy(value) and (name in ATTRS or (name == "content" and (a.get("name") in META or a.get("property") in META))):
                    m = re.search(r'\s' + re.escape(name) + r'="([^"]*)"', text)
                    self.spans.append((start + m.start(1), start + m.end(1)))
        if tag in VOID or text.endswith("/>"):
            return
        node = {"tag": tag, "skip": skip, "parent": parent, "own": False, "runs": [], "kids": [], "start": start}
        if parent:
            parent["kids"].append(node)
        self.made.append(node)
        self.stack.append(node)

    def handle_endtag(self, tag):
        if not any(n["tag"] == tag for n in self.stack):
            return
        while self.stack:
            node = self.stack.pop()
            node["end"] = self.src.index(">", self.at()) + 1
            if node["tag"] == tag:
                break

    def handle_data(self, data):
        if not self.stack or self.stack[-1]["skip"] or not data.strip():
            return
        node = self.stack[-1]
        node["own"] = True
        start = self.at() + len(data) - len(data.lstrip())
        node["runs"].append((start, start + len(data.strip())))


def _root(node):
    """The element whose text a run belongs to: inline markup inside running text counts as part of it."""
    while node["tag"] in INLINE and node["parent"] and node["parent"]["own"]:
        node = node["parent"]
    return node


def segments(src):
    """[(start, end)] of every segment in a page, in order."""
    p = _Segments(src)
    p.feed(src)
    p.close()
    roots = {}
    for node in p.made:
        if not node["runs"]:
            continue
        root = _root(node)
        # Text inside inline markup takes the whole element, tags and all, into the segment.
        outer = node
        while outer is not root and outer["parent"] is not root:
            outer = outer["parent"]
        for lo, hi in node["runs"]:
            if outer is not root:
                lo, hi = outer["start"], outer["end"]
            # From the first text to the last, so icons around a label stay out of it.
            have = roots.get(id(root), (lo, hi))
            roots[id(root)] = (min(have[0], lo), max(have[1], hi))
    spans = sorted(set(p.spans) | set(roots.values()))
    out = []
    for lo, hi in spans:
        # A run inside a wider one (a link's text in a paragraph) belongs to the wider one.
        if out and lo < out[-1][1]:
            continue
        out.append((lo, hi))
    return [(lo, hi) for lo, hi in out if wordy(src[lo:hi])]


def keys(src):
    return [fold(src[lo:hi]) for lo, hi in segments(src)]


def table(lang):
    if lang == "en":
        return {}
    return json.loads((SITE / "locales" / f"{lang}.json").read_text(encoding="utf-8"))


def required():
    want = list(EXTRA)
    for page in PAGES:
        for k in keys((SITE / page).read_text(encoding="utf-8")):
            if k not in want:
                want.append(k)
    return want


def check(lang, t):
    want = set(required())
    missing = [k for k in want if not t.get(k)]
    stale = [k for k in t if k not in want]
    moved = [k for k in want & t.keys() if markup(k) != markup(t[k])]
    if moved:
        raise SystemExit(f"site/locales/{lang}.json: markup differs from the English in"
                         + "".join(f"\n  {k[:90]}" for k in moved[:10]))
    if missing or stale:
        raise SystemExit(f"site/locales/{lang}.json: {len(missing)} missing, {len(stale)} no longer on the site"
                         + "".join(f"\n  missing: {k[:90]}" for k in missing[:10])
                         + "".join(f"\n  stale: {k[:90]}" for k in stale[:10])
                         + f"\nRun python site/i18n.py todo {lang}")


def markup(s):
    """Tags, code and placeholders a translation must keep as they are."""
    return sorted(re.findall(r"<code>.*?</code>|<[^>]+>|\{\{\w+\}\}", s))


def translate(src, t):
    """The page with each segment swapped for its translation; English as it is."""
    if not t:
        return src
    out, pos = [], 0
    for lo, hi in segments(src):
        out.append(src[pos:lo])
        out.append(t[fold(src[lo:hi])])
        pos = hi
    out.append(src[pos:])
    return "".join(out)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "todo":
        lang = sys.argv[2]
        path = SITE / "locales" / f"{lang}.json"
        have = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        print(json.dumps({k: "" for k in required() if k not in have}, ensure_ascii=False, indent=1))
    else:
        print(__doc__)
