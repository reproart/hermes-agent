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
