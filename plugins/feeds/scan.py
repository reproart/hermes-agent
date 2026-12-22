"""Fetching every feed of the list (concurrently) and filing what is new."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence

from .fetch import FetchError, FetchResult, fetch
from .parser import FeedParseError, parse_feed
from .store import FeedStore

DEFAULTS = {
    "timeout_seconds": 15,
    "allow_private_hosts": False,
    "max_items_per_feed": 200,
    "retention_days": 90,
    "workers": 8,
    "interest_threshold": 0.25,
    "fetch_articles": True,
}


def settings() -> Dict[str, Any]:
    """``feeds:`` from config.yaml over the defaults."""
    try:
        from hermes_cli.config import load_config

        section = load_config().get("feeds")
    except Exception:  # noqa: BLE001
        section = None
    merged = dict(DEFAULTS)
    if isinstance(section, dict):
        merged.update({k: v for k, v in section.items() if k in DEFAULTS})
    return merged


@dataclass
class FeedReport:
    id: int
    title: str
    status: str  # "ok" | "not_modified" | "error"
    new: int = 0
    error: str = ""


@dataclass
class ScanReport:
    feeds: List[FeedReport] = field(default_factory=list)

    @property
    def new_total(self) -> int:
        return sum(f.new for f in self.feeds)

    @property
    def errors(self) -> List[FeedReport]:
        return [f for f in self.feeds if f.status == "error"]


def scan_feeds(
    store: FeedStore,
    refs: Optional[Sequence[Any]] = None,
    *,
    fetcher: Callable[..., FetchResult] = fetch,
    config: Optional[Dict[str, Any]] = None,
) -> ScanReport:
    """Fetch the given feeds (all when ``refs`` is empty), file new items, remember validators."""
    cfg = {**settings(), **(config or {})}
    feeds = [store.find_feed(ref) for ref in refs] if refs else store.list_feeds()
    report = ScanReport()
    if not feeds:
        return report

    def work(feed: Dict[str, Any]):
        try:
            return feed, fetcher(
                feed["url"],
                etag=feed.get("etag") or "",
                last_modified=feed.get("last_modified") or "",
                timeout=float(cfg["timeout_seconds"]),
                allow_private=bool(cfg["allow_private_hosts"]),
            ), None
        except FetchError as exc:
            return feed, None, str(exc)
        except Exception as exc:  # noqa: BLE001 — one bad feed must not stop the scan
            return feed, None, f"Unexpected error: {exc}"

    with ThreadPoolExecutor(max_workers=max(1, min(int(cfg["workers"]), len(feeds)))) as pool:
        outcomes = list(pool.map(work, feeds))

    for feed, result, error in outcomes:
        title = feed.get("title") or feed["url"]
        if error or result is None:
            store.record_fetch(feed["id"], error=error or "No response.")
            report.feeds.append(FeedReport(feed["id"], title, "error", error=error or "No response."))
            continue
        if result.status == 304:
            store.record_fetch(feed["id"], etag=result.etag, last_modified=result.last_modified)
            report.feeds.append(FeedReport(feed["id"], title, "not_modified"))
            continue
        try:
            parsed = parse_feed(result.body, now=time.time())
        except FeedParseError as exc:
            store.record_fetch(feed["id"], error=str(exc))
            report.feeds.append(FeedReport(feed["id"], title, "error", error=str(exc)))
            continue
        baseline = store.item_count(feed["id"]) == 0
        new = store.add_items(feed["id"], parsed.entries, baseline=baseline)
        store.record_fetch(
            feed["id"], etag=result.etag, last_modified=result.last_modified, title=parsed.title, site_url=parsed.site_url
        )
        report.feeds.append(FeedReport(feed["id"], feed.get("title") or parsed.title or feed["url"], "ok", new=0 if baseline else new))
    store.prune(int(cfg["retention_days"]), int(cfg["max_items_per_feed"]))
    _index_new_items(store)
    return report


def _index_new_items(store: FeedStore, max_seconds: float = 20.0) -> None:
    """Embed new items now (when the local model is installed), so search and ranking are instant later."""
    try:
        from .interests import _model
        from .vectors import fill_vectors

        model = _model()
        if model is not None:
            fill_vectors(store, model, max_seconds=max_seconds)
    except Exception:  # noqa: BLE001 — indexing is an optimisation; a scan must not fail because of it
        pass
