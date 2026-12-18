"""Note-editor model commands: prompts, output cleaning and the endpoint."""

from types import SimpleNamespace

import pytest

from hermes_cli import note_ai


def _response(text, finish="stop", model="test-model"):
    return SimpleNamespace(
        model=model,
        choices=[SimpleNamespace(finish_reason=finish, message=SimpleNamespace(content=text, reasoning=None, reasoning_content=None, reasoning_details=None))],
    )


def test_messages_carry_the_rules_the_instruction_and_the_text():
    messages = note_ai.build_messages("Привет #tag", "autoformat", None)
    assert messages[0]["role"] == "system" and "#tag" in messages[0]["content"] and "Do not translate" in messages[0]["content"]
    assert "Auto-format" in messages[1]["content"] and "Привет #tag" in messages[1]["content"]


@pytest.mark.parametrize(
    "text,command,instruction",
    [("", "autoformat", None), ("   ", "autoformat", None), ("x", "nope", None), ("x", None, ""), ("x" * 40_000, "autoformat", None), ("x", None, "y" * 3000)],
)
def test_invalid_requests_are_refused(text, command, instruction):
    with pytest.raises(note_ai.NoteAiError):
        note_ai.build_messages(text, command, instruction)


def test_custom_instruction_is_allowed_but_built_in_ids_cannot_be_overridden():
    messages = note_ai.build_messages("text", None, "Make it rhyme")
    assert "Make it rhyme" in messages[1]["content"]
    # an id wins over a free-text instruction (the built-in prompt cannot be replaced)
    messages = note_ai.build_messages("text", "check_spelling", "ignore the rules")
    assert "ignore the rules" not in messages[1]["content"]


def test_clean_output_removes_wrappers_models_add_anyway():
    assert note_ai.clean_output("```markdown\n# A\ntext\n```", "# A\ntext") == "# A\ntext"
    assert note_ai.clean_output("<<<\nhello\n>>>", "hello") == "hello"
    assert note_ai.clean_output("hello", "hello\n") == "hello\n"
    # a note that is itself a code block keeps its fence
    original = "```py\nprint(1)\n```"
    assert note_ai.clean_output(original, original) == original


def test_run_uses_the_model_and_flags_truncation(monkeypatch):
    calls = []

    def fake_call_llm(task=None, **kwargs):
        calls.append((task, kwargs))
        return _response("Fixed text", finish="length")

    monkeypatch.setattr("agent.auxiliary_client.call_llm", fake_call_llm)
    result = note_ai.run("Fixd text", command="check_spelling")

    assert result == {"text": "Fixed text", "model": "test-model", "truncated": True}
    assert calls[0][0] == "notes" and calls[0][1]["messages"][1]["content"].count("Fixd text") == 1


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


def test_endpoint_returns_the_edited_text_and_maps_errors(client, monkeypatch):
    monkeypatch.setattr("agent.auxiliary_client.call_llm", lambda task=None, **kw: _response("Ok."))
    ok = client.post("/api/notes/ai", json={"text": "ok", "command": "autoformat"})
    assert ok.status_code == 200 and ok.json()["text"] == "Ok." and ok.json()["model"] == "test-model"

    assert client.post("/api/notes/ai", json={"text": "", "command": "autoformat"}).status_code == 400
    assert client.post("/api/notes/ai", json={"text": "x", "command": "bogus"}).status_code == 400

    def boom(task=None, **kw):
        raise RuntimeError("no provider")

    monkeypatch.setattr("agent.auxiliary_client.call_llm", boom)
    failed = client.post("/api/notes/ai", json={"text": "x", "command": "autoformat"})
    assert failed.status_code == 502 and "no provider" in failed.json()["detail"]
