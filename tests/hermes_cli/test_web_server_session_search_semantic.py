"""/api/sessions/search: matches by meaning, and across every profile (profile=all)."""

import pytest

from hermes_state import SessionDB


@pytest.fixture
def client(monkeypatch, _isolate_hermes_home):
    try:
        from starlette.testclient import TestClient
    except ImportError:
        pytest.skip("fastapi/starlette not installed")

    import hermes_state
    from hermes_constants import get_hermes_home
    from hermes_cli.web_server import app, _SESSION_HEADER_NAME, _SESSION_TOKEN

    monkeypatch.setattr(hermes_state, "DEFAULT_DB_PATH", get_hermes_home() / "state.db")
    test_client = TestClient(app)
    test_client.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return test_client


def _make(path, session_id, *texts):
    database = SessionDB(db_path=path)
    database.create_session(session_id, "cli")
    for text in texts:
        database.append_message(session_id, "user", text)
    database.close()


@pytest.fixture
def profiles(monkeypatch, tmp_path):
    """Two profiles on disk; the dashboard's own DB is the default one."""
    import hermes_state
    from hermes_cli import profiles as profiles_mod

    home = tmp_path / "home"
    (home / "profiles" / "embs").mkdir(parents=True)
    monkeypatch.setattr(profiles_mod, "_get_default_hermes_home", lambda: home)
    monkeypatch.setattr(profiles_mod, "_get_profiles_root", lambda: home / "profiles")
    monkeypatch.setattr(hermes_state, "DEFAULT_DB_PATH", home / "state.db")
    _make(home / "state.db", "s-default", "Please cook beet soup tonight, any recipe?")
    _make(home / "profiles" / "embs" / "state.db", "s-embs", "A beet soup recipe to cook, and the hosting notes")
    return home


def _ids(response):
    assert response.status_code == 200, response.text
    return [r["session_id"] for r in response.json()["results"]]


def test_words_match_and_other_profiles_are_left_alone_by_default(client, profiles):
    assert _ids(client.get("/api/sessions/search?q=soup")) == ["s-default"]


def test_profile_all_searches_every_profile_and_labels_the_hits(client, profiles):
    body = client.get("/api/sessions/search?q=soup&profile=all").json()
    assert {(r["profile"], r["session_id"]) for r in body["results"]} == {("default", "s-default"), ("embs", "s-embs")}
    assert [r["session_id"] for r in client.get("/api/sessions/search?q=hosting&profile=all").json()["results"]] == ["s-embs"]
    assert client.get("/api/sessions/search?q=soup&profile=all&limit=1").json()["results"].__len__() == 1


def test_a_meaning_match_is_added_when_the_model_is_installed(client, profiles, tmp_path, monkeypatch):
    from plugins.semantic_search import model, sessions
    from tests.plugins.semantic_search.conftest import build_tiny_model
    from tools import session_search_tool as sst

    monkeypatch.setattr(sst, "_RESULT_AUGMENTERS", [])
    sst.register_result_augmenter(sessions.augment)
    monkeypatch.setattr(sessions, "semantic_root", lambda: tmp_path / "semantic")
    sessions.forget_indexes()

    # "borscht" is not in any message: words find nothing without the model
    assert _ids(client.get("/api/sessions/search?q=borscht")) == []

    model_dir = tmp_path / "model"
    build_tiny_model(model_dir)
    monkeypatch.setattr(model, "configured_model_dir", lambda: model_dir)
    model.unload_model()
    try:
        assert _ids(client.get("/api/sessions/search?q=borscht")) == ["s-default"]
        both = client.get("/api/sessions/search?q=borscht&profile=all").json()["results"]
        assert {r["profile"] for r in both} == {"default", "embs"}
    finally:
        model.unload_model()
        sessions.forget_indexes()


def test_an_empty_query_returns_nothing(client, profiles):
    assert client.get("/api/sessions/search?q=%20").json() == {"results": []}
