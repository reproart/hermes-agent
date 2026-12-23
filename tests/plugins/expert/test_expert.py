"""The expert (plugins/expert), asked over HTTP: one server on this machine is the expert, another the main model."""

from __future__ import annotations

import http.server
import json
import threading
import time

import pytest
import yaml

from plugins.expert import calls, tool


@pytest.fixture
def servers():
    started = []

    def start(reply):
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_POST(self):
                request = json.loads(self.rfile.read(int(self.headers["content-length"])))
                if "messages" not in request:
                    self.send_response(404)
                    self.end_headers()
                    return
                self.server.asked.append(request)
                answer = reply(request) if callable(reply) else reply
                self.send_response(answer if isinstance(answer, int) else 200)
                self.send_header("content-type", "application/json")
                self.end_headers()
                if isinstance(answer, int):
                    self.wfile.write(b'{"error": {"message": "insufficient credits"}}')
                    return
                self.wfile.write(json.dumps({
                    "id": "x", "object": "chat.completion", "created": 1, "model": request["model"],
                    "choices": [{"index": 0, "message": {"role": "assistant", "content": answer}, "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
                }).encode())

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.asked = []
        threading.Thread(target=server.serve_forever, daemon=True).start()
        started.append(server)
        return server

    yield start
    for server in started:
        server.shutdown()


@pytest.fixture
def setup(tmp_path, monkeypatch, servers):
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(home))
    monkeypatch.setattr(calls, "_this_answer", {})
    # Clients are kept by provider name, and here that name stands for a new server in each test.
    monkeypatch.setattr("agent.auxiliary_client._client_cache", {})

    def make(reply, **expert):
        wise, main = servers(reply), servers("I am the main model")
        config = {
            "model": {"default": "small", "provider": "custom", "base_url": f"http://127.0.0.1:{main.server_port}/v1", "api_key": "k"},
            "custom_providers": [{"name": "wise", "base_url": f"http://127.0.0.1:{wise.server_port}/v1", "api_key": "k", "models": {"big": {}}}],
            "expert": {"provider": "custom:wise", "model": "big", **expert},
        }
        (home / "config.yaml").write_text(yaml.safe_dump(config), encoding="utf-8")
        return wise, main

    return make


def ask(question="Is it so?", session_id="s", **args):
    return json.loads(tool.handle_expert({"question": question, **args}, session_id=session_id))


def test_there_is_no_expert_until_one_is_chosen(setup):
    setup("yes", provider="", model="")
    assert not tool.check_expert()
    setup("yes", model="")
    assert not tool.check_expert()
    setup("yes")
    assert tool.check_expert()


def test_the_expert_sees_only_what_it_is_given(setup):
    wise, main = setup("Yes, because.")
    key = "sk-proj-" + "a1B2" * 12
    assert ask(context=f"draft; key {key}") == {"expert": "custom:wise · big", "answer": "Yes, because."}
    (request,) = wise.asked
    system, user = request["messages"]
    assert request["model"] == "big" and not request.get("tools") and system["content"] == tool.SYSTEM
    assert "Is it so?" in user["content"] and "draft" in user["content"] and key not in user["content"]
    assert not main.asked


@pytest.mark.parametrize("trouble", [402, 401, ""])
def test_nobody_answers_in_the_experts_place(setup, trouble):
    """call_llm goes on to the main model when credits run out; its word must not pass for the expert's."""
    _wise, main = setup(trouble)
    assert "error" in ask() and not main.asked
    assert calls.today() == 0


def test_limits_for_an_answer_and_for_a_day(setup):
    wise, _main = setup("ok", calls_per_day=5)
    assert ["answer" in ask() for _ in range(4)] == [True, True, True, False]
    tool.new_answer(session_id="s")  # the next message of the user
    assert ["answer" in ask() for _ in range(3)] == [True, True, False]
    assert "24 hours" in ask(session_id="other")["error"] and len(wise.asked) == calls.today() == 5
    setup("ok", calls_per_day=0)
    assert "answer" in ask(session_id="other")


def test_yesterday_does_not_count(setup):
    setup("ok", calls_per_day=1)
    calls._file().write_text(json.dumps([time.time() - 90_000]), encoding="utf-8")
    assert "answer" in ask()


@pytest.mark.parametrize("reply, sent", [("accept", 1), ("decline", 0), ("unattended", 0)])
def test_the_user_may_see_each_question_first(setup, monkeypatch, reply, sent):
    from tools import approval

    shown = []
    monkeypatch.setattr(approval, "confirm_with_user", lambda details, question: shown.append((details, question)) or reply)
    wise, _main = setup("ok", ask_first=True)
    assert ("answer" in ask(context="data")) == bool(sent) and len(wise.asked) == sent
    assert "Is it so?" in shown[0][0] and "data" in shown[0][0] and "big" in shown[0][1]


def test_stop_does_not_wait_for_the_expert(setup):
    from tools.interrupt import set_interrupt

    setup(lambda _request: time.sleep(5) or "late")
    here = threading.get_ident()
    threading.Timer(0.5, lambda: set_interrupt(True, here)).start()
    began = time.monotonic()
    try:
        assert "Stopped" in ask()["error"]
    finally:
        set_interrupt(False, here)
    assert time.monotonic() - began < 4


def test_the_tool_and_its_counter_are_registered(setup):
    """Through the real plugin loader: offered with an expert, and each message starts a new count."""
    from hermes_cli.plugins import discover_plugins, invoke_hook
    from model_tools import get_tool_definitions, handle_function_call

    setup("ok")
    discover_plugins()
    names = {t["function"]["name"] for t in get_tool_definitions(quiet_mode=True)}
    assert "ask_expert" in names
    for _message in range(2):
        invoke_hook("pre_llm_call", session_id="s")
        got = [json.loads(handle_function_call("ask_expert", {"question": "?"}, session_id="s")) for _ in range(calls.PER_ANSWER + 1)]
        assert ["answer" in one for one in got] == [True] * calls.PER_ANSWER + [False]


def test_the_app_chooses_the_expert(setup):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from plugins.expert.dashboard.plugin_api import router

    setup("ok", provider="", model="")
    app = FastAPI()
    app.include_router(router, prefix="/e")
    client = TestClient(app)
    chosen = {"provider": "custom:wise", "model": "big", "calls_per_day": 7, "ask_first": True}
    assert client.put("/e", json=chosen).json() == {**chosen, "asked": 0} == client.get("/e").json()
    assert tool.check_expert()
    assert client.put("/e", json={**chosen, "model": ""}).json()["provider"] == "" and not tool.check_expert()
    assert client.put("/e", json={**chosen, "calls_per_day": -1}).status_code == 422
