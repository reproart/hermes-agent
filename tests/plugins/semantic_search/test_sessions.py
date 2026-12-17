"""Meaning-based hits in session_search (plugins/semantic_search/sessions.py)."""

import json
import threading
import time

import pytest

from plugins.semantic_search import sessions
from tools import session_search_tool as sst


@pytest.fixture
def db(tmp_path, monkeypatch, installed_tiny_model):
    from hermes_state import SessionDB

    monkeypatch.setattr("hermes_constants.get_hermes_home", lambda: tmp_path / "home")
    monkeypatch.setattr(sessions, "semantic_root", lambda: tmp_path / "semantic")
    sessions.forget_indexes()
    database = SessionDB(db_path=tmp_path / "state.db")
    yield database
    database.close()
    sessions.forget_indexes()


@pytest.fixture
def augmented(monkeypatch):
    """session_search with this plugin's augmenter registered (and nothing leaking out)."""
    monkeypatch.setattr(sst, "_RESULT_AUGMENTERS", [])
    sst.register_result_augmenter(sessions.augment)
    sst.register_result_augmenter(sessions.augment)  # idempotent
    assert sst._RESULT_AUGMENTERS == [sessions.augment]


def _chat(db, session_id, *texts, source="cli"):
    db.create_session(session_id, source)
    for number, text in enumerate(texts):
        db.append_message(session_id, "user" if number % 2 == 0 else "assistant", text)


def _search(db, query, **kw):
    return json.loads(sst.session_search(query=query, db=db, current_session_id="current", **kw))


def test_finds_a_conversation_by_meaning_when_the_words_differ(db, augmented):
    _chat(db, "s-food", "Please cook beet soup tonight, any recipe?", "Sure: simmer the beets with cabbage.")
    _chat(db, "s-car", "Change oil and filter in the engine", "Use 5W-30 oil.")

    # "borscht" never appears in the text: FTS5 alone finds nothing, the meaning does
    assert json.loads(sst.session_search(query="borscht", db=db, current_session_id="x"))["count"] == 1
    out = _search(db, "borscht")
    assert [r["session_id"] for r in out["results"]] == ["s-food"]


def test_without_the_augmenter_session_search_is_unchanged(db, monkeypatch):
    monkeypatch.setattr(sst, "_RESULT_AUGMENTERS", [])
    _chat(db, "s-food", "Please cook beet soup tonight, any recipe?")
    assert _search(db, "borscht")["count"] == 0


def test_an_unrelated_query_does_not_return_the_nearest_noise(db, augmented):
    _chat(db, "s-food", "Please cook beet soup tonight, any recipe?")
    assert _search(db, "galaxy telescope")["count"] == 0


def test_exact_word_matches_are_kept_and_fused(db, augmented):
    _chat(db, "s-a", "soup soup soup recipe")
    _chat(db, "s-b", "I need a recipe for pancake")
    out = _search(db, "soup recipe")
    assert out["results"][0]["session_id"] == "s-a"
    assert {r["session_id"] for r in out["results"]} <= {"s-a", "s-b"}


def test_hidden_sources_and_the_current_session_stay_excluded(db, augmented):
    _chat(db, "s-sub", "Please cook beet soup tonight, any recipe?", source="subagent")
    _chat(db, "current", "Please cook beet soup tonight, any recipe?")
    assert _search(db, "borscht")["count"] == 0


def test_a_temporal_sort_keeps_plain_fts_order(db, augmented):
    _chat(db, "s-food", "Please cook beet soup tonight, any recipe?")
    assert _search(db, "borscht", sort="newest")["count"] == 0  # no FTS hit, no augmenting


def test_only_new_messages_are_embedded_and_the_index_survives_a_restart(db, augmented, tmp_path):
    _chat(db, "s-food", "Please cook beet soup tonight, any recipe?")
    assert _search(db, "borscht")["count"] == 1
    index = sessions.get_index(db.db_path)
    first = index.vectors.shape[0]
    assert first >= 1

    assert _search(db, "borscht")["count"] == 1
    assert sessions.get_index(db.db_path).vectors.shape[0] == first  # nothing re-embedded

    _chat(db, "s-more", "Another borscht-like beet soup recipe to cook")
    _search(db, "borscht")
    assert index.vectors.shape[0] > first

    sessions.forget_indexes()  # a new process: loaded from disk, not rebuilt
    reloaded = sessions.get_index(db.db_path)
    assert reloaded.vectors.shape == index.vectors.shape and reloaded.last_id == index.last_id


def test_a_big_backlog_is_built_in_the_background_while_search_keeps_working(db, augmented, monkeypatch):
    monkeypatch.setattr(sessions, "INLINE_LIMIT", 2)
    monkeypatch.setattr(sessions, "BATCH", 3)
    for n in range(8):
        _chat(db, f"s{n}", f"Please cook beet soup tonight number {n}, recipe")

    assert _search(db, "soup")["count"] >= 1  # FTS answers at once; the build runs behind it
    index = sessions.get_index(db.db_path)
    deadline = time.time() + 10
    while index.worker and index.worker.is_alive() and time.time() < deadline:
        time.sleep(0.02)
    assert index.vectors.shape[0] == 8
    assert _search(db, "borscht")["count"] >= 1


def test_deleted_messages_do_not_come_back(db, augmented):
    _chat(db, "s-food", "Please cook beet soup tonight, any recipe?")
    assert _search(db, "borscht")["count"] == 1
    db.delete_session("s-food")
    assert _search(db, "borscht")["count"] == 0


def test_it_does_nothing_until_the_model_is_installed(db, monkeypatch):
    from plugins.semantic_search import model

    monkeypatch.setattr(model, "configured_model_dir", lambda: db.db_path.parent / "nowhere")
    model.unload_model()
    assert sessions.augment(db=db, query="x", role_filter=None, exclude_sources=None, limit=5, results=[]) is None


def test_the_setting_turns_it_off(db, augmented, monkeypatch):
    _chat(db, "s-food", "Please cook beet soup tonight, any recipe?")
    monkeypatch.setattr(sessions, "enabled", lambda: False)
    assert _search(db, "borscht")["count"] == 0
