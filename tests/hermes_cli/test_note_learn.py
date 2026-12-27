"""The learn button's questions: the prompt, the checks an approved question has to pass, and the endpoint."""

from types import SimpleNamespace

import pytest

from hermes_cli import note_learn

NOTE = "# Страховка квартиры\n\nПолис в «Ингосстрахе», продлевать до 15 марта.\nСтоимость в 2026 году — 8 400 ₽. #дом\n"


def _response(text, model="test-model"):
    return SimpleNamespace(
        model=model,
        choices=[SimpleNamespace(finish_reason="stop", message=SimpleNamespace(content=text, reasoning=None, reasoning_content=None, reasoning_details=None))],
    )


def test_messages_ask_in_the_notes_language_and_carry_the_note():
    messages = note_learn.build_messages(NOTE, title="Страховка квартиры", folder="Дом", count=4)
    assert "in Russian" in messages[0]["content"] and "at most 4 questions" in messages[0]["content"]
    assert messages[1]["content"].startswith("Note: Страховка квартиры\nFolder: Дом") and "15 марта" in messages[1]["content"]
    assert "in English" in note_learn.build_messages("The router is a Keenetic Giga.")[0]["content"]


def test_an_empty_note_is_refused():
    with pytest.raises(note_learn.NoteLearnError):
        note_learn.build_messages("   ")


@pytest.mark.parametrize(
    "question,key,why",
    [
        ("Когда продлевать страховку квартиры?", "до 15 марта", None),
        ("Когда продлевать страховку квартиры?", "«до 15 марта»", None),  # quotes around a key are not part of it
        ("Где полис, в Ингосстрахе?", "Ингосстрахе", "the question holds its answer"),
        ("Какая страховая у поездки?", "Росгосстрах", "key not in the note"),
        ("Что в заметке?", "Полис в «Ингосстрахе», продлевать до 15 марта. Стоимость в", "key too long"),
        ("", "8 400", "empty"),
    ],
)
def test_check_follows_the_training_pipelines_rules(question, key, why):
    assert note_learn.check(question, key, NOTE) == why


def test_check_ignores_case_yo_and_unicode_form():
    import unicodedata

    text = unicodedata.normalize("NFD", "Ёлочный гостевой дом «Мта»")
    assert note_learn.check("Где жить в Казбеги?", "елочный гостевой дом", text) is None


def test_review_keeps_usable_questions_once_and_counts_the_rest():
    items = [
        {"question": "Когда продлевать страховку квартиры?", "key": "до 15 марта", "style": "implicit"},
        {"question": "Когда продлевать страховку квартиры?", "key": "до 15 марта", "style": "implicit"},
        {"question": "Что я записал про стоимость страховки в 2026 году?", "key": "8 400", "style": "weird"},
        {"question": "Какая страховая?", "key": "Росгосстрах"},
    ]
    out = note_learn.review(items, NOTE)
    assert [q["key"] for q in out["questions"]] == ["до 15 марта", "8 400"]
    assert out["questions"][1]["style"] == "implicit"  # an unknown style falls back
    assert out["dropped"] == {"asked twice": 1, "key not in the note": 1}


def test_propose_parses_the_models_json_and_reports_truncation(monkeypatch):
    calls = []

    def fake_call_llm(task=None, **kwargs):
        calls.append((task, kwargs))
        return _response('Here:\n```json\n[{"question": "Когда продлевать страховку квартиры?", "key": "до 15 марта", "style": "implicit"}]\n```')

    monkeypatch.setattr("agent.auxiliary_client.call_llm", fake_call_llm)
    out = note_learn.propose(NOTE, title="Страховка квартиры")
    assert out["questions"] == [{"question": "Когда продлевать страховку квартиры?", "key": "до 15 марта", "style": "implicit"}]
    assert out["model"] == "test-model" and out["truncated"] is False and calls[0][0] == "notes"

    monkeypatch.setattr("agent.auxiliary_client.call_llm", lambda task=None, **kw: _response("no json here"))
    assert note_learn.propose(NOTE + "x" * note_learn.MAX_TEXT_CHARS)["questions"] == []
    assert note_learn.propose(NOTE + "x" * note_learn.MAX_TEXT_CHARS)["truncated"] is True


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


def test_endpoint_returns_questions_and_maps_errors(client, monkeypatch):
    monkeypatch.setattr(
        "agent.auxiliary_client.call_llm",
        lambda task=None, **kw: _response('[{"question": "Сколько стоила страховка квартиры в 2026 году?", "key": "8 400"}]'),
    )
    ok = client.post("/api/notes/learn/propose", json={"text": NOTE, "title": "Страховка квартиры"})
    assert ok.status_code == 200 and ok.json()["questions"][0]["key"] == "8 400"
    assert client.post("/api/notes/learn/propose", json={"text": " "}).status_code == 400

    def boom(task=None, **kw):
        raise RuntimeError("no provider")

    monkeypatch.setattr("agent.auxiliary_client.call_llm", boom)
    failed = client.post("/api/notes/learn/propose", json={"text": NOTE})
    assert failed.status_code == 502 and "no provider" in failed.json()["detail"]
