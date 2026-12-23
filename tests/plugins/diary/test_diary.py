"""The model's diary: what it can do with it, and what it is kept apart from."""

import json
import subprocess
import sys
import time
from pathlib import Path

import pytest

from hermes_state import SessionDB
from plugins.diary import evening, store, tool


@pytest.fixture
def root(tmp_path, monkeypatch):
    home = tmp_path / "user"
    root = home / ".hermes"
    root.mkdir(parents=True)
    monkeypatch.setattr(Path, "home", lambda: home)
    monkeypatch.setenv("HERMES_HOME", str(root))
    monkeypatch.setattr("hermes_state.DEFAULT_DB_PATH", root / "state.db")
    return root


@pytest.fixture
def diary(root):
    notes = root.parent / "Notes"
    where = notes / "Дневник"
    where.mkdir(parents=True)
    (notes / "Шторы.md").write_text("Шторы в спальню: лён", encoding="utf-8")
    (root / "config.yaml").write_text(
        json.dumps({"diary": {"enabled": True, "folder": str(where)}, "model": {"default": "m-1"}, "semantic_search": {"folders": [str(notes)]}}),
        encoding="utf-8",
    )
    return where


def call(session_id=None, **args):
    return json.loads(tool.handle_diary(args, session_id=session_id))


def chat(root, session_id, text, *, source="desktop", profile=None, title=None):
    home = root / "profiles" / profile if profile else root
    home.mkdir(parents=True, exist_ok=True)
    db = SessionDB(db_path=home / "state.db")
    db.create_session(session_id=session_id, source=source, model="deepseek-flash")
    if title:
        db.set_session_title(session_id, title)
    db.append_message(session_id, "user", text)
    return db


def test_an_entry_is_signed_found_and_answered(root, diary):
    chat(root, "s", "hi").close()
    first = call("s", action="write", title="Шторы: лён/хлопок?", text="Ожидал хлопок, оказался лён.")["written"]
    text = (diary / f"{first}.md").read_text(encoding="utf-8")
    assert "— deepseek-flash, " in text and store.TAG in text

    second = call(action="write", title="Передумал", text="Дело было в цене.", entry=first)["written"]
    assert f"[[{first}]]" in call(action="read", entry=second)["text"]
    assert "— m-1, " in call(action="read", entry=second)["text"]
    assert call(action="recent") == {"total": 2, "entries": sorted([first, second], reverse=True)}
    assert call(action="search", query="лён")["found"][0]["entry"] == first
    assert call(action="search", query="космос")["found"] == []


def test_the_same_title_twice_keeps_both(diary):
    names = {call(action="write", title="x", text=str(n))["written"] for n in range(3)}
    assert len(names) == 3 and len(list(diary.iterdir())) == 3


@pytest.mark.parametrize("args", [
    {"action": "write", "title": "x"}, {"action": "write", "title": "x", "text": "y", "entry": "2020-01-01 none"},
    {"action": "read", "entry": "../Шторы"}, {"action": "search"}, {"action": "delete"},
])
def test_what_it_refuses(diary, args):
    assert "error" in call(**args) and not list(diary.iterdir())


def test_offered_only_while_it_is_on_and_there(root, diary):
    assert tool.check_diary()
    away = diary.rename(diary.with_name("away"))
    assert not tool.check_diary() and "error" in call(action="write", title="x", text="y")
    away.rename(diary)
    (root / "config.yaml").write_text("diary: {enabled: false}", encoding="utf-8")
    assert not tool.check_diary()


def test_it_is_not_among_the_users_notes(diary):
    from plugins.semantic_search.index import scan

    call(action="write", title="x", text="y")
    assert list(scan(diary.parent).files) == ["Шторы.md"]
    assert len(scan(diary).files) == 1


# -- the evening --------------------------------------------------------------------


def test_the_evening_sees_the_chats_of_every_profile_but_not_of_machines(root, diary):
    assert evening.report(time.time()) == ""
    chat(root, "a", "какие шторы выбрать?", title="Шторы").close()
    chat(root, "b", "отчёт", profile="work").close()
    chat(root, "cron_1", "p", source="cron").close()
    report = evening.report(time.time())
    assert "Шторы (session_id a, profile default, 1 messages" in report and "отчёт (session_id b, profile work" in report
    assert "cron_1" not in report and "still empty" in report


def test_an_old_entry_comes_back(root, diary):
    for day in range(1, 8):
        (diary / f"2026-01-0{day} 1200 e{day}.md").write_text(f"text {day}", encoding="utf-8")
    chat(root, "a", "x").close()
    report = evening.report(time.time())
    assert "has 7 entries" in report and ("text 1" in report or "text 2" in report)


def test_the_script_runs_on_its_own_and_tells_each_chat_once(root, diary):
    chat(root, "a", "какие шторы?").close()
    script = root / "s.py"
    script.write_text(evening.script_source(), encoding="utf-8")

    def run():
        done = subprocess.run([sys.executable, str(script)], capture_output=True, text=True, encoding="utf-8", timeout=30, cwd=root)
        assert done.returncode == 0, done.stderr
        return done.stdout

    assert "какие шторы?" in run()
    assert run() == ""


def test_counts_only_looking_back_in_chats(root, diary):
    def ask(session_id, source, action):
        db = chat(root, session_id, "x", source=source)
        db.append_message(session_id, "assistant", "", tool_calls=[
            {"id": "1", "type": "function", "function": {"name": "diary", "arguments": json.dumps({"action": action, "query": "q"})}}
        ])
        db.close()

    ask("a", "desktop", "search")
    ask("b", "desktop", "write")
    ask("cron_1", "cron", "search")
    assert evening.times_consulted() == 1


def test_switching_on_and_off(root):
    from starlette.testclient import TestClient

    from cron import jobs
    from hermes_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, _call_cron_for_profile, app

    notes = root.parent / "Notes"
    notes.mkdir()
    (root / "config.yaml").write_text(f"# mine\nsemantic_search:\n  folders: ['{notes}']\n", encoding="utf-8")
    client = TestClient(app)
    client.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    put = lambda **body: client.put("/api/plugins/diary", json=body).json()  # noqa: E731

    assert client.get("/api/plugins/diary").json()["enabled"] is False
    state = put(enabled=True, name="Дневник Hermes")
    assert (state["folder"], state["entries"]) == (str(notes / "Дневник Hermes"), 0)
    put(enabled=True)
    [job] = _call_cron_for_profile("default", "list_jobs", True)
    assert (job["name"], job["enabled_toolsets"], job["deliver"]) == ("Дневник Hermes", evening.TOOLSETS, "local")
    assert (root / "scripts" / job["script"]).is_file() and jobs is not None

    call(action="write", title="x", text="y")
    state = put(enabled=False)
    assert (state["enabled"], state["entries"]) == (False, 1)
    assert _call_cron_for_profile("default", "list_jobs", True) == []
    assert (root / "config.yaml").read_text(encoding="utf-8").startswith("# mine")
    assert put(enabled=True)["folder"] == str(notes / "Дневник Hermes")
