"""Readable text of a web page, on the standard library: the main article as light Markdown.

Used for feeds that only carry a title and a link (Hacker News, Lobsters, many news sites). Not a full
readability engine: it prefers ``<article>``/``<main>``, otherwise the block with the most paragraph
text and the least link text, drops page furniture (navigation, footers, comment forms, ads) and keeps
headings, paragraphs, lists, quotes, code and links.
"""

from __future__ import annotations

import re
import urllib.parse
from html.parser import HTMLParser
from typing import List, Optional

MAX_ARTICLE_CHARS = 20000
MIN_USEFUL_CHARS = 200

_VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
_DROP = {"script", "style", "noscript", "iframe", "svg", "canvas", "form", "button", "select", "textarea", "nav", "footer", "aside", "template", "head", "dialog"}
_BOILERPLATE = re.compile(
    r"(^|[\s_-])(comment|comments|sidebar|side-bar|footer|nav|navbar|menu|share|sharing|social|cookie|consent|advert|ads|promo|related|"
    r"newsletter|subscribe|breadcrumb|pagination|toolbar|popup|modal|banner|skip)([\s_-]|$)",
    re.I,
)
_BLOCKS = {"p", "div", "section", "article", "main", "ul", "ol", "li", "blockquote", "pre", "table", "tr", "figure", "figcaption", "h1", "h2", "h3", "h4", "h5", "h6", "header", "dd", "dt", "dl", "details", "summary"}
_HEADINGS = {"h1": "#", "h2": "##", "h3": "###", "h4": "####", "h5": "#####", "h6": "######"}


class _Node:
    __slots__ = ("tag", "attrs", "children", "parent")

    def __init__(self, tag: str, attrs: dict, parent: Optional["_Node"]):
        self.tag = tag
        self.attrs = attrs
        self.children: List = []  # _Node or str
        self.parent = parent

    def text(self) -> str:
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)


class _Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = _Node("root", {}, None)
        self._cur = self.root
        self.meta: dict = {}

    def handle_starttag(self, tag, attrs):
        data = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta":
            key = (data.get("property") or data.get("name") or "").lower()
            if key and data.get("content"):
                self.meta.setdefault(key, data["content"])
            return
        node = _Node(tag, data, self._cur)
        self._cur.children.append(node)
        if tag not in _VOID:
            self._cur = node

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in _VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        node = self._cur
        while node is not self.root and node.tag != tag:
            node = node.parent
        if node is not self.root:
            self._cur = node.parent

    def handle_data(self, data):
        self._cur.children.append(data)


def _is_junk(node: _Node) -> bool:
    if node.tag in _DROP:
        return True
    if node.attrs.get("hidden") is not None or node.attrs.get("aria-hidden") == "true":
        return True
    if node.tag in ("article", "main", "body", "html"):
        return False
    marks = f"{node.attrs.get('class', '')} {node.attrs.get('id', '')} {node.attrs.get('role', '')}"
    return bool(marks.strip()) and bool(_BOILERPLATE.search(marks)) and node.attrs.get("role") != "main"


def _prune(node: _Node) -> None:
    node.children = [c for c in node.children if isinstance(c, str) or not _is_junk(c)]
    for child in node.children:
        if isinstance(child, _Node):
            _prune(child)


def _walk(node: _Node):
    for child in node.children:
        if isinstance(child, _Node):
            yield child
            yield from _walk(child)


def _link_text_len(node: _Node) -> int:
    return sum(len(a.text()) for a in _walk(node) if a.tag == "a")


def _score(node: _Node) -> float:
    """Paragraph text a block holds directly, discounted by how much of it is links."""
    paragraphs = [c.text().strip() for c in node.children if isinstance(c, _Node) and c.tag in ("p", "pre", "blockquote", "li")]
    useful = sum(len(p) for p in paragraphs if len(p) >= 40)
    if not useful:
        return 0.0
    total = max(1, len(node.text()))
    return useful * max(0.1, 1 - _link_text_len(node) / total)


def _pick_container(root: _Node) -> _Node:
    articles = [n for n in _walk(root) if n.tag == "article" and len(n.text().strip()) > MIN_USEFUL_CHARS]
    if articles:
        return max(articles, key=lambda n: len(n.text()))
    for tag_test in (lambda n: n.tag == "main", lambda n: n.attrs.get("role") == "main"):
        mains = [n for n in _walk(root) if tag_test(n) and len(n.text().strip()) > MIN_USEFUL_CHARS]
        if mains:
            return max(mains, key=lambda n: len(n.text()))
    candidates = [n for n in _walk(root) if n.tag in ("div", "section", "body")]
    best = max(candidates, key=_score, default=root)
    return best if _score(best) > 0 else root


