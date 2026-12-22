"""Operations shared by the CLI and the app's HTTP API."""

from __future__ import annotations

from typing import Any, Dict

import re
import urllib.parse

from .fetch import FetchError, discover_feed_urls, fetch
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
