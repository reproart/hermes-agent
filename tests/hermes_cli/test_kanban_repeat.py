"""Repeating cards: the dates, and what closing and reopening a card does to its series."""

from datetime import date, timedelta
from pathlib import Path

import pytest

from hermes_cli import kanban_db as kb
from hermes_cli.kanban_repeat import RULES, next_due
from plugins.kanban.dashboard import plugin_api as api

BOARD = "acme"
TODAY = date.today()


def day(offset):
    return (TODAY + timedelta(days=offset)).isoformat()


@pytest.fixture()
def conn(tmp_path, monkeypatch):
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / ".hermes"))
    for name in ("HERMES_KANBAN_TASK", "HERMES_KANBAN_BOARD", "HERMES_KANBAN_DB", "HERMES_KANBAN_HOME"):
        monkeypatch.delenv(name, raising=False)
    kb.create_board(BOARD)
    with kb.connect_closing(board=BOARD) as c:
        yield c


def open_cards(conn):
    return [t for t in kb.list_tasks(conn) if t.status != "done"]


def set_status(card, status):
    return api.update_task(card, api.UpdateTaskBody(status=status), board=BOARD)["task"]


@pytest.mark.parametrize("rule, due, today, expected", [
    ("daily", "2026-12-22", "2026-12-22", "2026-12-23"),
    ("daily", "2026-12-01", "2026-12-22", "2026-12-23"),  # missed days do not pile up
    ("daily", "2026-12-25", "2026-12-22", "2026-12-26"),  # done early
    ("weekdays", "2026-12-25", "2026-12-25", "2026-12-28"),
    ("weekly", "2026-12-21", "2026-12-23", "2026-12-28"),  # stays on its weekday when done late
    ("biweekly", "2026-12-21", "2026-12-21", "2027-01-04"),
    ("monthly", "2026-12-01", "2026-12-22", "2027-01-01"),
    ("quarterly", "2026-11-30", "2026-12-01", "2027-02-28"),
    ("yearly", "2028-02-29", "2028-03-01", "2029-02-28"),
])
def test_next_due(rule, due, today, expected):
    assert next_due(rule, due, date.fromisoformat(today)) == expected


@pytest.mark.parametrize("rule", RULES)
def test_every_rule_moves_forward(rule):
    assert next_due(rule, day(-400), TODAY) > day(0)


def test_the_31st_comes_back_after_a_short_month():
    february = next_due("monthly", "2027-01-31", date(2027, 1, 31), 31)
    assert (february, next_due("monthly", february, date(2027, 2, 28), 31)) == ("2027-02-28", "2027-03-31")


def test_closing_creates_the_next_card_once(conn):
    first = kb.create_task(conn, title="Rent", body="IBAN", priority=3, due_date=day(0), repeat="weekly")
    kb.add_comment(conn, first, "me", "paid")
    kb.complete_task(conn, first, result="done")
    (following,) = open_cards(conn)
    assert (following.title, following.body, following.priority, following.due_date, following.repeat) == (
        "Rent", "IBAN", 3, day(7), "weekly")
    assert following.result is None and following.completed_at is None and not kb.list_comments(conn, following.id)
    assert kb.get_task(conn, first).repeat is None  # one card of a series carries the rule
    assert kb.complete_task(conn, first) is False
    assert len(open_cards(conn)) == 1


def test_an_ordinary_card_is_just_closed(conn):
    kb.complete_task(conn, kb.create_task(conn, title="Once", due_date=day(0)))
    assert open_cards(conn) == []


def test_unchecking_takes_the_next_card_back(conn):
    first = kb.create_task(conn, title="Rent", due_date=day(0), repeat="monthly")
    for _ in range(2):  # and doing it again continues the series as before
        set_status(first, "done")
        assert [t.repeat for t in open_cards(conn)] == ["monthly"]
        assert set_status(first, "todo")["repeat"] == "monthly"
        assert [t.id for t in open_cards(conn)] == [first]


def test_unchecking_keeps_a_next_card_that_was_used(conn):
    first = kb.create_task(conn, title="Rent", due_date=day(0), repeat="monthly")
    set_status(first, "done")
    following = open_cards(conn)[0].id
    kb.add_comment(conn, following, "me", "new account number")
    assert set_status(first, "todo")["repeat"] is None
    assert {t.id for t in open_cards(conn)} == {first, following}


def test_an_agents_card_waits_for_its_day(conn):
    first = kb.create_task(conn, title="Report", assignee="default", due_date=day(0), repeat="daily")
    assert kb.has_spawnable_ready(conn)
    assert kb.claim_task(conn, first) is not None
    kb.complete_task(conn, first)
    (following,) = open_cards(conn)
    assert (following.assignee, following.status) == ("default", "ready")
    assert not kb.has_spawnable_ready(conn)
    started = []
    kb.dispatch_once(conn, spawn_fn=lambda task, *a, **k: started.append(task.id), board=BOARD)
    assert started == [] and kb.claim_task(conn, following.id) is None
    kb.set_task_due(conn, following.id, day(0))
    kb.dispatch_once(conn, spawn_fn=lambda task, *a, **k: started.append(task.id), board=BOARD)
    assert started == [following.id]


def test_waiting_for_its_day_is_not_a_problem_to_report():
    from hermes_cli.kanban_diagnostics import _rule_stranded_in_ready

    task = {"id": "t", "status": "ready", "assignee": "x", "repeat": "daily", "due_date": day(1), "created_at": 1}
    created = [{"kind": "created", "created_at": 1}]
    assert _rule_stranded_in_ready(task, created, [], 10**10, {}) == []
    assert _rule_stranded_in_ready({**task, "due_date": day(0)}, created, [], 10**10, {})


def test_a_rule_always_comes_with_a_date(conn):
    card = api.create_task(api.CreateTaskBody(title="Water", repeat="weekly"), board=BOARD)["task"]
    assert (card["due_date"], card["repeat"]) == (day(0), "weekly")
    cleared = api.update_task(card["id"], api.UpdateTaskBody(due_date=""), board=BOARD)["task"]
    assert (cleared["due_date"], cleared["repeat"]) == (None, None)
    again = api.update_task(card["id"], api.UpdateTaskBody(repeat="daily"), board=BOARD)["task"]
    assert (again["due_date"], again["repeat"]) == (day(0), "daily")
    assert api.update_task(card["id"], api.UpdateTaskBody(repeat=""), board=BOARD)["task"]["due_date"] == day(0)


def test_an_unknown_rule_is_refused_and_changes_nothing(conn):
    card = kb.create_task(conn, title="Water")
    with pytest.raises(api.HTTPException) as refused:
        api.update_task(card, api.UpdateTaskBody(due_date=day(3), repeat="hourly"), board=BOARD)
    assert refused.value.status_code == 400
    assert kb.get_task(conn, card).due_date is None


def test_a_moved_card_keeps_repeating(conn):
    card = kb.create_task(conn, title="Rent", due_date=day(0), repeat="monthly")
    moved = kb.move_task_to_board(card, from_board=BOARD, to_board="home")
    with kb.connect_closing(board="home") as other:
        assert kb.get_task(other, moved).repeat == "monthly"
