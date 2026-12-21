"""/api/local-api: the desktop's Local API card (enable, port, key, status, apply)."""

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
    monkeypatch.setattr("gateway.status.get_running_pid", lambda *a, **k: None)
    test_client = TestClient(app)
    test_client.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return test_client


def _env():
    from hermes_cli.config import load_env

    return load_env()


def test_off_by_default_and_not_listening(client):
    state = client.get("/api/local-api").json()
    assert state["enabled"] is False and state["token"] == "" and state["listening"] is False
    assert state["port"] == state["default_port"] == 8642 and state["loopback_only"] is True
    assert state["discovery_file"].endswith("api.json")


def test_turning_it_on_makes_a_key_and_keeps_it_stable(client):
    first = client.put("/api/local-api", json={"enabled": True}).json()
    assert first["enabled"] is True and len(first["token"]) >= 24
    assert _env()["API_SERVER_ENABLED"] == "true" and _env()["API_SERVER_HOST"] == "127.0.0.1"

    again = client.put("/api/local-api", json={"enabled": True}).json()
    assert again["token"] == first["token"]  # enabling twice does not rotate the key


def test_rotate_token_replaces_the_key_and_off_keeps_it(client):
    key = client.put("/api/local-api", json={"enabled": True}).json()["token"]
    rotated = client.put("/api/local-api", json={"rotate_token": True}).json()["token"]
    assert rotated and rotated != key

    off = client.put("/api/local-api", json={"enabled": False}).json()
    assert off["enabled"] is False and off["token"] == rotated


def test_port_is_validated_and_saved(client):
    assert client.put("/api/local-api", json={"port": 80}).status_code == 400
    assert client.put("/api/local-api", json={"port": 70000}).status_code == 400
    assert client.put("/api/local-api", json={"port": 47831}).json()["port"] == 47831
    assert client.get("/api/local-api").json()["url"] == "http://127.0.0.1:47831"


def test_a_non_loopback_host_is_reported_not_overwritten(client):
    from hermes_cli.config import save_env_value

    save_env_value("API_SERVER_HOST", "0.0.0.0")
    client.put("/api/local-api", json={"enabled": True})
    state = client.get("/api/local-api").json()
    assert state["host"] == "0.0.0.0" and state["loopback_only"] is False


def test_apply_starts_the_gateway_when_it_is_not_running_and_restarts_it_otherwise(client, monkeypatch):
    import hermes_cli.web_server as ws

    calls = []

    class Proc:
        pid = 4242

    monkeypatch.setattr(ws, "_spawn_hermes_action", lambda cmd, name: calls.append(("start", name)) or Proc())
    monkeypatch.setattr(ws, "_spawn_gateway_restart", lambda profile=None: (calls.append(("restart", None)) or Proc(), False))

    assert client.post("/api/local-api/apply").json()["name"] == "gateway-start"
    monkeypatch.setattr("gateway.status.get_running_pid", lambda *a, **k: 123)
    assert client.post("/api/local-api/apply").json()["name"] == "gateway-restart"
    assert [c[0] for c in calls] == ["start", "restart"]


def test_developer_endpoint_setting_is_off_by_default_and_saved_in_config(client):
    from hermes_cli.config import load_config

    assert client.get("/api/local-api").json()["debug_endpoint"] is False
    on = client.put("/api/local-api", json={"debug_endpoint": True}).json()
    assert on["debug_endpoint"] is True and load_config()["local_api"]["debug_endpoint"] is True
    assert client.put("/api/local-api", json={"debug_endpoint": False}).json()["debug_endpoint"] is False
