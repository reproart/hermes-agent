"""Operations shared by the CLI and the app's HTTP API."""

from __future__ import annotations

from typing import Any, Dict

import re
import urllib.parse

from .article import MIN_USEFUL_CHARS, extract_article
from .fetch import FetchError, decode_body, discover_feed_urls, fetch
from .opml import parse_opml
from .parser import FeedParseError, parse_feed
from .store import FeedStore


def resolve_feed_url(url: str, config: Dict[str, Any]) -> Dict[str, Any]:
    """Fetch *url*; if it is a web page, follow its advertised feed. Returns url/title/site_url."""
    result = fetch(url, timeout=float(config["timeout_seconds"]), allow_private=bool(config["allow_private_hosts"]))
    try:
        parsed = parse_feed(result.body)
        return {"url": result.final_url or url, "title": parsed.title, "site_url": parsed.site_url}
    except FeedParseError as first_error:
        candidates = discover_feed_urls(result.body.decode("utf-8", "replace"), result.final_url or url)
        for candidate in candidates:
            try:
                inner = fetch(candidate, timeout=float(config["timeout_seconds"]), allow_private=bool(config["allow_private_hosts"]))
                parsed = parse_feed(inner.body)
            except (FetchError, FeedParseError):
                continue
            return {"url": inner.final_url or candidate, "title": parsed.title, "site_url": parsed.site_url or url}
        raise FeedParseError(f"{first_error}; and no feed link was found on that page") from first_error


def add_feed_by_address(store: FeedStore, address: str, config: Dict[str, Any], *, title: str = "", group: str = "") -> Dict[str, Any]:
    """Add a feed given a feed address or a site address (``https://`` is assumed when missing).

    Raises FetchError / FeedParseError with a message meant for the user. The returned dict is the
    feed row plus ``created`` and ``discovered_from`` (the address the user gave, when it differed).
    """
    url = address.strip()
    if not re.match(r"^[a-z][a-z0-9+.-]*://", url, re.I):
        url = "https://" + url
    found = resolve_feed_url(url, config)
    feed = store.add_feed(found["url"], title=title or found["title"], group=group, site_url=found["site_url"])
    feed["discovered_from"] = url if found["url"] != url else ""
    return feed


def import_opml(store: FeedStore, data: bytes, group: str = "") -> Dict[str, int]:
    """File every http(s) feed of an OPML document; folders become groups. Raises ValueError."""
    added = skipped = rejected = 0
    for entry in parse_opml(data):
        if urllib.parse.urlparse(entry["url"]).scheme not in ("http", "https"):
            rejected += 1
            continue
        if store.add_feed(entry["url"], title=entry["title"], group=entry["group"] or group)["created"]:
            added += 1
        else:
            skipped += 1
    return {"added": added, "skipped": skipped, "rejected": rejected}


PAGE_ACCEPT = "text/html, application/xhtml+xml;q=0.9, */*;q=0.1"
MAX_PAGE_BYTES = 2 * 1024 * 1024
SHORT_FEED_TEXT = 600  # a feed that gives more than this already carries the story


def ensure_article(store: FeedStore, item: Dict[str, Any], config: Dict[str, Any], *, fetcher=None) -> Dict[str, Any]:
    """Give a short item (title + link only) the text of its page, once.

    Fetches ``item["url"]`` (same safety rules as feeds), extracts the readable text and keeps it with
    the item; a failure is remembered so a dead link is not retried on every open. Returns the item
    with ``content`` set to the best text we have. Never raises: the item is simply returned as is.
    """
    fetcher = fetcher or fetch
    own = (item.get("content") or item.get("summary") or "").strip()
    stored = (item.get("article") or "").strip()
    if stored:
        return {**item, "content": stored}
    if (
        not config.get("fetch_articles", True)
        or item.get("article_state")
        or not item.get("url")
        or len(own) >= SHORT_FEED_TEXT
    ):
        return item
    text, state = "", "failed"
    try:
        result = fetcher(
            item["url"],
            timeout=float(config["timeout_seconds"]),
            allow_private=bool(config["allow_private_hosts"]),
            accept=PAGE_ACCEPT,
            max_bytes=MAX_PAGE_BYTES,
        )
        kind = (result.content_type or "").lower()
        if result.status == 200 and ("html" in kind or "xml" in kind or not kind):
            text = extract_article(decode_body(result.body, result.content_type), result.final_url or item["url"])
            if len(text) >= max(MIN_USEFUL_CHARS // 2, len(own) + 40):
                state = "ok"
            else:
                text = ""
    except Exception:  # noqa: BLE001 — a page that will not load must not break opening the item
        text = ""
    store.set_article(item["id"], text, state)
    return {**item, "article": text, "article_state": state, "content": text or own}
