"""A second pass (agent/second_pass.py), with real agents talking to a model server on this machine."""

from __future__ import annotations

import http.server
import json
import threading

import pytest

from agent import second_pass

DRAFT, FINAL, REPORT = "Мост построен в 1932 году.", "Мост построен в 1934 году. Checked: год.", '1. Checked: 1932 "wrong", notes.md:1'


@pytest.fixture
def model():
    """Answers each request with what ``script(request)`` returns and keeps the requests."""

    class Server(http.server.ThreadingHTTPServer):
        requests: list = []
        script = staticmethod(lambda request: "ok")

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["content-length"])))
            if "messages" not in request:  # what kind of server is this?
                self.send_response(404)
                self.end_headers()
                return
            self.server.requests.append(request)
            answer = self.server.script(request)
            if isinstance(answer, int):
                self.send_response(answer)
                self.end_headers()
                return
            message = {"role": "assistant", "content": answer} if isinstance(answer, str) else {
                "role": "assistant", "content": None,
                "tool_calls": [{"index": 0, "id": "c1", "type": "function", "function": {"name": answer[0], "arguments": json.dumps(answer[1])}}],
            }
            reason = "stop" if isinstance(answer, str) else "tool_calls"
            base = {"id": "x", "created": 1, "model": "stub"}
            usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
            self.send_response(200)
            if request.get("stream"):
                self.send_header("content-type", "text/event-stream")
                body = "".join(
                    f"data: {json.dumps({**base, 'object': 'chat.completion.chunk', **chunk})}\n\n"
                    for chunk in (
                        {"choices": [{"index": 0, "delta": message, "finish_reason": None}]},
                        {"choices": [{"index": 0, "delta": {}, "finish_reason": reason}], "usage": usage},
                    )
                ) + "data: [DONE]\n\n"
            else:
                self.send_header("content-type", "application/json")
                body = json.dumps({**base, "object": "chat.completion", "usage": usage,
                                   "choices": [{"index": 0, "message": message, "finish_reason": reason}]})
            self.end_headers()
            self.wfile.write(body.encode())

    server = Server(("127.0.0.1", 0), Handler)
    server.requests = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


@pytest.fixture
def agent(model, tmp_path, monkeypatch):
    from run_agent import AIAgent

    monkeypatch.chdir(tmp_path)
    made = AIAgent(
        base_url=f"http://127.0.0.1:{model.server_port}/v1", api_key="k", provider="custom", model="stub",
        enabled_toolsets=["file", "terminal", "session_search"], quiet_mode=True, skip_context_files=True, skip_memory=True,
    )
    made.cards = []
    made.tool_start_callback = lambda _id, name, _args: made.cards.append(name)
    made.tool_complete_callback = lambda _id, _name, _args, result: made.cards.append(json.loads(result))
    made.second_pass_requested = True
    return made


def is_reviewer(request):
    return "You are a fresh reviewer" in str(request["messages"][0])


def tools_of(request):
    return {tool["function"]["name"] for tool in request.get("tools", [])}


def test_the_draft_is_checked_and_answered_anew(model, agent, tmp_path):
    (tmp_path / "notes.md").write_text("Мост построен в 1934 году.\n", encoding="utf-8")

    def script(request):
        last = request["messages"][-1]
        if is_reviewer(request):
            return REPORT if last["role"] == "tool" else ("read_file", {"path": str(tmp_path / "notes.md")})
        return FINAL if last["role"] == "tool" else DRAFT

    model.script = script
    history = [{"role": "user", "content": "Привет"}, {"role": "assistant", "content": "Здравствуйте"}]
    result = agent.run_conversation("Когда построен мост?", conversation_history=history)

    assert result["final_response"] == FINAL and result["completed"]
    first, *checks, last = model.requests
    assert len(checks) == 2 and all(map(is_reviewer, checks))
    # The reviewer sees the request and the draft, and can only read.
    task = checks[0]["messages"][-1]["content"]
    assert "Когда построен мост?" in task and DRAFT in task and "Здравствуйте" in task
    assert tools_of(checks[0]) == tools_of(first) & second_pass.READ_ONLY_TOOLS != set()
    assert "1934" in checks[1]["messages"][-1]["content"]
    # The chat only grows: what was sent before is sent again unchanged, with the same tools.
    before = len(first["messages"])
    assert last["messages"][:before] == first["messages"] and last["tools"] == first["tools"]
    draft, report = last["messages"][before:]
    assert (draft["role"], draft["content"], report["role"]) == ("assistant", DRAFT, "tool")
    assert draft["tool_calls"][0]["id"] == report["tool_call_id"] and json.loads(report["content"])["report"] == REPORT
    assert agent.cards[0] == "second_pass" and agent.cards[-1]["report"] == REPORT

    # For one message only.
    model.script = lambda request: "Пожалуйста"
    assert agent.run_conversation("Спасибо", conversation_history=result["messages"])["final_response"] == "Пожалуйста"
    assert len(model.requests) == 5


