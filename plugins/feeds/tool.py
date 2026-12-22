"""The ``feeds`` tool: the model works with the RSS items already fetched (service-gated).

It appears only when the active profile has at least one feed, so it costs nothing in the tool schema for
everyone else. Everything runs on what is in feeds.db; the network is touched only by ``refresh`` and by
``read`` (once per item, to fetch the original page when the feed gave only a link).
"""

from __future__ import annotations

import logging
import sqlite3
import time
from typing import Any, Dict

from tools.registry import tool_error, tool_result

from .scan import scan_feeds, settings
from .search import search_items
from .service import ensure_article
from .store import FeedNotFound, FeedStore, default_db_path

logger = logging.getLogger(__name__)

MAX_READ_CHARS = 12000

FEEDS_SCHEMA = {
    "name": "feeds",
    "description": (
        "The user's RSS/Atom feeds (already subscribed, already fetched). Use this FIRST for anything about their "
        "feeds or news they follow; do not re-download feeds or search the web for what is already stored. "
        "action=\"search\": find items by meaning and words in any language (query may list several topics separated "
        "by commas or newlines, e.g. \"smart home, Home Assistant, умный дом\"); filters: group, feed, days, "
        "unread_only; returns id, title, url, feed, date, snippet. "
        "action=\"read\": the full text of one item by item_id (fetches the original page once if the feed gave only a "
        "link); read the best matches, then answer with their urls. "
        "action=\"list\": the feeds and their ids. action=\"refresh\": fetch the feeds now for new items (network; "
        "only when asked for the latest)."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["search", "read", "list", "refresh"], "description": "Default: search when query is given, else list."},
            "query": {"type": "string", "description": "What to look for (search)."},
            "item_id": {"type": "integer", "description": "Item id from a search result (read)."},
            "group": {"type": "string", "description": "Only this feed group."},
            "feed": {"type": "string", "description": "Only this feed (id or title)."},
            "days": {"type": "number", "description": "Only items from the last N days."},
            "unread_only": {"type": "boolean", "description": "Only items the user has not read yet."},
            "limit": {"type": "integer", "description": "Max search results (default 10, max 30)."},
        },
    },
}


def check_feeds() -> bool:
    """True when the active profile has a feed list with at least one feed. Cheap and never raises."""
    try:
        path = default_db_path()
        if not path.exists():
            return False
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=2)
        try:
            return conn.execute("SELECT 1 FROM feeds LIMIT 1").fetchone() is not None
        finally:
            conn.close()
    except Exception:  # noqa: BLE001 — availability checks must never raise
        return False


def _feed_id(store: FeedStore, ref: Any):
    return store.find_feed(ref)["id"] if ref not in (None, "") else None


def handle_feeds(args: Dict[str, Any], **_kwargs) -> str:
    args = args or {}
    action = (args.get("action") or ("search" if args.get("query") else "list")).strip().lower()
    store = FeedStore()
    try:
        config = settings()
        if action == "list":
            feeds = store.list_feeds(args.get("group") or "")
            return tool_result(
                {
                    "feeds": [
                        {"id": f["id"], "title": f["title"] or f["url"], "group": f["group_name"], "url": f["url"], "unread": f["unread"], "items": f["item_count"], "error": f["error"] or None}
                        for f in feeds
                    ]
                }
            )
        if action == "search":
            query = (args.get("query") or "").strip()
            if not query:
                return tool_error("query is required for search")
            found = search_items(
                store,
                query,
                group=args.get("group") or "",
                feed=_feed_id(store, args.get("feed")),
                days=float(args["days"]) if args.get("days") else None,
                unread=bool(args.get("unread_only")),
                limit=int(args.get("limit") or 10),
                threshold=float(config["interest_threshold"]),
            )
            if found["unindexed"]:
                found["note"] = f"{found['unindexed']} older items are not yet indexed by meaning; they were matched by words only."
            if not found["semantic"]:
                found["note"] = "Matched by words only (the local search model is not installed: `hermes semantic install`)."
            return tool_result(found)
        if action == "read":
            try:
                item = store.get_item(int(args.get("item_id")))
            except (TypeError, ValueError):
                return tool_error("item_id (an integer from a search result) is required for read")
            if not item:
                return tool_error(f"No item {args.get('item_id')}.")
            item = ensure_article(store, item, config)
            text = (item.get("content") or item.get("summary") or "").strip()
            return tool_result(
                {
                    "id": item["id"],
                    "title": item["title"],
                    "url": item["url"],
                    "feed": item["feed_title"],
                    "published": time.strftime("%Y-%m-%d", time.localtime(item["published"])),
                    "author": item["author"] or None,
                    "text": text[:MAX_READ_CHARS] + ("…" if len(text) > MAX_READ_CHARS else ""),
                    "page_text_fetched": bool(item.get("article")),
                }
            )
        if action == "refresh":
            refs = [args["feed"]] if args.get("feed") else None
            report = scan_feeds(store, refs, config=config)
            return tool_result({"new_items": report.new_total, "errors": [{"feed": f.title, "error": f.error} for f in report.errors]})
        return tool_error(f"Unknown action {action!r}; use search, read, list or refresh.")
    except FeedNotFound as exc:
        return tool_error(str(exc.args[0]))
    except Exception as exc:  # noqa: BLE001
        logger.warning("feeds tool failed: %s", exc)
        return tool_error(f"feeds failed: {exc}")
    finally:
        store.close()
