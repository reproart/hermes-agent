"""The trial question of the first setup (hermes_cli/model_check.py), over HTTP to servers on this machine."""

from __future__ import annotations

import http.server
import json
import threading

import pytest

from hermes_constants import get_hermes_home


@pytest.fixture
def server(monkeypatch):
    monkeypatch.setattr("agent.auxiliary_client._client_cache", {})

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["content-length"])))
            self.server.asked.append(request)
            self.send_response(self.server.status)
            self.send_header("content-type", "application/json")
            self.end_headers()
            answer = {"error": {"message": "bad key sk-proj-" + "a1B2" * 12}} if self.server.status != 200 else {
                "id": "x", "object": "chat.completion", "created": 1, "model": "small", "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "Привет!"}, "finish_reason": "stop"}],
            }
            self.wfile.write(json.dumps(answer).encode())

    made = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    made.asked, made.status = [], 200
    threading.Thread(target=made.serve_forever, daemon=True).start()
    yield made
    made.shutdown()


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from hermes_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, app

    made = TestClient(app)
    made.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return made


def choose(server, **more):
    base = {"base_url": f"http://127.0.0.1:{server.server_port}/v1", "api_key": "test-key-123456"}
    named = more.pop("named", False)
    config = {"model": {"default": "small", "provider": "custom:own" if named else "custom", **({} if named else base)},
              **({"custom_providers": [{"name": "own", **base}]} if named else {})}
    (get_hermes_home() / "config.yaml").write_text(json.dumps(config), encoding="utf-8")


@pytest.mark.parametrize("named", [False, True])
def test_the_chosen_model_greets(server, client, named):
    choose(server, named=named)
    reply = client.post("/api/model/check", json={"language": "Русский"})
    assert reply.status_code == 200, reply.text
    assert reply.json()["answer"] == "Привет!" and reply.json()["model"] == "small"
    (asked,) = server.asked
    assert asked["model"] == "small" and "Русский" in asked["messages"][0]["content"]


def test_the_reason_is_shown_without_the_key(server, client):
    choose(server)
    server.status = 401
    reply = client.post("/api/model/check", json={})
    assert reply.status_code == 502 and "bad key" in reply.json()["detail"] and "a1B2a1B2a1B2" not in reply.json()["detail"]


def test_without_a_model_there_is_nothing_to_ask(client):
    (get_hermes_home() / "config.yaml").write_text("{}", encoding="utf-8")
    assert client.post("/api/model/check", json={}).status_code == 400