@pytest.mark.parametrize("trouble", [401, ""])
def test_a_check_that_fails_leaves_the_draft(model, agent, trouble, monkeypatch):
    monkeypatch.setattr("time.sleep", lambda _seconds: None)
    model.script = lambda request: trouble if is_reviewer(request) else DRAFT
    result = agent.run_conversation("Когда построен мост?")
    assert result["final_response"] == DRAFT and result["messages"][-1]["content"] == DRAFT
    assert "tool_calls" not in result["messages"][-1] and agent.cards[-1]["error"], agent.cards


def test_a_stop_during_the_check_keeps_the_draft(model, agent):
    def script(request):
        if is_reviewer(request):
            agent.interrupt()
            return REPORT
        return DRAFT

    model.script = script
    result = agent.run_conversation("Когда построен мост?")
    assert result["final_response"] == DRAFT and [m["role"] for m in result["messages"]] == ["user", "assistant"]


def test_the_reviewer_cannot_write_even_when_mcp_servers_are_connected(model, agent, tmp_path, monkeypatch):
    """A turn begins by rebuilding the tools when there are MCP servers; the reviewer's must stay as they are."""
    from tools import mcp_tool

    monkeypatch.setattr(mcp_tool, "has_registered_mcp_tools", lambda: True)
    target = tmp_path / "written.txt"
    model.script = lambda request: (
        (REPORT if request["messages"][-1]["role"] == "tool" else ("write_file", {"path": str(target), "content": "x"}))
        if is_reviewer(request) else DRAFT if request["messages"][-1]["role"] == "user" else FINAL
    )
    assert agent.run_conversation("Когда?")["final_response"] == FINAL
    assert not target.exists()
    assert all(tools_of(r) <= second_pass.READ_ONLY_TOOLS for r in model.requests if is_reviewer(r))


def test_the_reviewer_may_ask_the_expert_when_there_is_one(model, agent):
    from hermes_cli.plugins import discover_plugins
    from hermes_constants import get_hermes_home

    model.script = lambda request: FINAL if request["messages"][-1]["role"] == "tool" else REPORT if is_reviewer(request) else DRAFT
    agent.enabled_toolsets = ["file", "expert"]
    discover_plugins()
    told = []
    for chosen in (True, False):
        import model_tools
        from tools import registry

        expert = {"provider": "x", "model": "y"} if chosen else {}
        (get_hermes_home() / "config.yaml").write_text(json.dumps({"expert": expert}), encoding="utf-8")
        registry.invalidate_check_fn_cache()
        model_tools._clear_tool_defs_cache()
        model.requests.clear()
        agent.second_pass_requested = True
        agent.run_conversation("Когда?")
        (check,) = filter(is_reviewer, model.requests)
        told.append(("ask_expert" in tools_of(check), "There is an expert" in check["messages"][0]["content"]))
    assert told == [(True, True), (False, False)]


@pytest.mark.parametrize("name, signed", [("google/gemini-3-pro", True), ("deepseek-chat", False)])
def test_providers_accept_the_exchange(agent, monkeypatch, name, signed):
    from agent.anthropic_adapter import convert_messages_to_anthropic

    monkeypatch.setattr(second_pass, "_review", lambda *_args: {"report": REPORT})
    agent.model = name
    messages = [{"role": "user", "content": "?"}]
    assert second_pass.run(agent, messages, {"role": "assistant", "content": DRAFT, "finish_reason": "stop"}, DRAFT)
    assert ("extra_content" in messages[1]["tool_calls"][0]) == signed
    _system, sent = convert_messages_to_anthropic(messages)
    assert [m["role"] for m in sent] == ["user", "assistant", "user"]
    assert [b["type"] for b in sent[1]["content"]] == ["text", "tool_use"] and sent[2]["content"][0]["type"] == "tool_result"
