"""The feeds HTTP API used by the desktop app (real router, temp HERMES_HOME, no network)."""

from __future__ import annotations

import importlib.util
import shutil
import sys
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from plugins.feeds.fetch import FetchError, FetchResult  # noqa: E402
from plugins.feeds.opml import build_opml  # noqa: E402

API_FILE = Path(__file__).resolve().parents[3] / "plugins" / "feeds" / "dashboard" / "plugin_api.py"


def feed_xml(*guids: str, title="Site") -> bytes:
    items = "".join(f"<item><title>Item {g}</title><link>https://ex.com/{g}</link><guid>{g}</guid><description>Body {g}</description></item>" for g in guids)
    return f'<rss version="2.0"><channel><title>{title}</title><link>https://ex.com</link>{items}</channel></rss>'.encode()


@pytest.fixture()
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    spec = importlib.util.spec_from_file_location("feeds_plugin_api_under_test", API_FILE)
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)  # as the dashboard does, so pydantic can resolve the models
    spec.loader.exec_module(module)

    web = pytest.importorskip("hermes_cli.web_server")  # the profile scope comes from the dashboard
    app = FastAPI()
    app.include_router(module.router, prefix="/api/plugins/feeds")

    bodies = {"https://ex.com/feed.xml": feed_xml("1", "2")}

    def fake_fetch(url, **kwargs):
        body = bodies.get(url)
        if body is None:
            raise FetchError("HTTP 404 Not Found")
        return FetchResult(status=200, body=body, final_url=url)

    import plugins.feeds.scan as scan_mod
    import plugins.feeds.service as service_mod

    monkeypatch.setattr(service_mod, "fetch", fake_fetch)
    monkeypatch.setattr(scan_mod, "fetch", fake_fetch)
    # scan_feeds binds its default fetcher at definition time, so route it through the patched name
    monkeypatch.setattr(scan_mod.scan_feeds, "__kwdefaults__", {**(scan_mod.scan_feeds.__kwdefaults__ or {}), "fetcher": fake_fetch})
    client = TestClient(app)
    client.bodies = bodies
    return client


P = "/api/plugins/feeds"


def test_add_scan_read_flow(api):
    added = api.post(f"{P}/feeds", json={"url": "ex.com/feed.xml", "group": "News"})
    assert added.status_code == 200
    feed = added.json()["feed"]
    assert (feed["title"], feed["group_name"], feed["unread"]) == ("Site", "News", 0)  # baseline: nothing unread

    api.bodies["https://ex.com/feed.xml"] = feed_xml("1", "2", "3")
    scanned = api.post(f"{P}/scan", json={}).json()
    assert scanned["new"] == 1 and scanned["errors"] == []

    items = api.get(f"{P}/items", params={"unread": True}).json()["items"]
    assert [i["title"] for i in items] == ["Item 3"] and "content" not in items[0]

    full = api.get(f"{P}/items/{items[0]['id']}").json()["item"]
    assert full["read"] is True and "content" in full
    assert api.get(f"{P}/items", params={"unread": True}).json()["items"] == []


def test_adding_an_unreachable_address_is_a_400_with_a_readable_message(api):
    response = api.post(f"{P}/feeds", json={"url": "https://nowhere.example/feed"})
    assert response.status_code == 400 and "404" in response.json()["detail"]


def test_adding_the_same_feed_twice_is_not_an_error(api):
    api.post(f"{P}/feeds", json={"url": "https://ex.com/feed.xml"})
    again = api.post(f"{P}/feeds", json={"url": "https://ex.com/feed.xml"}).json()
    assert again["created"] is False and len(api.get(f"{P}/feeds").json()["feeds"]) == 1


def test_edit_and_remove(api):
    feed = api.post(f"{P}/feeds", json={"url": "https://ex.com/feed.xml"}).json()["feed"]
    edited = api.patch(f"{P}/feeds/{feed['id']}", json={"title": "Mine", "group": "G"}).json()["feed"]
    assert (edited["title"], edited["group_name"]) == ("Mine", "G")
    assert api.delete(f"{P}/feeds/{feed['id']}").json() == {"ok": True}
    assert api.delete(f"{P}/feeds/{feed['id']}").status_code == 404
    assert api.patch(f"{P}/feeds/999", json={"title": "x"}).status_code == 404


def test_mark_read_needs_a_scope_and_all_marks_everything(api):
    api.post(f"{P}/feeds", json={"url": "https://ex.com/feed.xml"})
    api.bodies["https://ex.com/feed.xml"] = feed_xml("1", "2", "3", "4")
    api.post(f"{P}/scan", json={})
    assert api.post(f"{P}/items/read", json={}).status_code == 400
    assert api.post(f"{P}/items/read", json={"all": True}).json() == {"marked": 2}
    assert api.get(f"{P}/items", params={"unread": True}).json()["items"] == []


def test_a_missing_item_is_a_404(api):
    assert api.get(f"{P}/items/12345").status_code == 404


