"""The rule about sources (agent/source_rule.py): once in a turn, beside the first text that came from one."""

from __future__ import annotations

import json
import zipfile
from types import SimpleNamespace

import pytest

from agent import source_rule
from agent.tool_dispatch_helpers import make_tool_result_message
from tests.agent.test_second_pass import agent, model  # noqa: F401 — fixtures: a real agent and a model server

TEXT = "Мост построен в 1934 году. " * 20


def batch(*calls):
    messages = [{"role": "user", "content": "?"}, {"role": "assistant", "content": "", "tool_calls": [
        {"id": str(n), "function": {"name": name, "arguments": json.dumps(args)}} for n, (name, args, _text) in enumerate(calls)
    ]}]
    return messages + [make_tool_result_message(name, text, str(n)) for n, (name, _args, text) in enumerate(calls)]


def marked(messages, turn="t1", who=None):
    source_rule.add(who or SimpleNamespace(_current_turn_id=turn), messages, len(messages) - 2)
    return [source_rule.RULE in m["content"] for m in messages[2:]]


@pytest.mark.parametrize("name, args, wanted", [
    ("web_search", {"query": "x"}, True),
    ("web_extract", {"urls": ["x"]}, True),
    ("feeds", {"action": "read"}, True),
    ("read_file", {"path": "~/Договор.PDF"}, True),
    ("read_file", {"path": "main.py"}, False),
    ("semantic_search", {"query": "x", "path": "documents"}, True),
    ("semantic_search", {"query": "x"}, False),
    ("terminal", {"command": "ls"}, False),
    ("read_file", None, False),
])
def test_it_comes_with_sources_only(name, args, wanted):
    assert marked(batch((name, args, TEXT))) == [wanted]


def test_not_with_an_error_and_once_for_several():
    assert marked(batch(("web_extract", {}, '{"error": "404"}'))) == [False]
    assert marked(batch(("web_search", {}, TEXT), ("web_extract", {}, TEXT), ("terminal", {}, TEXT))) == [False, True, False]


def test_it_stands_outside_the_block_that_a_page_can_write_into():
    (message,) = [m for m in _added(batch(("web_extract", {}, TEXT))) if m["role"] == "tool"]
    assert message["content"].endswith("</untrusted_tool_result>" + source_rule.RULE)


def _added(messages):
    marked(messages)
    return messages


def test_feeds_are_other_peoples_text():
    assert make_tool_result_message("feeds", TEXT, "1")["content"].startswith("<untrusted_tool_result")


def test_once_in_a_turn_and_again_in_the_next(model, agent, tmp_path):  # noqa: F811
    """Through a real agent: read, read again, answer; then a question that needs no source; then one more reading."""
    document = tmp_path / "a.docx"
    text = "".join(f"<w:p><w:r><w:t>Строка {n}. Мост построен в 1934 году.</w:t></w:r></w:p>" for n in range(40))
    with zipfile.ZipFile(document, "w") as file:
        file.writestr("word/document.xml", f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{text}</w:body></w:document>')
    agent.second_pass_requested = False

    def script(request):
        last = request["messages"][-1]
        if last["role"] == "user":
            return "Пожалуйста" if "Спасибо" in last["content"] else ("read_file", {"path": str(document)})
        read = sum(m["role"] == "tool" for m in request["messages"])
        return ("read_file", {"path": str(document), "offset": 20}) if read == 1 else "В 1934 году."

    model.script = script
    history: list = []
    for question, rules in (("Когда построен мост?", 1), ("Спасибо", 1), ("А точно?", 2)):
        history = agent.run_conversation(question, conversation_history=history)["messages"]
        assert sum(source_rule.RULE in str(m["content"]) for m in history) == rules
    # What was sent once is sent again unchanged.
    for before, after in zip(model.requests, model.requests[1:]):
        assert after["messages"][: len(before["messages"])] == before["messages"]
