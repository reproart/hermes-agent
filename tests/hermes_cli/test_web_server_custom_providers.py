"""/api/custom-providers: add, edit and remove named OpenAI-compatible providers."""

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


def _env_text():
    from hermes_cli.config import get_env_path

    path = get_env_path()
    return path.read_text(encoding="utf-8") if path.exists() else ""


def _config_text():
    from hermes_cli.config import get_config_path

    return get_config_path().read_text(encoding="utf-8")


def test_add_list_update_delete_round_trip(client):
    assert client.get("/api/custom-providers").json() == {"providers": []}

    created = client.put(
        "/api/custom-providers",
        json={"name": "Work OpenAI", "base_url": "https://api.openai.com/v1", "api_key": "sk-secret-1", "models": ["gpt-x"], "create": True},
    )
    assert created.status_code == 200, created.text
    body = created.json()
    assert body["slug"] == "custom:work-openai"
    row = body["providers"][0]
    assert row["has_key"] and row["key_source"] == "env" and row["models"] == ["gpt-x"]
    assert "sk-secret-1" not in created.text

    # the secret lives in .env, config.yaml only names the variable
    assert "CUSTOM_PROVIDER_WORK_OPENAI_API_KEY=sk-secret-1" in _env_text()
    assert "sk-secret-1" not in _config_text()
    assert "CUSTOM_PROVIDER_WORK_OPENAI_API_KEY" in _config_text()

    # a second provider on the SAME url is fine
    second = client.put(
        "/api/custom-providers",
        json={"name": "Personal OpenAI", "base_url": "https://api.openai.com/v1", "api_key": "sk-secret-2", "create": True},
    )
    assert second.status_code == 200
    assert [p["name"] for p in client.get("/api/custom-providers").json()["providers"]] == ["Work OpenAI", "Personal OpenAI"]

    # editing without a key keeps the stored one
    edited = client.put("/api/custom-providers", json={"name": "Work OpenAI", "base_url": "https://example.test/v1"})
    assert edited.status_code == 200
    work = next(p for p in edited.json()["providers"] if p["name"] == "Work OpenAI")
    assert work["base_url"] == "https://example.test/v1" and work["has_key"]
    assert "CUSTOM_PROVIDER_WORK_OPENAI_API_KEY=sk-secret-1" in _env_text()

    # delete drops the entry and its generated variable, leaves the other
    deleted = client.delete("/api/custom-providers/Work%20OpenAI")
    assert deleted.status_code == 200
    assert [p["name"] for p in deleted.json()["providers"]] == ["Personal OpenAI"]
    assert "CUSTOM_PROVIDER_WORK_OPENAI_API_KEY" not in _env_text()
    assert "CUSTOM_PROVIDER_PERSONAL_OPENAI_API_KEY=sk-secret-2" in _env_text()


def test_add_refuses_a_duplicate_name_and_bad_input(client):
    ok = {"name": "One", "base_url": "http://localhost:1/v1", "create": True}
    assert client.put("/api/custom-providers", json=ok).status_code == 200
    assert client.put("/api/custom-providers", json=ok).status_code == 400
    assert client.put("/api/custom-providers", json={"name": "Two", "base_url": "nope", "create": True}).status_code == 400
    assert client.put("/api/custom-providers", json={"name": "", "base_url": "http://h/v1", "create": True}).status_code == 400


def test_delete_unknown_is_404(client):
    assert client.delete("/api/custom-providers/missing").status_code == 404
