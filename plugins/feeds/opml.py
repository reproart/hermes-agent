"""OPML import/export: the interchange format of every feed reader. Folders become groups."""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple
from xml.etree import ElementTree
from xml.sax.saxutils import quoteattr


def parse_opml(data: bytes) -> List[Dict[str, str]]:
    """``[{"url", "title", "group"}]`` for every feed outline (``xmlUrl``), nested folders as groups."""
    if b"<!entity" in data.lower():
        raise ValueError("The OPML file declares XML entities; refused.")
    try:
        root = ElementTree.fromstring(data)
    except ElementTree.ParseError as exc:
        raise ValueError(f"Not a valid OPML file: {exc}") from exc
    body = next((c for c in root if c.tag.lower().endswith("body")), None)
    if body is None:
        raise ValueError("Not an OPML file (no <body>).")

    found: List[Dict[str, str]] = []

    def walk(node, group: str) -> None:
        for outline in node:
            if not outline.tag.lower().endswith("outline"):
                continue
            attrs = {k.lower(): v for k, v in outline.attrib.items()}
            url = (attrs.get("xmlurl") or "").strip()
            title = (attrs.get("title") or attrs.get("text") or "").strip()
            if url:
                found.append({"url": url, "title": title, "group": group})
            if len(outline):
                walk(outline, title or group if not url else group)

    walk(body, "")
    return found


def build_opml(feeds: List[Dict[str, str]], title: str = "Hermes feeds") -> str:
    """OPML 2.0 text; feeds with a group are nested under a folder outline."""
    by_group: Dict[str, List[Dict[str, str]]] = {}
    for feed in feeds:
        by_group.setdefault(feed.get("group") or "", []).append(feed)

    def outline(feed: Dict[str, str], indent: str) -> str:
        attrs = f'type="rss" text={quoteattr(feed.get("title") or feed["url"])} xmlUrl={quoteattr(feed["url"])}'
        if feed.get("site_url"):
            attrs += f' htmlUrl={quoteattr(feed["site_url"])}'
        return f"{indent}<outline {attrs}/>"

    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">', f"  <head><title>{quoteattr(title)[1:-1]}</title></head>", "  <body>"]
    for feed in by_group.pop("", []):
        lines.append(outline(feed, "    "))
    for group in sorted(by_group):
        lines.append(f"    <outline text={quoteattr(group)} title={quoteattr(group)}>")
        lines.extend(outline(feed, "      ") for feed in by_group[group])
        lines.append("    </outline>")
    lines += ["  </body>", "</opml>", ""]
    return "\n".join(lines)
