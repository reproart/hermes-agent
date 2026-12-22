"""The weekly review's data (GET /api/plugins/kanban/review)."""

from __future__ import annotations

from contextlib import closing
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hermes_cli import kanban_db as kb  # noqa: E402
from plugins.kanban.dashboard import plugin_api, week_review  # noqa: E402

FOREVER = (0, 10**11)


@pytest.fixture
def client(tmp_path, monkeypatch):
    home = tmp_path / ".hermes"
    home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(home))
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    for slug in ("acme", "home"):
        kb.create_board(slug)
    app = FastAPI()
    app.include_router(plugin_api.router, prefix="/k")
    return TestClient(app)


def add(board, title):
    with closing(kb.connect(board=board)) as conn:
        return kb.create_task(conn, title=title)


def sql(board, statement, *args):
    with closing(kb.connect(board=board)) as conn, kb.write_txn(conn):
        conn.execute(statement, args)


def patch(client, board, card, **body):
    response = client.patch(f"/k/tasks/{card}", params={"board": board}, json=body)
    assert response.status_code == 200, response.text


def review(client, since, until):
    return client.get("/k/review", params={"since": since, "until": until}).json()


def test_finished_cards_of_the_period_from_every_board(client):
    early, late, other = add("acme", "early"), add("home", "late"), add("acme", "long ago")
    for board, card, at in (("acme", early, 100), ("home", late, 199), ("acme", other, 200)):
        patch(client, board, card, status="done", result=f"result of {at}")
        sql(board, "UPDATE tasks SET completed_at = ? WHERE id = ?", at, card)

    done = review(client, 100, 200)["done"]
    assert [(c["board"], c["title"], c["result"]) for c in done] == [
        ("home", "late", "result of 199"),
        ("acme", "early", "result of 100"),
    ]


def test_archiving_keeps_a_finished_card_but_a_reopened_one_does_not_count(client):
    kept, reopened, dropped, never = (add("acme", t) for t in ("kept", "reopened", "dropped", "never done"))
    for card in (kept, reopened, dropped):
        patch(client, "acme", card, status="done")
    patch(client, "acme", kept, status="archived")
    patch(client, "acme", reopened, status="todo")
    patch(client, "acme", dropped, status="todo")
    patch(client, "acme", dropped, status="archived")
    patch(client, "acme", never, status="archived")

    assert [c["title"] for c in review(client, *FOREVER)["done"]] == ["kept"]


def test_activity_covers_open_cards_and_ignores_reordering(client):
    idle, commented, finished = add("acme", "idle"), add("acme", "commented"), add("acme", "finished")
    patch(client, "acme", finished, status="done")
    sql("acme", "UPDATE tasks SET created_at = 50")
    sql("acme", "UPDATE task_events SET created_at = 50")
    patch(client, "acme", idle, priority=5)
    with closing(kb.connect(board="acme")) as conn:
        kb.add_comment(conn, commented, "me", "still on it")

    moved = review(client, *FOREVER)["activity"]["acme"]
    assert set(moved) == {idle, commented}
    assert moved[idle] == 50 < moved[commented]


def test_undoing_an_archive_leaves_the_card_as_forgotten_as_it_was(client):
    card = add("acme", "idle")
    sql("acme", "UPDATE tasks SET created_at = 50")
    sql("acme", "UPDATE task_events SET created_at = 50")
    patch(client, "acme", card, status="archived")
    patch(client, "acme", card, status="ready")
    assert review(client, *FOREVER)["activity"]["acme"] == {card: 50}

    patch(client, "acme", card, status="todo")  # a move of its own is a sign of life
    assert review(client, *FOREVER)["activity"]["acme"][card] > 50


def test_counts_added_cards_and_survives_an_unreadable_board(client, monkeypatch):
    add("acme", "a")
    add("home", "b")
    assert review(client, *FOREVER)["added"] == 2

    real = kb.connect
    monkeypatch.setattr(week_review.kanban_db, "connect", lambda *, board: 1 / 0 if board == "acme" else real(board=board))
    assert week_review.week_review(*FOREVER)["added"] == 1
