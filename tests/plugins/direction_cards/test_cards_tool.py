"""The ``cards`` tool against a real board and a real session database."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from hermes_cli import kanban_db
from plugins.direction_cards.tool import check_cards, handle_cards

BOARD = "acme"


@pytest.fixture()
def board(tmp_path, monkeypatch):
    root = tmp_path / ".hermes"
    home = root / "profiles" / BOARD
    home.mkdir(parents=True)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setenv("HERMES_HOME", str(home))
    for name in ("HERMES_KANBAN_TASK", "HERMES_KANBAN_BOARD", "HERMES_KANBAN_DB", "HERMES_KANBAN_HOME"):
        monkeypatch.delenv(name, raising=False)
    kanban_db.create_board(BOARD)
    return BOARD


def add(title="Write the plan", **kw):
    with kanban_db.connect_closing(board=BOARD) as conn:
        return kanban_db.create_task(conn, title=title, **kw)


def task(card_id):
    with kanban_db.connect_closing(board=BOARD) as conn:
        return kanban_db.get_task(conn, card_id)


def link(card_id, session_id):
    with kanban_db.connect_closing(board=BOARD) as conn:
        kanban_db.set_task_chat_session(conn, card_id, session_id)


def call(session_id="", **args):
    return json.loads(handle_cards(args, session_id=session_id))


def test_offered_only_when_the_board_has_cards_and_never_to_a_worker(board, monkeypatch):
    assert check_cards() is False
    card = add()
    assert check_cards() is True
    monkeypatch.setenv("HERMES_KANBAN_TASK", card)
    assert check_cards() is False


def test_the_plugin_registers_the_tool_behind_its_check(board):
    from hermes_cli.plugins import discover_plugins
    from tools.registry import invalidate_check_fn_cache, registry

    discover_plugins()
    invalidate_check_fn_cache()
    add()
    names = [d["function"]["name"] for d in registry.get_definitions({"cards"}, quiet=True)]
    assert names == ["cards"]


def test_the_chats_card_is_the_default(board):
    mine, other = add(body="details"), add("Other")
    link(mine, "s1")
    shown = call("s1", action="show")
    assert (shown["id"], shown["body"], shown["this_chat"]) == (mine, "details", True)
    assert call("s1", action="show", card_id=other)["this_chat"] is False
    assert call("s1", action="list")["this_chat_card"] == mine


def test_the_link_survives_context_compression(board):
    from hermes_state import SessionDB

    db = SessionDB()
    db.create_session("root", source="desktop")
    db.create_session("tip", source="desktop", parent_session_id="root")
    db.close()
    card = add()
    link(card, "root")
    assert call("tip", action="show")["id"] == card


def test_without_a_linked_card_an_id_is_required(board):
    add()
    assert "card_id" in call("s1", action="done")["error"]


def test_comment_and_done_leave_the_result_on_the_card(board):
    card = add()
    link(card, "s1")
    call("s1", action="comment", text="Draft: plan.md")
    assert call("s1", action="done", text="Plan approved")["updated"]["status"] == "done"
    shown = call("s1", action="show")
    assert shown["comments"] == [{"author": "agent", "text": "Draft: plan.md"}]
    assert shown["result"] == "Plan approved"
    assert call("s1", action="list")["cards"] == []
    assert [c["id"] for c in call("s1", action="list", include_done=True)["cards"]] == [card]
    assert call("s1", action="reopen")["updated"]["status"] != "done"


def test_a_new_card_is_the_users_unless_the_agent_is_asked_for(board):
    mine = call(action="create", title="Call the bank")["created"]
    assert mine["owner"] == "me" and task(mine["id"]).assignee is None
    theirs = call(action="create", title="Research", owner="agent")["created"]
    assert theirs["owner"] == "agent" and task(theirs["id"]).assignee == BOARD


def test_update_changes_only_what_is_passed(board):
    card = add(body="old")
    call(action="update", card_id=card, title="New")
    assert (task(card).title, task(card).body) == ("New", "old")
    assert call(action="update", card_id=card, owner="agent")["updated"] == {
        "id": card, "title": "New", "status": "ready", "owner": "agent",
    }
    assert "Nothing to change" in call(action="update", card_id=card)["error"]


def test_a_card_a_background_agent_holds_can_only_be_commented(board):
    card = add(assignee=BOARD)
    with kanban_db.connect_closing(board=BOARD) as conn:
        assert kanban_db.claim_task(conn, card) is not None
    for args in ({"action": "done"}, {"action": "update", "owner": "me"}):
        assert "background agent" in call(card_id=card, **args)["error"]
    assert task(card).status == "running"
    assert "commented" in call(action="comment", card_id=card, text="note")


def test_other_boards_are_out_of_reach(board):
    kanban_db.create_board("other")
    with kanban_db.connect_closing(board="other") as conn:
        foreign = kanban_db.create_task(conn, title="Secret")
    assert "not found" in call(action="show", card_id=foreign)["error"]


def test_a_deadline_is_set_shown_and_removed(board):
    card = call(action="create", title="Tax", due="2027-01-05")["created"]
    assert card["due"] == "2027-01-05"
    listed = call(action="list")
    assert listed["cards"][0]["due"] == "2027-01-05" and len(listed["today"]) == 10
    assert "YYYY-MM-DD" in call(action="update", card_id=card["id"], due="Friday")["error"]
    assert "due" not in call(action="update", card_id=card["id"], due="")["updated"]


@pytest.fixture()
def main_profile(board, tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / ".hermes"))
    return "default"


def test_the_main_profile_sees_every_direction_but_changes_only_its_own(main_profile):
    from plugins.kanban.dashboard import plugin_api as api

    assert check_cards() is False
    card = add("Taxes")
    api.update_task(card, api.UpdateTaskBody(due_date="2026-01-02"), board=BOARD)
    assert check_cards() is True
    own = call(action="create", title="Call the bank")["created"]["id"]

    listed = call(action="list")["cards"]
    assert [(c["id"], c["direction"]) for c in listed] == [(card, BOARD), (own, "default")]  # the one with a date first
    assert call(action="show", card_id=card)["direction"] == BOARD
    assert BOARD in call(action="done", card_id=card)["error"]
    assert task(card).status != "done"
    assert call(action="done", card_id=own)["updated"]["status"] == "done"
    assert call(action="list", include_done=True)["cards"][-1]["closed"]


def test_a_direction_does_not_see_the_others(board):
    kanban_db.create_board("home")
    with kanban_db.connect_closing(board="home") as conn:
        other = kanban_db.create_task(conn, title="Private")
    add()
    assert [c["title"] for c in call(action="list")["cards"]] == ["Write the plan"]
    assert "error" in call(action="show", card_id=other)


def test_repeating_cards(board):
    card = call(action="create", title="Rent", due="2027-01-01", repeat="monthly")["created"]
    assert card["repeat"] == "monthly"
    assert "repeat" not in call(action="done", card_id=card["id"])["updated"]
    (following,) = call(action="list")["cards"]
    assert (following["due"], following["repeat"]) == ("2027-02-01", "monthly")
    stopped = call(action="update", card_id=following["id"], repeat="never")["updated"]
    assert stopped["due"] == "2027-02-01" and "repeat" not in stopped