def _absolute(href: str, base: str) -> str:
    href = href.strip()
    if not href or href.startswith(("#", "javascript:", "mailto:", "data:")):
        return ""
    joined = urllib.parse.urljoin(base, href)
    return joined if joined.lower().startswith(("http://", "https://")) else ""


def _inline(node: _Node, base: str) -> str:
    out: List[str] = []
    for child in node.children:
        if isinstance(child, str):
            out.append(child)
            continue
        if child.tag == "br":
            out.append("\n")
        elif child.tag == "a":
            text = _inline(child, base).strip()
            href = _absolute(child.attrs.get("href", ""), base)
            out.append(f"[{text}]({href.replace(')', '%29').replace(' ', '%20')})" if text and href else text)
        elif child.tag in ("strong", "b"):
            inner = _inline(child, base).strip()
            out.append(f"**{inner}**" if inner else "")
        elif child.tag in ("em", "i"):
            inner = _inline(child, base).strip()
            out.append(f"*{inner}*" if inner else "")
        elif child.tag == "code":
            inner = child.text().strip()
            out.append(f"`{inner}`" if inner else "")
        elif child.tag in _BLOCKS:
            out.append(" " + _inline(child, base) + " ")
        else:
            out.append(_inline(child, base))
    return "".join(out)


def _squash(text: str) -> str:
    return re.sub(r"[ \t\r\f\v\xa0]+", " ", text).strip()


def _render(node: _Node, base: str, out: List[str], depth: int = 0) -> None:
    for child in node.children:
        if isinstance(child, str):
            if child.strip():
                out.append(_squash(child))
            continue
        tag = child.tag
        if tag in _HEADINGS:
            text = _squash(_inline(child, base))
            if text:
                out.append(f"{_HEADINGS[tag]} {text}")
        elif tag == "p" or tag == "figcaption" or tag == "summary":
            text = _squash(_inline(child, base))
            if text:
                out.append(text)
        elif tag == "pre":
            code = child.text().strip("\n")
            if code.strip():
                out.append(f"```\n{code}\n```")
        elif tag == "blockquote":
            inner: List[str] = []
            _render(child, base, inner, depth + 1)
            text = "\n\n".join(inner) if inner else _squash(_inline(child, base))
            if text:
                out.append("\n".join(f"> {line}" if line else ">" for line in text.splitlines()))
        elif tag in ("ul", "ol"):
            items = [c for c in child.children if isinstance(c, _Node) and c.tag == "li"]
            lines = []
            for index, li in enumerate(items, 1):
                text = _squash(_inline(li, base))
                if text:
                    lines.append(f"{index}. {text}" if tag == "ol" else f"- {text}")
            if lines:
                out.append("\n".join(lines))
        elif tag == "table":
            continue  # tables rarely survive as text; skip rather than emit a mess
        elif tag in _BLOCKS or tag in ("a", "span", "body", "html", "center", "font", "u", "small", "strong", "b", "em", "i", "mark", "time", "label"):
            if tag in ("a", "span", "strong", "b", "em", "i", "mark", "time", "small", "u", "font", "label") and not any(
                isinstance(c, _Node) and c.tag in _BLOCKS for c in child.children
            ):
                text = _squash(_inline(child, base))
                if text:
                    out.append(text)
            else:
                _render(child, base, out, depth + 1)


def extract_article(html: str, base_url: str = "") -> str:
    """The readable main text of *html* as Markdown, '' when there is none worth showing.

    Falls back to the page's own description (``og:description`` / ``description``) when the body
    yields almost nothing (JS-rendered pages)."""
    builder = _Builder()
    try:
        builder.feed(html[:2_000_000])
        builder.close()
    except Exception:  # noqa: BLE001 — malformed markup must not break the feed
        pass
    root = builder.root
    _prune(root)
    container = _pick_container(root)
    parts: List[str] = []
    _render(container, base_url, parts)
    text = "\n\n".join(p for p in parts if p.strip())
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if len(text) < MIN_USEFUL_CHARS:
        description = builder.meta.get("og:description") or builder.meta.get("description") or ""
        if description.strip() and len(description.strip()) > len(text):
            text = _squash(description)
    if len(text) > MAX_ARTICLE_CHARS:
        text = text[:MAX_ARTICLE_CHARS].rsplit("\n", 1)[0].rstrip() + "\n\n…"
    return text
