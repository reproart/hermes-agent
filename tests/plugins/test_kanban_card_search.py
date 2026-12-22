"""Searching the cards of every board (GET /api/plugins/kanban/search)."""

from __future__ import annotations

from contextlib import closing
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from hermes_cli import kanban_db as kb  # noqa: E402
from plugins.kanban.dashboard import card_search, plugin_api  # noqa: E402


@pytest.fixture
def boards(tmp_path, monkeypatch):
    home = tmp_path / ".hermes"
    home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(home))
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    for slug in ("acme", "home"):
        kb.create_board(slug)


def add(board, title, **kwargs):
    with closing(kb.connect(board=board)) as conn:
        return kb.create_task(conn, title=title, **kwargs)


def titles(query, **kwargs):
    return [hit["title"] for hit in card_search.search_cards(query, **kwargs)]


def test_finds_other_word_forms_on_every_board(boards):
    add("acme", "Оплатить налоги")
    add("home", "Отчёт", body="Собрать справку о налогах за год")
    add("home", "Полить цветы")

    hits = card_search.search_cards("налогов")
    assert [(h["board"], h["title"]) for h in hits] == [("acme", "Оплатить налоги"), ("home", "Отчёт")]
    assert "налогах" in hits[1]["snippet"]
    assert titles("отчет") == ["Отчёт"]  # ё = е
    assert titles("цвет") == ["Полить цветы"]  # not finished typing


def test_finds_comments_and_skips_archived_cards(boards):
    with_comment = add("acme", "Договор")
    archived = add("acme", "Старый подрядчик")
    with closing(kb.connect(board="acme")) as conn:
        kb.add_comment(conn, with_comment, "me", "Подрядчик просит аванс")
        kb.archive_task(conn, archived)

    hits = card_search.search_cards("подрядчик")
    assert [h["id"] for h in hits] == [with_comment]
    assert "аванс" in hits[0]["snippet"]


def test_open_card_goes_before_an_equal_finished_one(boards):
    done = add("acme", "Купить билеты")
    still_open = add("acme", "Купить билеты")
    with closing(kb.connect(board="acme")) as conn:
        kb.complete_task(conn, done)

    assert [(h["id"], h["status"] == "done") for h in card_search.search_cards("билеты")] == [
        (still_open, False),
        (done, True),
    ]


def test_meaning_finds_a_card_without_common_words(boards):
    class Model:
        def encode(self, text):
            return np.array([1.0, 0.0] if "врач" in text.lower() or "здоров" in text.lower() else [0.0, 1.0])

    add("home", "Записаться к врачу")
    add("home", "Полить цветы")

    assert titles("здоровье") == []
    assert titles("здоровье", model=Model()) == ["Записаться к врачу"]


def test_one_unreadable_board_does_not_hide_the_others(boards, monkeypatch):
    add("acme", "Налоги")
    add("home", "Налоги")
    real = card_search._cards
    monkeypatch.setattr(card_search, "_cards", lambda slug: real(slug) if slug == "home" else 1 / 0)

    assert [h["board"] for h in card_search.search_cards("налоги")] == ["home"]


def test_endpoint_limits_results_and_ignores_an_empty_query(boards):
    for n in range(3):
        card = add("acme", f"Задача {n}")
        with closing(kb.connect(board="acme")) as conn:
            kb.set_task_due(conn, card, "2030-01-02")
    app = FastAPI()
    app.include_router(plugin_api.router, prefix="/k")
    client = TestClient(app)

    results = client.get("/k/search", params={"q": "задача", "limit": 2}).json()["results"]
    assert len(results) == 2 and results[0]["due_date"] == "2030-01-02"
    assert client.get("/k/search", params={"q": "  "}).json() == {"results": []}
