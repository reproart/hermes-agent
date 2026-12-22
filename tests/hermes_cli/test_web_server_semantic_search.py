"""/api/semantic-search: model status + background install + search over a notes folder."""

import threading
import time

import pytest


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


@pytest.fixture
def model_dir(tmp_path, monkeypatch):
    from plugins.semantic_search import model as sem_model

    directory = tmp_path / "model"
    monkeypatch.setattr(sem_model, "configured_model_dir", lambda: directory)
    sem_model.unload_model()
    yield directory
    sem_model.unload_model()


def test_status_reports_a_missing_model(client, model_dir):
    body = client.get("/api/semantic-search/status").json()
    assert body["installed"] is False and body["installing"] is False
    assert body["model_dir"] == str(model_dir) and body["download_mb"] > 0


def test_search_requires_an_installed_model(client, model_dir, tmp_path):
    resp = client.post("/api/semantic-search/search", json={"path": str(tmp_path), "query": "soup"})
    assert resp.status_code == 409


def test_install_runs_in_the_background_and_reports_progress_then_done(client, model_dir, monkeypatch):
    from plugins.semantic_search import model as sem_model

    release = threading.Event()

    def fake_install(directory, progress=None, **_kw):
        progress("model.safetensors", 5, 10)
        release.wait(5)
        directory.mkdir(parents=True, exist_ok=True)
        (directory / sem_model.TOKENIZER_FILE).write_text("{}")
        (directory / sem_model.WEIGHTS_FILE).write_bytes(b"")

    monkeypatch.setattr(sem_model, "install", fake_install)

    started = client.post("/api/semantic-search/install").json()
    assert started["installing"] is True

    deadline = time.time() + 5
    while time.time() < deadline:
        status = client.get("/api/semantic-search/status").json()
        if status["progress"] and status["progress"]["done"] == 5:
            break
        time.sleep(0.02)
    assert status["progress"] == {"file": "model.safetensors", "done": 5, "total": 10}

    # a second click while running does not start a second download
    assert client.post("/api/semantic-search/install").json()["installing"] is True

    release.set()
    while time.time() < deadline:
        status = client.get("/api/semantic-search/status").json()
        if not status["installing"]:
            break
        time.sleep(0.02)
    assert status["installed"] is True and status["error"] is None


def test_install_failure_is_reported_not_raised(client, model_dir, monkeypatch):
    from plugins.semantic_search import model as sem_model

    def failing(directory, progress=None, **_kw):
        raise ValueError("checksum mismatch")

    monkeypatch.setattr(sem_model, "install", failing)
    client.post("/api/semantic-search/install")

    deadline = time.time() + 5
    while time.time() < deadline:
        status = client.get("/api/semantic-search/status").json()
        if not status["installing"]:
            break
        time.sleep(0.02)
    assert status["installed"] is False and "checksum mismatch" in status["error"]


def test_search_finds_notes_by_meaning(client, model_dir, tmp_path):
    from tests.plugins.semantic_search.conftest import build_tiny_model

    build_tiny_model(model_dir)
    notes = tmp_path / "notes"
    notes.mkdir()
    (notes / "food.md").write_text("# Food\n## Borscht\nCook beet soup recipe.\n", encoding="utf-8")
    (notes / "car.md").write_text("# Car\n## Oil\nChange oil and filter in the engine.\n", encoding="utf-8")

    body = client.post("/api/semantic-search/search", json={"path": str(notes), "query": "soup recipe"}).json()
    assert body["results"][0]["file"] == "food.md"
    assert body["results"][0]["path"] == str(notes / "food.md")

    assert client.post("/api/semantic-search/search", json={"path": str(notes), "query": "  "}).status_code == 400
    assert client.post("/api/semantic-search/search", json={"path": str(notes / "nope"), "query": "x"}).status_code == 404


def test_library_endpoint_adds_and_removes_folders_idempotently(client):
    from hermes_cli.config import load_config

    add = client.post("/api/semantic-search/library", json={"path": "/Users/me/Notes", "action": "add"})
    assert add.status_code == 200 and add.json()["folders"] == ["/Users/me/Notes"]

    # adding again (or with a trailing slash) keeps one entry
    client.post("/api/semantic-search/library", json={"path": "/Users/me/Notes/", "action": "add"})
    client.post("/api/semantic-search/library", json={"path": "/Users/me/Other", "action": "add"})
    assert load_config()["semantic_search"]["folders"] == ["/Users/me/Notes", "/Users/me/Other"]

    gone = client.post("/api/semantic-search/library", json={"path": "/Users/me/Notes", "action": "remove"})
    assert gone.json()["folders"] == ["/Users/me/Other"]
    assert client.post("/api/semantic-search/library", json={"path": "/nowhere", "action": "remove"}).json()["folders"] == ["/Users/me/Other"]

    # the rest of the section survives
    assert "model_dir" in load_config()["semantic_search"]


def test_library_endpoint_validates_input(client):
    assert client.post("/api/semantic-search/library", json={"path": "  ", "action": "add"}).status_code == 400
    assert client.post("/api/semantic-search/library", json={"path": "/x", "action": "drop"}).status_code == 400


def test_related_notes_work_without_the_model(client, model_dir, tmp_path):
    (tmp_path / "a.md").write_text("[[b]] [[later]]", encoding="utf-8")
    (tmp_path / "b.md").write_text("text", encoding="utf-8")
    url = "/api/semantic-search/related"

    body = client.post(url, json={"path": str(tmp_path), "note": str(tmp_path / "a.md")}).json()
    assert [item["file"] for item in body["links_to"]] == ["b.md"]
    assert body["missing"] == ["later"] and body["similar"] is None
    assert client.post(url, json={"path": str(tmp_path), "note": str(tmp_path / "c.md")}).status_code == 404
