"""New feed items as events that start an automation (``on feed <topic>``, see ``cron/events.py``)."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

from .scan import scan_feeds
from .search import _snippet, match_items
from .store import FeedStore, default_db_path, feed_dbs

#: The feeds are fetched for events this often at most, however many automations wait for them.
REFRESH_SECONDS = 30 * 60
_REFRESHED = "events_refreshed_at"
_CANDIDATES = 1000


def _stores() -> Iterator[Tuple[str, FeedStore]]:
    """The feeds of this profile; in the main one those of every direction."""
    from cron.events import EventError
    from hermes_cli.profiles import get_active_profile_name

    paths: List[Tuple[str, Path]] = feed_dbs()
    if get_active_profile_name() != "default":
        paths = [(name, path) for name, path in paths if path == default_db_path()]
    if not paths:
        raise EventError("There are no feeds yet. Add one on the Feeds page.", "no_feeds")
    for name, path in paths:
        store = FeedStore(path)
        try:
            yield name, store
        finally:
            store.close()


def _refresh(store: FeedStore) -> None:
    now = time.time()
    if now - float(store.get_meta(_REFRESHED, "0")) >= REFRESH_SECONDS:
        store.set_meta(_REFRESHED, str(now))
        scan_feeds(store)


def _last_id(store: FeedStore) -> int:
    return int(store._conn.execute("SELECT COALESCE(MAX(id), 0) FROM items").fetchone()[0])


def _new_items(store: FeedStore, after: int) -> List[Dict[str, Any]]:
    # The first fetch of a feed brings its archive, which is not news.
    first = "(SELECT MIN(o.fetched_at) FROM items o WHERE o.feed_id = i.feed_id)"
    return store._item_query([f"i.id > ? AND i.fetched_at > {first}"], [after], _CANDIDATES, "i.id")


def _event(name: str, item: Dict[str, Any]) -> Dict[str, Any]:
    fields = {
        "direction": name, "id": item["id"], "source": item["feed_title"], "summary": _snippet(item),
        "title": item["title"], "url": item["url"],
    }
    text = f"- {item['title']} ({item['feed_title']}, item_id {item['id']})\n  {item['url']}\n  {fields['summary']}"
    return {"key": f"{name}/{item['id']}", "title": item["title"], "text": text, "fields": fields}


def _about(store: FeedStore, items: List[Dict[str, Any]], topic: str) -> List[Dict[str, Any]]:
    if not topic or not items:
        return items
    wanted = {row["item"]["id"] for row in match_items(store, items, topic)}
    return [item for item in items if item["id"] in wanted]


def start(_schedule: Dict[str, Any]) -> Dict[str, Any]:
    return {"last": {name: _last_id(store) for name, store in _stores()}}


def poll(schedule: Dict[str, Any], state: Dict[str, Any]) -> List[Dict[str, Any]]:
    events = []
    for name, store in _stores():
        _refresh(store)
        after = state["last"].get(name, 0)
        items = _new_items(store, after)
        # More than one look can hold: go on from there next time.
        state["last"][name] = items[-1]["id"] if len(items) == _CANDIDATES else max(after, _last_id(store))
        events += [_event(name, item) for item in _about(store, items, schedule["topic"])]
    return events


def sample(schedule: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    for name, store in _stores():
        if items := _about(store, store.list_items(limit=_CANDIDATES), schedule["topic"]):
            return _event(name, items[0])
    return None
