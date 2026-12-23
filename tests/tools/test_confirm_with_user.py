"""Questions about one action, and who counts as unattended."""

import contextvars
import threading

import pytest

from tools import approval


@pytest.fixture(autouse=True)
def chat(monkeypatch):
    for name in ("HERMES_CRON_SESSION", "HERMES_INTERACTIVE"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("HERMES_GATEWAY_SESSION", "1")
    token = approval.set_current_session_key("s")
    yield
    approval.unregister_gateway_notify("s")
    approval.reset_current_session_key(token)


@pytest.mark.parametrize(("choice", "answer"), [("once", "accept"), ("deny", "decline")])
def test_the_chat_is_asked_and_decides(choice, answer, monkeypatch):
    monkeypatch.setattr(approval, "_YOLO_MODE_FROZEN", True)
    asked = []

    def notify(data):
        asked.append(data)
        approval.resolve_gateway_approval("s", choice)

    approval.register_gateway_notify("s", notify)
    assert approval.confirm_with_user("Doctor 15:00", "Add?") == answer
    assert (asked[0]["command"], asked[0]["description"], asked[0]["kind"], asked[0]["allow_permanent"]) == ("Doctor 15:00", "Add?", "confirm", False)


def test_nobody_to_ask_is_no_yes():
    assert approval.confirm_with_user("x", "Add?") == "decline"


def test_a_scheduled_job_does_not_make_the_chats_of_the_process_unattended(monkeypatch):
    """The gateway and the app run scheduled jobs next to the chats."""
    from cron import scheduler

    seen = []

    class Agent:
        def __init__(self, **_kwargs):
            seen.append(approval.is_unattended())
            thread = threading.Thread(target=approval.carry_unattended(lambda: seen.append(approval.is_unattended())))
            thread.start()
            thread.join()
            raise RuntimeError("enough")

    monkeypatch.setenv("OPENROUTER_API_KEY", "k")
    monkeypatch.setattr("run_agent.AIAgent", Agent)
    contextvars.copy_context().run(scheduler.run_job, {"id": "j", "name": "n", "prompt": "p"})
    scheduler.run_job({"id": "j", "name": "n", "prompt": "p"})
    assert seen == [True] * 4
    assert not approval.is_unattended()
