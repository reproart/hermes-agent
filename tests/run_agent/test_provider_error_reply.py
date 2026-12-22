"""An upstream error sent as reply text must be retried, not shown as the answer."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from types import SimpleNamespace

import pytest

from agent.provider_error_text import is_error_reply, may_become_error_reply

ERROR = "⚠️ API Error: Error from OpenRouter"


@pytest.fixture
def provider():
    """A local OpenAI-compatible endpoint that streams the queued replies."""
    replies, calls = [], []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def _missing(self):
            self.send_response(404)
            self.end_headers()

        do_GET = _missing

        def do_POST(self):
            self.rfile.read(int(self.headers["content-length"]))
            if not self.path.endswith("/chat/completions"):
                return self._missing()
            calls.append(self.path)
            pieces = replies.pop(0) if len(replies) > 1 else replies[0]
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.end_headers()
            for piece, finish in [*((p, None) for p in pieces), ("", "stop")]:
                chunk = {
                    "id": "x", "object": "chat.completion.chunk", "created": 1, "model": "m",
                    "choices": [{"index": 0, "delta": {"content": piece}, "finish_reason": finish}],
                }
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield SimpleNamespace(url=f"http://127.0.0.1:{server.server_port}/v1", replies=replies, calls=calls)
    server.shutdown()


def _run(provider, monkeypatch):
    from run_agent import AIAgent

    monkeypatch.setattr("agent.conversation_loop.jittered_backoff", lambda *a, **k: 0)
    shown = []
    agent = AIAgent(
        model="m", provider="custom", base_url=provider.url, api_key="k" * 16,
        quiet_mode=True, enabled_toolsets=[], skip_memory=True, skip_context_files=True,
    )
    agent.stream_delta_callback = lambda text: shown.append(text or "")
    return agent.run_conversation("hi"), "".join(shown)


def test_error_reply_is_retried_and_never_shown(provider, monkeypatch):
    provider.replies += [["⚠️ API", " Error: Error", " from OpenRouter"], ["All ", "good"]]
    result, shown = _run(provider, monkeypatch)
    assert result["final_response"] == "All good"
    assert shown.strip() == "All good"
    assert len(provider.calls) == 2
    assert not any("OpenRouter" in str(m.get("content")) for m in result["messages"])


def test_persistent_error_reply_fails_the_turn(provider, monkeypatch):
    provider.replies.append([ERROR])
    result, _ = _run(provider, monkeypatch)
    assert result["failed"] is True
    assert "Error from OpenRouter" in result["error"]
    assert len(provider.calls) > 1


@pytest.mark.parametrize("pieces", [["AP", "I"], ["API ", "errors are ", "common"], ["⚠️ ", "Careful"]])
def test_similar_answers_are_shown_whole(provider, monkeypatch, pieces):
    provider.replies.append(pieces)
    result, shown = _run(provider, monkeypatch)
    assert result["final_response"] == shown.strip() == "".join(pieces)
    assert len(provider.calls) == 1


def test_only_a_bare_error_line_counts():
    def reply(content, **extra):
        return SimpleNamespace(content=content, **extra)

    assert is_error_reply(reply(ERROR))
    assert not is_error_reply(reply(ERROR, tool_calls=[object()]))
    assert not is_error_reply(reply(ERROR, reasoning_content="The log says"))
    assert not is_error_reply(reply(ERROR + "\n\nThis line means the upstream is down."))
    assert not is_error_reply(reply("The log has API Error: timeout"))
    assert not may_become_error_reply("Hello")