def test_opml_import_and_export_round_trip(api):
    opml = build_opml([{"url": "https://a/x", "title": "A", "group": "G"}, {"url": "ftp://bad/x", "title": "Bad", "group": ""}])
    assert api.post(f"{P}/import", json={"opml": opml}).json() == {"added": 1, "skipped": 0, "rejected": 1}
    exported = api.get(f"{P}/export")
    assert exported.status_code == 200 and 'xmlUrl="https://a/x"' in exported.json()["opml"]
    assert api.post(f"{P}/import", json={"opml": "not opml"}).status_code == 400


def test_a_request_can_target_another_profile(api, tmp_path, monkeypatch):
    other = tmp_path / "profiles" / "work"
    other.mkdir(parents=True)
    import hermes_cli.web_server as web

    monkeypatch.setattr(web, "_resolve_profile_dir", lambda name: other if name == "work" else tmp_path)
    api.post(f"{P}/feeds", json={"url": "https://ex.com/feed.xml"}, params={"profile": "work"})
    assert (other / "feeds.db").exists()
    assert api.get(f"{P}/feeds", params={"profile": "work"}).json()["feeds"][0]["url"] == "https://ex.com/feed.xml"
    assert api.get(f"{P}/feeds").json()["feeds"] == []  # the default profile has its own list


def test_interests_are_saved_and_report_whether_ranking_can_work(api, monkeypatch):
    import plugins.feeds.interests as interests_mod

    monkeypatch.setattr(interests_mod, "model_installed", lambda: False)
    saved = api.put(f"{P}/interests", json={"text": " Rust async \n\n borscht "}).json()
    assert saved == {"text": "Rust async\nborscht", "model_installed": False, "active": False}
    monkeypatch.setattr(interests_mod, "model_installed", lambda: True)
    assert api.get(f"{P}/interests").json()["active"] is True
    assert api.put(f"{P}/interests", json={"text": ""}).json()["active"] is False


def test_items_can_be_ranked_by_interests_and_fall_back_to_newest(api, monkeypatch):
    import numpy as np

    import plugins.feeds.interests as interests_mod

    class Model:
        def encode(self, text):
            v = np.array([1.0 if "rust" in text.lower() else 0.0, 1.0 if "soup" in text.lower() else 0.0], dtype=np.float32)
            n = float(np.linalg.norm(v))
            return v / n if n else v

    api.post(f"{P}/feeds", json={"url": "https://ex.com/feed.xml"})
    api.bodies["https://ex.com/feed.xml"] = (
        b'<rss version="2.0"><channel><title>S</title>'
        b"<item><title>Soup of the day</title><guid>a</guid><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate></item>"
        b"<item><title>Rust 2027</title><guid>b</guid><pubDate>Mon, 21 Dec 2026 09:00:00 GMT</pubDate></item>"
        b"</channel></rss>"
    )
    api.post(f"{P}/scan", json={})

    no_interests = api.get(f"{P}/items", params={"sort": "relevance", "unread": True}).json()
    assert no_interests["ranked"] is False and [i["title"] for i in no_interests["items"]] == ["Soup of the day", "Rust 2027"]

    api.put(f"{P}/interests", json={"text": "rust"})
    monkeypatch.setattr(interests_mod, "_model", lambda: Model())
    ranked = api.get(f"{P}/items", params={"sort": "relevance", "unread": True}).json()
    assert ranked["ranked"] is True
    assert [(i["title"], i["relevance"]) for i in ranked["items"]] == [("Rust 2027", 1.0), ("Soup of the day", 0.0)]
    assert api.get(f"{P}/items").json()["ranked"] is False  # default order stays newest first


def test_search_covers_the_feeds_of_every_profile(api, tmp_path, monkeypatch):
    from hermes_cli import profiles
    from plugins.feeds.store import FeedStore

    monkeypatch.setattr(profiles, "_get_default_hermes_home", lambda: tmp_path)
    monkeypatch.setattr(profiles, "_get_profiles_root", lambda: tmp_path / "profiles")
    work = tmp_path / "profiles" / "work"
    work.mkdir(parents=True)
    (tmp_path / "profiles" / "no-feeds").mkdir()
    api.post(f"{P}/feeds", json={"url": "ex.com/feed.xml"})
    FeedStore(work / "feeds.db").close()
    assert api.get(f"{P}/search", params={"q": "body"}).json()["results"], "the default profile's items"
    broken = tmp_path / "profiles" / "broken"
    broken.mkdir()
    (broken / "feeds.db").write_bytes(b"not a database" * 100)

    shutil.copy(tmp_path / "feeds.db", work / "feeds.db")
    hits = api.get(f"{P}/search", params={"q": "Item 2"}).json()["results"]
    assert {(h["profile"], h["title"]) for h in hits if h["title"] == "Item 2"} == {("default", "Item 2"), ("work", "Item 2")}
    assert not (tmp_path / "profiles" / "no-feeds" / "feeds.db").exists()
    assert api.get(f"{P}/search", params={"q": " "}).json() == {"results": []}
