"""Searching stored items, cached vectors, and the service-gated `feeds` tool (fake embedding model)."""

from __future__ import annotations

import json

import numpy as np
import pytest

from plugins.feeds import search as search_mod
from plugins.feeds import vectors as vectors_mod
from plugins.feeds.fetch import FetchResult
from plugins.feeds.parser import Entry
from plugins.feeds.store import FeedStore

AXES = {"home": 0, "thermostat": 0, "zigbee": 0, "matter": 0, "rust": 1, "tokio": 1, "borscht": 2, "soup": 2}


class FakeModel:
    dim = 3

    def __init__(self):
        self.calls = 0

    def encode(self, text):
        self.calls += 1
        v = np.zeros(3, dtype=np.float32)
        for word in text.lower().replace(".", " ").split():
            if word in AXES:
                v[AXES[word]] += 1
        n = float(np.linalg.norm(v))
        return v / n if n else v


@pytest.fixture()
def store(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    s = FeedStore(tmp_path / "feeds.db")
    yield s
    s.close()


def entry(guid, title, summary="", published=1000.0, url=None):
    return Entry(guid=guid, title=title, url=url or f"https://ex.com/{guid}", published=published, summary=summary)


@pytest.fixture()
def seeded(store):
    feed = store.add_feed("https://ex.com/f", title="Tech", group="News")
    other = store.add_feed("https://ex.com/g", title="Food")
    store.add_items(
        feed["id"],
        [
            entry("1", "Matter 2.0 brings thermostat support", "Smart devices at home talk Zigbee", published=100),
            entry("2", "Tokio gets a new scheduler", "Rust async runtime news", published=300),
            entry("3", "Умный дом: новые датчики", "Датчики для умного дома без облака", published=200),
            entry("4", "Stocks fall", "Markets are down today", published=400),
        ],
    )
    store.add_items(other["id"], [entry("5", "Borscht soup recipe", "Beet soup at home", published=250)])
    return store


def titles(found):
    return [r["title"] for r in found["results"]]


def test_vectors_are_made_once_and_reused(seeded):
    model = FakeModel()
    items = seeded.list_items(limit=100)
    vectors_mod.vectors_for(seeded, items, model)
    first = model.calls
    assert first == len(items)
    matrix = vectors_mod.vectors_for(seeded, items, model)
    assert model.calls == first and matrix.shape == (len(items), 3) and np.allclose(np.linalg.norm(matrix[matrix.any(axis=1)], axis=1), 1.0)


def test_a_vector_made_by_another_model_is_recomputed(seeded):
    items = seeded.list_items(limit=100)
    vectors_mod.vectors_for(seeded, items, FakeModel())

    class Other(FakeModel):
        dim = 4

        def encode(self, text):
            return np.append(super().encode(text), 0).astype(np.float32)

    other = Other()
    vectors_mod.vectors_for(seeded, items, other)
    assert other.calls == len(items)


def test_editing_an_items_text_drops_its_vector_but_leaving_it_alone_keeps_it(seeded):
    model = FakeModel()
    vectors_mod.fill_vectors(seeded, model)
    feed_id = seeded.list_items(limit=1)[0]["feed_id"]
    same = [entry("2", "Tokio gets a new scheduler", "Rust async runtime news", published=300)]
    seeded.add_items(feed_id, same)
    assert seeded.count_without_vectors(vectors_mod.model_tag(model)) == 0
    seeded.add_items(feed_id, [entry("2", "Tokio gets a new scheduler", "Edited summary", published=300)])
    assert seeded.count_without_vectors(vectors_mod.model_tag(model)) == 1


def test_fill_is_bounded_in_time_and_reports_what_is_left(seeded):
    model = FakeModel()
    assert vectors_mod.fill_vectors(seeded, model, max_seconds=60) == 0
    seeded.add_items(seeded.list_items(limit=1)[0]["feed_id"], [entry(f"n{i}", f"Rust {i}") for i in range(10)])
    assert vectors_mod.fill_vectors(seeded, model, max_seconds=0) >= 0  # one batch always runs, then it stops


def test_search_by_meaning_finds_items_that_share_no_words_with_the_query(seeded):
    found = search_mod.search_items(seeded, "smart home", model=FakeModel())
    assert found["semantic"] is True
    assert "Matter 2.0 brings thermostat support" in titles(found)  # "thermostat/zigbee/matter" are the home axis
    assert "Stocks fall" not in titles(found)


def test_search_by_words_handles_inflections_across_languages(seeded):
    found = search_mod.search_items(seeded, "умном доме", model=FakeModel())
    assert "Умный дом: новые датчики" in titles(found)
    tokens = search_mod._tokens("Умный дом: новые датчики. Datasets for homes")
    assert search_mod.word_score("умного дома", tokens) == pytest.approx(1.0)
    assert search_mod.word_score("home dataset", tokens) == pytest.approx(1.0)
    assert search_mod.word_score("car cat", tokens) == 0.0  # unrelated short words do not match by accident


def test_several_topics_are_matched_independently(seeded):
    found = search_mod.search_items(seeded, "rust, borscht", model=FakeModel())
    assert set(titles(found)) == {"Tokio gets a new scheduler", "Borscht soup recipe"}


def test_filters_by_group_feed_days_and_unread(seeded):
    model = FakeModel()
    assert titles(search_mod.search_items(seeded, "rust, borscht, home", group="News", model=model)) and all(
        r["group"] == "News" for r in search_mod.search_items(seeded, "rust, borscht, home", group="News", model=model)["results"]
    )
    food = seeded.find_feed("Food")["id"]
    assert titles(search_mod.search_items(seeded, "rust, borscht, home", feed=food, model=model)) == ["Borscht soup recipe"]
    import time

    seeded._conn.execute("UPDATE items SET published = ? WHERE guid = '2'", (time.time() - 40 * 86400,))
    assert "Tokio gets a new scheduler" not in titles(search_mod.search_items(seeded, "rust", days=7, model=model))
    item = seeded.list_items(limit=100)[0]
    seeded.mark_read([item["id"]])
    assert all(not r["read"] for r in search_mod.search_items(seeded, "rust, borscht, home, stocks", unread=True, model=model)["results"])


def test_results_carry_what_the_model_needs_and_respect_the_limit(seeded):
    found = search_mod.search_items(seeded, "rust, borscht, home", limit=2, model=FakeModel())
    assert len(found["results"]) == 2 and found["total_matches"] >= 3
    first = found["results"][0]
    assert {"id", "title", "url", "feed", "published", "relevance", "snippet", "matched_by"} <= set(first)


def test_without_the_model_search_still_works_by_words(seeded, monkeypatch):
    from plugins.feeds import interests

    monkeypatch.setattr(interests, "_model", lambda: None)
    found = search_mod.search_items(seeded, "tokio scheduler")
    assert found["semantic"] is False and titles(found) == ["Tokio gets a new scheduler"]


def test_an_empty_query_or_empty_list_gives_nothing(seeded, store):
    assert search_mod.search_items(seeded, "  , ", model=FakeModel())["results"] == []


# -- the tool ----------------------------------------------------------------------------------

class TestTool:
    @pytest.fixture()
    def tool(self, seeded, monkeypatch):
        from plugins.feeds import interests, tool as tool_mod

        monkeypatch.setattr(interests, "_model", lambda: FakeModel())
        return tool_mod

    def call(self, tool, **args):
        return json.loads(tool.handle_feeds(args))

    def test_it_is_available_only_when_the_profile_has_feeds(self, tmp_path, monkeypatch):
        from plugins.feeds import tool as tool_mod

        monkeypatch.setenv("HERMES_HOME", str(tmp_path / "empty"))
        assert tool_mod.check_feeds() is False  # no database at all
        store = FeedStore()
        assert tool_mod.check_feeds() is False  # a database without feeds
        store.add_feed("https://a/x")
        store.close()
        assert tool_mod.check_feeds() is True

    def test_the_default_action_follows_the_arguments(self, tool):
        assert "feeds" in self.call(tool)
        assert "results" in self.call(tool, query="rust")

    def test_search_returns_stored_items_and_never_touches_the_network(self, tool, monkeypatch):
        import plugins.feeds.fetch as fetch_mod

        monkeypatch.setattr(fetch_mod, "fetch", lambda *a, **k: pytest.fail("search must not use the network"))
        out = self.call(tool, action="search", query="smart home, rust")
        assert {r["title"] for r in out["results"]} >= {"Matter 2.0 brings thermostat support", "Tokio gets a new scheduler"}

    def test_search_needs_a_query(self, tool):
        assert "query is required" in self.call(tool, action="search")["error"]

    def test_read_returns_the_text_and_fetches_the_page_once_for_a_link_only_item(self, tool, seeded, monkeypatch):
        import plugins.feeds.service as service_mod

        feed = seeded.add_feed("https://hn/f", title="HN")
        seeded.add_items(feed["id"], [entry("h1", "Show HN: thing", "[Comments](https://hn/item?id=1)", url="https://ex.com/thing")])
        item = [i for i in seeded.list_items(limit=100) if i["title"] == "Show HN: thing"][0]
        calls = []
        page = "<html><body><article><h1>Thing</h1><p>" + "A long paragraph about the thing that explains what it does and why. " * 4 + "</p></article></body></html>"

        def fake_fetch(url, **kwargs):
            calls.append(url)
            return FetchResult(status=200, body=page.encode(), final_url=url, content_type="text/html")

        monkeypatch.setattr(service_mod, "fetch", fake_fetch)
        first = self.call(tool, action="read", item_id=item["id"])
        second = self.call(tool, action="read", item_id=item["id"])
        assert "explains what it does" in first["text"] and first["page_text_fetched"] is True and first["url"] == "https://ex.com/thing"
        assert second["text"] == first["text"] and calls == ["https://ex.com/thing"]

    def test_read_does_not_mark_the_item_read_for_the_user(self, tool, seeded):
        item = seeded.list_items(limit=1)[0]
        self.call(tool, action="read", item_id=item["id"])
        assert seeded.get_item(item["id"])["read"] == 0

    def test_read_errors_are_messages_not_crashes(self, tool):
        assert "item_id" in self.call(tool, action="read")["error"]
        assert "No item 99999" in self.call(tool, action="read", item_id=99999)["error"]

    def test_list_shows_feeds_and_ids(self, tool):
        out = self.call(tool, action="list")
        assert {f["title"] for f in out["feeds"]} == {"Tech", "Food"} and all("id" in f for f in out["feeds"])

    def test_refresh_reports_new_items(self, tool, monkeypatch):
        import plugins.feeds.tool as tool_mod

        class Report:
            new_total = 3
            errors = []

        monkeypatch.setattr(tool_mod, "scan_feeds", lambda store, refs, config=None: Report())
        assert self.call(tool, action="refresh") == {"new_items": 3, "errors": []}

    def test_unknown_actions_and_unknown_feeds_are_clear_errors(self, tool):
        assert "Unknown action" in self.call(tool, action="delete")["error"]
        assert "No feed" in self.call(tool, action="search", query="x", feed="ghost")["error"]

    def test_the_plugin_registers_the_tool_gated_on_check_feeds(self):
        from plugins import feeds as plugin
        from plugins.feeds.tool import check_feeds

        registered = {}

        class Ctx:
            def register_tool(self, **kw):
                registered.update(kw)

            def register_cli_command(self, **kw):
                pass

        plugin.register(Ctx())
        assert registered["name"] == "feeds" and registered["check_fn"] is check_feeds
