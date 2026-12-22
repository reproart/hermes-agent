"""Moving a card to another board (a direction): what carries over, what is refused,
and that a failure never loses the card. Real boards on disk, no mocks of the DB."""

from __future__ import annotations

from pathlib import Path

import pytest

from hermes_cli import kanban_db as kb


@pytest.fixture
def home(tmp_path, monkeypatch):
    h = tmp_path / ".hermes"
    h.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(h))
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    kb.init_db()
    kb.create_board("acme")
    kb.create_board("home")
    return h


def _card(board: str, **kw) -> str:
    with kb.connect(board=board) as conn:
        return kb.create_task(conn, title=kw.pop("title", "Call the bank"), board=board, **kw)


def _tasks(board: str):
    with kb.connect(board=board) as conn:
        return kb.list_tasks(conn, include_archived=True)


def _attach(board: str, task_id: str, name: str, data: bytes) -> Path:
    d = kb.task_attachments_dir(task_id, board=board)
    d.mkdir(parents=True, exist_ok=True)
    f = d / name
    f.write_bytes(data)
    with kb.connect(board=board) as conn:
        kb.add_attachment(conn, task_id, filename=name, stored_path=str(f.resolve()), size=len(data))
    return f


def test_move_carries_the_card_comments_and_files_and_removes_the_original(home):
    tid = _card("acme", body="details", priority=7, tenant="t")
    with kb.connect(board="acme") as conn:
        kb.add_comment(conn, tid, "me", "first")
        conn.execute("UPDATE tasks SET status = 'blocked', last_failure_error = 'x' WHERE id = ?", (tid,))
        kb.set_task_reminder(conn, tid, "job-1", 1800000000)
        kb.set_task_due(conn, tid, "2027-01-15")
        kb.set_task_chat_session(conn, tid, "sess-1")
    src_file = _attach("acme", tid, "plan.txt", b"hello")

    new_id = kb.move_task_to_board(tid, from_board="acme", to_board="home")

    assert _tasks("acme") == []
    assert not src_file.exists() and not src_file.parent.exists()
    with kb.connect(board="home") as conn:
        t = kb.get_task(conn, new_id)
        assert (t.title, t.body, t.priority, t.tenant, t.status) == ("Call the bank", "details", 7, "t", "blocked")
        assert (t.reminder_job_id, t.reminder_at) == ("job-1", 1800000000)
        assert t.due_date == "2027-01-15"
        # The chat belongs to the old profile's history: the link is not carried.
        assert t.chat_session_id is None
        assert [(c.author, c.body) for c in kb.list_comments(conn, new_id)] == [("me", "first")]
        atts = kb.list_attachments(conn, new_id)
        assert [a.filename for a in atts] == ["plan.txt"]
        assert Path(atts[0].stored_path).read_bytes() == b"hello"
        assert any(e.kind == "moved" for e in kb.list_events(conn, new_id))


def test_the_direction_agent_follows_the_card_other_assignees_stay(home):
    mine = _card("acme", title="for me")
    agent = _card("acme", title="for the agent", assignee="acme")
    other = _card("acme", title="for someone else", assignee="researcher")

    for tid in (mine, agent, other):
        kb.move_task_to_board(tid, from_board="acme", to_board="home")

    assignees = {t.title: t.assignee for t in _tasks("home")}
    assert assignees == {"for me": None, "for the agent": "home", "for someone else": "researcher"}


def test_running_and_linked_cards_are_refused_and_stay_put(home):
    running = _card("acme", title="running")
    with kb.connect(board="acme") as conn:
        conn.execute("UPDATE tasks SET status = 'running', claim_lock = 'w' WHERE id = ?", (running,))
    with pytest.raises(kb.MoveBlocked, match="running"):
        kb.move_task_to_board(running, from_board="acme", to_board="home")

    parent = _card("acme", title="parent")
    child = _card("acme", title="child", parents=[parent])
    with pytest.raises(kb.MoveBlocked, match="linked"):
        kb.move_task_to_board(child, from_board="acme", to_board="home")

    assert {t.title for t in _tasks("acme")} == {"running", "parent", "child"}
    assert _tasks("home") == []


def test_bad_requests(home):
    tid = _card("acme")
    with pytest.raises(ValueError, match="already"):
        kb.move_task_to_board(tid, from_board="acme", to_board="acme")
    with pytest.raises(LookupError):
        kb.move_task_to_board("t_nope", from_board="acme", to_board="home")
    with pytest.raises(ValueError):
        kb.move_task_to_board(tid, from_board="acme", to_board="Not A Slug!")
    # A target board that doesn't exist yet is created on the way.
    assert kb.move_task_to_board(tid, from_board="acme", to_board="brand-new")
    assert kb.board_exists("brand-new")


def test_a_failure_while_copying_leaves_the_original_untouched_and_no_copy(home, monkeypatch):
    tid = _card("acme")
    _attach("acme", tid, "plan.txt", b"x")

    def boom(*a, **k):
        raise RuntimeError("disk full")

    monkeypatch.setattr(kb, "add_attachment", boom)

    with pytest.raises(RuntimeError, match="disk full"):
        kb.move_task_to_board(tid, from_board="acme", to_board="home")

    assert [t.id for t in _tasks("acme")] == [tid]
    assert (kb.task_attachments_dir(tid, board="acme") / "plan.txt").exists()
    assert _tasks("home") == []
