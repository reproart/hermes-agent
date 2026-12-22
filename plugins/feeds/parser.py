"""RSS 2.0, RSS 1.0 (RDF) and Atom parsing on the standard library, with limits.

Tag names are compared without their XML namespace (``content:encoded`` is ``encoded``), which is
enough for every feed seen in practice and keeps the parser small. Untrusted input: the body is
size-capped by the fetcher and any document that declares entities is refused (the entity-expansion
"billion laughs" attack); expat does not fetch external entities.
"""

from __future__ import annotations

import hashlib
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from typing import List, Optional
from xml.etree import ElementTree

MAX_SUMMARY_CHARS = 2000
MAX_CONTENT_CHARS = 8000


class FeedParseError(ValueError):
    """The document is not a feed we can read."""


@dataclass
class Entry:
    guid: str
    title: str
    url: str
    published: float  # epoch seconds (the fetch time when the feed gives no date)
    author: str = ""
    summary: str = ""
    content: str = ""


@dataclass
class ParsedFeed:
    title: str
    site_url: str
    entries: List[Entry] = field(default_factory=list)


# -- text --------------------------------------------------------------------------------------

class _TextExtractor(HTMLParser):
    _BLOCK = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "section", "article"}
    _SKIP = {"script", "style", "noscript", "iframe", "svg", "head"}

    def __init__(self, links: bool = True):
        super().__init__(convert_charrefs=True)
        self.parts: List[str] = []
        self._skip = 0
        self._links = links
        self._hrefs: List[Optional[str]] = []  # one entry per open <a>; None = not a web link

    def handle_starttag(self, tag, attrs):
        if tag in self._SKIP:
            self._skip += 1
        elif tag == "a" and not self._skip:
            href = dict(attrs).get("href") or ""
            web = href.strip() if self._links and re.match(r"^https?://", href.strip(), re.I) else None
            self._hrefs.append(web)
            if web:
                self.parts.append("[")
        elif tag in self._BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self._SKIP and self._skip:
            self._skip -= 1
        elif tag == "a" and not self._skip and self._hrefs:
            href = self._hrefs.pop()
            if href:
                self.parts.append(f"]({href.replace(')', '%29').replace(' ', '%20')})")
        elif tag in self._BLOCK:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self._skip:
            self.parts.append(data)


def html_to_text(html: str, limit: int = MAX_CONTENT_CHARS, *, links: bool = True) -> str:
    """Text of an HTML fragment: tags and scripts gone, entities decoded, blank runs collapsed.

    Web links are kept as Markdown ``[text](url)`` (some feeds are nothing but a link, e.g. Hacker News
    items are just "Comments"); ``links=False`` gives plain words."""
    if not html:
        return ""
    if "<" not in html and "&" not in html:
        text = html
    else:
        extractor = _TextExtractor(links)
        try:
            extractor.feed(html)
            extractor.close()
            text = "".join(extractor.parts)
        except Exception:  # noqa: BLE001 — broken markup: fall back to a crude strip
            text = unescape(re.sub(r"<[^>]*>", " ", html))
    text = re.sub(r"\[\s*\]\([^)]*\)", "", text)  # image-only links have no text: nothing to show or click
    text = text.replace("\xa0", " ")
    text = re.sub(r"[ \t\r\f\v]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text[:limit]


# -- dates -------------------------------------------------------------------------------------

def parse_date(value: Optional[str]) -> Optional[float]:
    if not value or not value.strip():
        return None
    text = value.strip()
    try:
        parsed = parsedate_to_datetime(text)  # RFC 822 (RSS pubDate)
    except (TypeError, ValueError):
        parsed = None
    if parsed is None:
        try:
            iso = text.replace("Z", "+00:00") if text.endswith("Z") else text
            parsed = datetime.fromisoformat(iso)  # RFC 3339 / ISO 8601 (Atom, dc:date)
        except ValueError:
            try:
                parsed = datetime.strptime(text[:10], "%Y-%m-%d")
            except ValueError:
                return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.timestamp()


# -- xml ---------------------------------------------------------------------------------------

def _local(tag) -> str:
    return tag.rsplit("}", 1)[-1].lower() if isinstance(tag, str) else ""


def _children(node, name: str):
    return [c for c in node if _local(c.tag) == name]


def _first(node, *names: str):
    for child in node:
        if _local(child.tag) in names:
            return child
    return None


def _text(node, *names: str) -> str:
    child = _first(node, *names)
    if child is None:
        return ""
    return "".join(child.itertext()).strip() if len(child) else (child.text or "").strip()


def _link(node) -> str:
    """The article URL: RSS <link>text</link>, or Atom <link rel="alternate" href=…>."""
    best = ""
    for child in _children(node, "link"):
        href = child.get("href")
        if href:
            rel = (child.get("rel") or "alternate").lower()
            if rel == "alternate":
                return href.strip()
            best = best or href.strip()
        elif (child.text or "").strip():
            return child.text.strip()
    return best


def _entry(node, fetched_at: float) -> Optional[Entry]:
    title = html_to_text(_text(node, "title"), 300, links=False).replace("\n", " ")
    url = _link(node)
    guid = _text(node, "guid", "id") or url
    raw_summary = _text(node, "summary", "description")
    raw_content = _text(node, "encoded", "content")
    published = parse_date(_text(node, "pubdate", "published", "date", "updated")) or fetched_at
    author = _text(node, "creator", "author")
    if _first(node, "author") is not None and len(_first(node, "author")):
        author = _text(_first(node, "author"), "name") or author
    if not (title or url or raw_summary or raw_content):
        return None
    summary = html_to_text(raw_summary or raw_content, MAX_SUMMARY_CHARS)
    content = html_to_text(raw_content, MAX_CONTENT_CHARS) if raw_content else ""
    if not guid:
        guid = hashlib.sha1(f"{title}|{published}".encode("utf-8")).hexdigest()
    return Entry(guid=guid[:500], title=title or url or "(untitled)", url=url, published=published, author=author, summary=summary, content=content)


def parse_feed(data: bytes, *, now: Optional[float] = None) -> ParsedFeed:
    """Parse an RSS/Atom/RDF document. Raises FeedParseError for anything else."""
    fetched_at = now if now is not None else time.time()
    head = data[:2000].lstrip().lower()
    if head.startswith((b"<!doctype html", b"<html")):
        raise FeedParseError("this is an HTML page, not a feed")
    if b"<!entity" in data.lower():
        raise FeedParseError("the document declares XML entities; refused")
    try:
        root = ElementTree.fromstring(data)
    except ElementTree.ParseError as exc:
        raise FeedParseError(f"not valid XML: {exc}") from exc

    kind = _local(root.tag)
    if kind == "feed":  # Atom
        channel, items = root, _children(root, "entry")
    elif kind in ("rss", "rdf"):
        channel = _first(root, "channel")
        if channel is None:
            raise FeedParseError("no <channel> in the document")
        items = _children(channel, "item") if kind == "rss" else _children(root, "item")
        if not items:
            items = _children(channel, "item")
    else:
        raise FeedParseError(f"unknown document type <{kind}>")

    entries: List[Entry] = []
    seen = set()
    for node in items:
        entry = _entry(node, fetched_at)
        if entry and entry.guid not in seen:
            seen.add(entry.guid)
            entries.append(entry)
    return ParsedFeed(title=html_to_text(_text(channel, "title"), 200, links=False).replace("\n", " "), site_url=_link(channel), entries=entries)
