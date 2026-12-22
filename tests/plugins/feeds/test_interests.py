"""Ranking and filtering by the user's interests (a fake embedding model: topics are axes)."""

from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pytest

from plugins.feeds import digest as digest_mod
from plugins.feeds import interests as interests_mod
from plugins.feeds.parser import Entry
from plugins.feeds.store import FeedStore

AXES = {"rust": 0, "tokio": 0, "async": 0, "borscht": 1, "soup": 1, "beet": 1, "stocks": 2, "market": 2}


class FakeModel:
    """Each topic word is one axis; a text is the normalised count of the topic words it contains."""

    dim = 3

    def encode(self, text: str) -> np.ndarray:
        vector = np.zeros(3, dtype=np.float32)
        for word in text.lower().replace(".", " ").split():
            if word in AXES:
                vector[AXES[word]] += 1
        norm = float(np.linalg.norm(vector))
        return vector / norm if norm else vector


MODEL = FakeModel()


@pytest.fixture()
def store(tmp_path):
    s = FeedStore(tmp_path / "feeds.db")
    yield s
    s.close()


def entry(guid: str, title: str, summary: str = "", published: float = 1000.0) -> Entry:
    return Entry(guid=guid, title=title, url=f"https://ex.com/{guid}", published=published, summary=summary)


def test_interests_are_cleaned_to_one_topic_per_line():
    assert interests_mod.clean_interests("  Rust   async \n\n\n borscht soup  ") == "Rust async\nborscht soup"
    assert len(interests_mod.clean_interests("x\n" * 5000)) <= interests_mod.MAX_INTERESTS_CHARS


def test_interests_are_kept_with_the_list_and_can_be_cleared(store):
    assert interests_mod.get_interests(store) == ""
    interests_mod.set_interests(store, "rust\nsoup")
    assert interests_mod.get_interests(store) == "rust\nsoup"
    interests_mod.set_interests(store, "")
    assert interests_mod.get_interests(store) == ""


def test_an_item_scores_by_its_closest_topic_not_an_average(store):
    items = [
        {"title": "Tokio async runtime", "summary": "", "published": 1},
        {"title": "Beet soup", "summary": "", "published": 2},
        {"title": "Stocks market news", "summary": "", "published": 3},
    ]
    scores = interests_mod.score_items(items, "rust\nborscht", model=MODEL)
    assert scores == pytest.approx([1.0, 1.0, 0.0])  # both topics count fully; the unrelated one is 0


def test_ranking_orders_by_relevance_then_newest(store):
    items = [
        {"title": "Stocks market", "summary": "", "published": 9},
        {"title": "Rust news", "summary": "", "published": 1},
        {"title": "Rust again", "summary": "", "published": 5},
    ]
    ranked = interests_mod.rank_items(items, "rust", model=MODEL)
    assert [i["title"] for i in ranked] == ["Rust again", "Rust news", "Stocks market"]
    assert ranked[0]["relevance"] == 1.0


def test_without_interests_or_a_model_ranking_is_unavailable(store, monkeypatch):
    items = [{"title": "Rust", "summary": "", "published": 1}]
    assert interests_mod.rank_items(items, "", model=MODEL) is None
    monkeypatch.setattr(interests_mod, "_model", lambda: None)
    assert interests_mod.rank_items(items, "rust") is None


def seed(store):
    feed = store.add_feed("https://ex.com/f", title="Mixed")
    store.add_items(
        feed["id"],
        [
            entry("1", "Tokio async released", published=10),
            entry("2", "Stocks market falls", published=30),
            entry("3", "Beet soup recipe", published=20),
            entry("4", "Market stocks rally", published=40),
        ],
    )
    return feed


def test_digest_keeps_the_relevant_items_and_skips_the_rest(store):
    seed(store)
    interests_mod.set_interests(store, "rust\nborscht")
    chosen, kept, skipped = digest_mod.select_items(store, threshold=0.25, model=MODEL)
    assert [i["title"] for i in chosen] == ["Beet soup recipe", "Tokio async released"]  # equal scores: newest first
    assert kept == 2 and len(skipped) == 2


def test_the_digest_says_how_many_were_left_out(store):
    seed(store)
    interests_mod.set_interests(store, "rust")
    chosen, kept, skipped = digest_mod.select_items(store, threshold=0.25, model=MODEL)
    text, shown = digest_mod.format_digest(chosen, total_pending=kept, skipped=len(skipped))
    assert "Tokio async released" in text and "3 other new items were not close" in text and len(shown) == 1


def test_without_interests_the_digest_is_just_the_newest(store):
    seed(store)
    chosen, kept, skipped = digest_mod.select_items(store, limit=2, model=MODEL)
    assert [i["title"] for i in chosen] == ["Market stocks rally", "Stocks market falls"] and kept == 4 and skipped == []


def test_all_flag_ignores_the_interests(store):
    seed(store)
    interests_mod.set_interests(store, "rust")
    chosen, _kept, skipped = digest_mod.select_items(store, by_interests=False, model=MODEL)
    assert len(chosen) == 4 and skipped == []


def test_limit_applies_after_ranking(store):
    seed(store)
    interests_mod.set_interests(store, "rust\nborscht\nmarket")
    chosen, kept, skipped = digest_mod.select_items(store, limit=1, threshold=0.25, model=MODEL)
    assert len(chosen) == 1 and kept == 4 and skipped == []  # the rest wait for the next digest


class TestCli:
    @pytest.fixture()
    def run(self, tmp_path, monkeypatch, capsys):
        monkeypatch.setenv("HERMES_HOME", str(tmp_path))
        monkeypatch.setattr(interests_mod, "_model", lambda: MODEL)
        monkeypatch.setattr(interests_mod, "model_installed", lambda: True)
        from plugins.feeds import cli

        def go(**kw):
            code = cli.feeds_command(SimpleNamespace(**kw))
            out = capsys.readouterr()
            return code, out.out, out.err

        return go

    def test_set_show_and_clear(self, run):
        assert "Saved 2 topics" in run(feeds_command="interests", topics=["rust async", "soup"], clear=False)[1]
        assert run(feeds_command="interests", topics=[], clear=False)[1].startswith("rust async\nsoup")
        assert "cleared" in run(feeds_command="interests", topics=[], clear=True)[1]
        assert "No interests" in run(feeds_command="interests", topics=[], clear=False)[1]

    def test_a_digest_with_nothing_relevant_is_silent_and_does_not_pile_up(self, run):
        store = FeedStore()
        seed(store)
        interests_mod.set_interests(store, "borscht")
        store.mark_delivered([i["id"] for i in store.pending_items() if "soup" in i["title"].lower()])  # the only relevant one is already out
        store.close()
        common = dict(feeds_command="digest", scan=False, limit=10, max_chars=5000, group="", peek=False, all=False)
        assert run(**common)[1] == ""
        store = FeedStore()
        assert store.pending_count() == 0  # the irrelevant ones were filed as delivered
        store.close()

    def test_items_for_me_shows_scores_best_first(self, run):
        store = FeedStore()
        seed(store)
        interests_mod.set_interests(store, "borscht")
        store.close()
        code, out, _ = run(feeds_command="items", unread=False, feed=None, group="", days=None, limit=3, json=False, for_me=True)
        first = out.splitlines()[0]
        assert code == 0 and "1.00" in first and "Beet soup recipe" in first


def test_links_do_not_pollute_the_text_that_is_scored():
    text = interests_mod.item_text({"title": "Show HN", "summary": "[Comments](https://news.ycombinator.com/item?id=9)"})
    assert text == "Show HN. Comments" and "http" not in text
