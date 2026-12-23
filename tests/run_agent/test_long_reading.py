"""A document several times larger than the window, read in one turn by a real agent against a local model server."""

from __future__ import annotations

import http.server
import json
import re
import threading

import pytest

WINDOW, LINES, PART = 64_000, 3_600, 300


@pytest.fixture
def model():
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            request, server = json.loads(self.rfile.read(int(self.headers["content-length"]))), self.server
            if "messages" not in request:
                self.send_response(404)
                self.end_headers()
                return
            text = json.dumps(request["messages"], ensure_ascii=False)
            tokens = int(len(text) / 2.6)  # Russian, as real models count it
            call = None
            if not request.get("tools"):
                server.summaries += 1
                answer = "Notes so far: " + ", ".join(sorted(set(re.findall(r"note-\d+", text))))
            else:
                server.sizes.append(tokens)
                if tokens > WINDOW:
                    self.send_response(400)
                    self.end_headers()
                    self.wfile.write(b'{"error": {"message": "maximum context length exceeded"}}')
                    return
                offset = server.parts * PART + 1
                if offset <= LINES:
                    server.parts += 1
                    answer, call = f"note-{server.parts:02}", {"path": server.document, "offset": offset, "limit": PART}
                else:
                    answer = "I have " + " ".join(sorted(set(re.findall(r"note-\d+", text))))
            message = {"role": "assistant", "content": answer}
            if call:
                message["tool_calls"] = [{"id": f"c{offset}", "type": "function", "function": {"name": "read_file", "arguments": json.dumps(call)}}]
            usage = {"prompt_tokens": tokens, "completion_tokens": 9, "total_tokens": tokens + 9}
            reason, common = "tool_calls" if call else "stop", {"id": "x", "created": 1, "model": "stub"}
            self.send_response(200)
            if request.get("stream"):
                self.send_header("content-type", "text/event-stream")
                if call:
                    message["tool_calls"][0]["index"] = 0
                chunks = (
                    {"choices": [{"index": 0, "delta": message, "finish_reason": None}]},
                    {"choices": [{"index": 0, "delta": {}, "finish_reason": reason}], "usage": usage},
                )
                body = "".join(f"data: {json.dumps({**common, 'object': 'chat.completion.chunk', **c})}\n\n" for c in chunks) + "data: [DONE]\n\n"
            else:
                self.send_header("content-type", "application/json")
                body = json.dumps({**common, "object": "chat.completion", "usage": usage,
                                   "choices": [{"index": 0, "message": message, "finish_reason": reason}]})
            self.end_headers()
            self.wfile.write(body.encode())

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.parts, server.summaries, server.sizes = 0, 0, []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


@pytest.mark.parametrize("earlier", [0, 6])
def test_it_fits_and_the_models_own_words_survive(model, tmp_path, monkeypatch, earlier):
    from hermes_constants import get_hermes_home
    from hermes_state import SessionDB
    from run_agent import AIAgent

    monkeypatch.chdir(tmp_path)
    document = tmp_path / "book.txt"
    document.write_text("".join(f"Строка {n}: здесь говорится о разных важных вещах, и текста довольно много.\n" for n in range(LINES)), encoding="utf-8")
    model.document = str(document)
    url = f"http://127.0.0.1:{model.server_port}/v1"
    config = {"model": {"default": "stub", "provider": "custom", "base_url": url, "api_key": "test-key", "context_length": WINDOW}}
    (get_hermes_home() / "config.yaml").write_text(json.dumps(config), encoding="utf-8")
    agent = AIAgent(
        base_url=url, api_key="test-key", provider="custom", model="stub", enabled_toolsets=["file"], quiet_mode=True,
        skip_context_files=True, skip_memory=True, session_db=SessionDB(),
    )
    # With earlier talk the question stands in the middle, and everything after it belongs to it.
    history = [{"role": role, "content": f"{role} {n}"} for n in range(earlier) for role in ("user", "assistant")]
    result = agent.run_conversation("Read the whole book.", conversation_history=history)

    assert result["completed"] and model.parts == LINES // PART
    assert sum(model.sizes) > 2 * WINDOW and max(model.sizes) <= WINDOW
    assert result["final_response"].split()[2:] == [f"note-{n:02}" for n in range(1, model.parts + 1)]
    assert 0 < model.summaries < model.parts / 2
    assert any("Read the whole book." in str(m.get("content")) for m in result["messages"])
