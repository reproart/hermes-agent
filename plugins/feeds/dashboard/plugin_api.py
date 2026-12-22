"""Feeds plugin — HTTP API for the desktop app. Mounted at /api/plugins/feeds/.

Thin wrappers over the same store/scan/service code the CLI uses. Like every plugin route it sits
behind the dashboard's session-token middleware. ``?profile=`` scopes a request to another profile's
home (feeds are per profile), exactly like the other profile-aware endpoints.
"""

from __future__ import annotations

import time
from contextlib import contextmanager
from typing import List, Optional

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from plugins.feeds.fetch import FetchError
from plugins.feeds.opml import build_opml
from plugins.feeds.parser import FeedParseError
from plugins.feeds.scan import scan_feeds, settings
from plugins.feeds.service import add_feed_by_address, import_opml
from plugins.feeds.store import FeedNotFound, FeedStore

router = APIRouter()

MAX_OPML_BYTES = 2 * 1024 * 1024


@contextmanager
def _store(profile: Optional[str]):
    """A FeedStore of the requested profile (the dashboard's own when empty), closed afterwards."""
    from hermes_cli.web_server import _config_profile_scope

    with _config_profile_scope(profile):
        store = FeedStore()
        try:
            yield store
        finally:
            store.close()


def _public_feed(feed: dict) -> dict:
    keep = ("id", "url", "title", "site_url", "group_name", "last_checked", "last_ok", "error", "error_count", "item_count", "unread", "pending")
    return {k: feed[k] for k in keep if k in feed}


def _public_item(item: dict, *, full: bool = False) -> dict:
    out = {
        "id": item["id"],
        "feed_id": item["feed_id"],
        "feed_title": item["feed_title"],
        "group_name": item["group_name"],
        "title": item["title"],
        "url": item["url"],
        "author": item["author"],
        "published": item["published"],
        "summary": item["summary"],
        "read": bool(item["read"]),
    }
    if full:
        out["content"] = item["content"]
    return out


def _not_found(exc: FeedNotFound) -> HTTPException:
    return HTTPException(status_code=404, detail=str(exc.args[0]))


class AddFeedBody(BaseModel):
    url: str = Field(min_length=1, max_length=2000)
    title: str = Field(default="", max_length=300)
    group: str = Field(default="", max_length=100)


class EditFeedBody(BaseModel):
    title: Optional[str] = Field(default=None, max_length=300)
    group: Optional[str] = Field(default=None, max_length=100)


class ScanBody(BaseModel):
    feeds: List[int] = Field(default_factory=list)


class ReadBody(BaseModel):
    ids: Optional[List[int]] = None
    all: bool = False
    feed: Optional[int] = None
    group: str = ""


class OpmlBody(BaseModel):
    opml: str = Field(min_length=1)
    group: str = Field(default="", max_length=100)


@router.get("/feeds")
def list_feeds(profile: Optional[str] = None):
    with _store(profile) as store:
        return {"feeds": [_public_feed(f) for f in store.list_feeds()]}


@router.post("/feeds")
def add_feed(body: AddFeedBody, profile: Optional[str] = None):
    with _store(profile) as store:
        try:
            feed = add_feed_by_address(store, body.url, settings(), title=body.title, group=body.group)
        except (FetchError, FeedParseError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        # Fetch it right away so the user sees its items (a new feed is a baseline: they are read).
        if feed["created"]:
            scan_feeds(store, [feed["id"]])
        fresh = next((f for f in store.list_feeds() if f["id"] == feed["id"]), feed)
        return {"feed": _public_feed(fresh), "created": feed["created"]}


@router.patch("/feeds/{feed_id}")
def edit_feed(feed_id: int, body: EditFeedBody, profile: Optional[str] = None):
    with _store(profile) as store:
        try:
            store.update_feed(feed_id, title=body.title, group=body.group)
        except FeedNotFound as exc:
            raise _not_found(exc) from exc
        return {"feed": _public_feed(next(f for f in store.list_feeds() if f["id"] == feed_id))}


@router.delete("/feeds/{feed_id}")
def remove_feed(feed_id: int, profile: Optional[str] = None):
    with _store(profile) as store:
        try:
            store.remove_feed(feed_id)
        except FeedNotFound as exc:
            raise _not_found(exc) from exc
        return {"ok": True}


@router.post("/scan")
def scan(body: Optional[ScanBody] = None, profile: Optional[str] = None):
    with _store(profile) as store:
        try:
            report = scan_feeds(store, (body.feeds if body else None) or None)
        except FeedNotFound as exc:
            raise _not_found(exc) from exc
        return {
            "new": report.new_total,
            "errors": [{"id": f.id, "title": f.title, "error": f.error} for f in report.errors],
            "feeds": [_public_feed(f) for f in store.list_feeds()],
        }


@router.get("/items")
def list_items(
    profile: Optional[str] = None,
    unread: bool = False,
    feed: Optional[int] = None,
    group: str = "",
    days: Optional[float] = None,
    limit: int = 100,
):
    with _store(profile) as store:
        since = time.time() - days * 86400 if days else None
        items = store.list_items(unread=unread, limit=max(1, min(limit, 500)), feed=feed, group=group, since=since)
        return {"items": [_public_item(i) for i in items]}


@router.get("/items/{item_id}")
def get_item(item_id: int, profile: Optional[str] = None):
    """One item in full. Opening it marks it read."""
    with _store(profile) as store:
        item = store.get_item(item_id)
        if not item:
            raise HTTPException(status_code=404, detail=f"No item {item_id}.")
        store.mark_read([item_id])
        return {"item": _public_item({**item, "read": 1}, full=True)}


@router.post("/items/read")
def mark_read(body: ReadBody, profile: Optional[str] = None):
    if body.ids is None and not body.all:
        raise HTTPException(status_code=400, detail="Give ids or all=true.")
    with _store(profile) as store:
        return {"marked": store.mark_read(body.ids if body.ids is not None else None, feed=body.feed, group=body.group)}


@router.post("/import")
def import_feeds(body: OpmlBody, profile: Optional[str] = None):
    data = body.opml.encode("utf-8")
    if len(data) > MAX_OPML_BYTES:
        raise HTTPException(status_code=413, detail="The OPML file is too large.")
    with _store(profile) as store:
        try:
            return import_opml(store, data, body.group)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/export")
def export_feeds(profile: Optional[str] = None):
    with _store(profile) as store:
        text = build_opml([{"url": f["url"], "title": f["title"], "group": f["group_name"], "site_url": f["site_url"]} for f in store.list_feeds()])
    return Response(content=text, media_type="text/x-opml; charset=utf-8")
