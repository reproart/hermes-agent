"""The mail tool with a stand-in for the Mail app; .github/workflows/apple-mail-macos.yml runs it on the real one."""

import json
import subprocess

import pytest

from plugins.apple_mail import script, tool


def letter(id, account="Work", **extra):
    return {
        "id": id, "subject": f"S{id}", "from": "a@example.com", "received": "2026-12-22T10:00:00.000Z",
        "unread": True, "account": account, "message_id": f"m/{id}+x@example.com", **extra,
    }


@pytest.fixture
def mail(monkeypatch):
    """Records what the script is asked and answers with ``mail.answer``."""
    class Mail:
        asked = []
        answer = {"total": 0, "messages": []}

        def __call__(self, action, **request):
            self.asked.append((action, request))
            return self.answer(request) if callable(self.answer) else self.answer

    stand_in = Mail()
    stand_in.asked = []
    monkeypatch.setattr(tool, "ask_mail", stand_in)
    return stand_in


def call(**args):
    return json.loads(tool.handle_mail(args))


def test_there_is_no_way_to_send(mail):
    assert set(tool.MAIL_SCHEMA["parameters"]["properties"]["action"]["enum"]) == set(tool.ACTIONS) == {"list", "read", "draft"}
    assert ".send(" not in script.SCRIPT
    assert "error" in call(action="send", body="x")
    assert mail.asked == []


def test_list_gives_a_link_that_opens_the_letter(mail):
    mail.answer = {"total": 1, "messages": [letter(1)]}
    message = call(action="list")["messages"][0]
    assert message["link"] == "message://%3Cm%2F1%2Bx@example.com%3E"
    assert "message_id" not in message


def test_list_keeps_limits(mail):
    call(action="list", limit=5000, days=9999)
    assert mail.asked[0][1]["limit"] == tool.MAX_LIMIT


def test_new_only_returns_each_letter_once(mail):
    inbox = [letter(1), letter(2), letter(3)]

    def answer(request):
        fresh = [m for m in inbox if m["id"] not in request["skip"]]
        return {"total": len(fresh), "messages": fresh[: request["limit"]]}

    mail.answer = answer
    ids = lambda **args: [m["id"] for m in call(action="list", **args)["messages"]]  # noqa: E731
    assert ids(new_only=True, limit=2) == [1, 2]
    assert ids(new_only=True) == [3]  # the one that did not fit is not lost
    inbox.append(letter(4))
    assert ids(new_only=True) == [4]
    assert ids() == [1, 2, 3, 4]  # an ordinary list is not affected


def test_read_clips_a_long_letter_and_says_so(mail):
    mail.answer = letter(1, body="x" * (tool.MAX_BODY_CHARS + 10), to=[], cc=[], attachments=[])
    out = call(action="read", message_id=1)
    assert len(out["body"]) == tool.MAX_BODY_CHARS and "note" in out


def test_draft_needs_text_and_a_subject_or_a_letter_to_answer(mail):
    assert "error" in call(action="draft", subject="S")
    assert "error" in call(action="draft", body="B")
    assert mail.asked == []
    mail.answer = lambda request: {"subject": "Re: S", "to": [], "cc": [], "in_thread": False}
    out = call(action="draft", body="B", reply_to=7)
    assert mail.asked[0][1]["reply_to"] == 7
    assert "new letter" in out["note"] and "in_thread" not in out["draft"]


def test_chosen_mailboxes_reach_every_action(mail, monkeypatch):
    monkeypatch.setattr("hermes_cli.config.load_config", lambda: {"apple_mail": {"accounts": ["Work"]}})
    mail.answer = lambda request: {**letter(1, body="", to=[], cc=[], attachments=[]), "total": 0, "messages": []}
    for args in ({"action": "list"}, {"action": "read", "message_id": 1}, {"action": "draft", "body": "B", "reply_to": 1}):
        call(**args)
    assert [request["accounts"] for _, request in mail.asked] == [["Work"]] * 3


@pytest.mark.parametrize("stderr, hint", [
    ("execution error: Not authorized to send Apple events to Mail. (-1743)", "Automation"),
    ("execution error: Error: Error: NO_MESSAGE (-2700)", "action=list"),
])
def test_failures_tell_what_to_do(monkeypatch, stderr, hint):
    monkeypatch.setattr(script.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 1, "", stderr))
    with pytest.raises(script.MailError, match=hint):
        script.ask_mail("list")


def test_the_request_is_an_argument_not_part_of_the_script(monkeypatch):
    seen = []
    monkeypatch.setattr(script.subprocess, "run", lambda command, **k: seen.append(command) or subprocess.CompletedProcess(command, 0, "{}", ""))
    script.ask_mail("list", query="'); evil('")
    assert script.SCRIPT in seen[0] and "evil" not in script.SCRIPT and json.loads(seen[0][-1])["query"] == "'); evil('"


def test_off_until_the_user_turns_it_on():
    from hermes_cli.tools_config import _DEFAULT_OFF_TOOLSETS

    assert tool.TOOLSET in _DEFAULT_OFF_TOOLSETS
    assert not tool.mail_is_on({})
    assert not tool.mail_is_on({"platform_toolsets": {"cli": ["hermes-cli"]}, "known_plugin_toolsets": {"cli": ["apple_mail"]}})
    assert tool.mail_is_on({"platform_toolsets": {"cli": ["hermes-cli", "apple_mail"]}})


def test_letters_are_untrusted_data():
    from agent.tool_dispatch_helpers import _is_untrusted_tool

    assert _is_untrusted_tool("mail")


@pytest.mark.parametrize("on", [True, False])
def test_scheduled_runs_that_read_mail_get_nothing_dangerous(monkeypatch, on):
    from cron import blueprint_catalog
    from toolsets import resolve_toolset

    monkeypatch.setattr(blueprint_catalog, "_private_toolsets_on", lambda: {"apple_mail"} if on else set())
    readers = [b for b in blueprint_catalog.CATALOG if "apple_mail" in b.own_toolsets]
    assert readers
    for blueprint in readers:
        spec = blueprint_catalog.fill_blueprint(blueprint, {})
        if not on:
            assert "enabled_toolsets" not in spec
            continue
        assert "apple_mail" in spec["enabled_toolsets"]
        tools = {name for toolset in spec["enabled_toolsets"] for name in resolve_toolset(toolset)}
        assert not tools & {"terminal", "execute_code", "write_file", "patch", "read_file", "web_extract", "browser_navigate", "send_message", "delegate_task", "memory"}
