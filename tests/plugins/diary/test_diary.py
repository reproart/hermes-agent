"""The model's diary: what it can do with it, and what it is kept apart from."""

import json
import subprocess
import sys
import time
from datetime import date, timedelta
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


# -- expectations and open questions ------------------------------------------------


@pytest.fixture
def looks(monkeypatch):
    from plugins.diary import review

    seen = []
    monkeypatch.setattr(review, "second_look", lambda *args: seen.append(args) or "DOUBT: he only said so.")
    monkeypatch.setattr(tool, "_reviewed", set())
    return seen


def in_days(days):
    return (date.today() + timedelta(days=days)).isoformat()


def expect(days=1):
    return call(action="expect", title="Шторы", text="Выберет лён.", check=in_days(days))["written"]


def test_an_expectation_is_settled_after_a_second_look(diary, looks):
    entry = expect()
    assert store.state(diary, entry) == {"expected"} and f"Check: {in_days(1)}" in store.read(diary, entry)
    before = store.read(diary, entry)

    settle = {"action": "settle", "entry": entry, "outcome": "refuted", "text": "Выбрал хлопок.", "source": "он сказал", "open": True}
    first = call(**settle, final=True)  # nobody has looked yet
    assert "DOUBT" in first["second_look"] and store.state(diary, entry) == {"expected"} and len(store.names(diary)) == 1
    assert looks == [(before, "refuted, and the author does not know why", "Выбрал хлопок.", "он сказал")]

    done = call(**settle, final=True)
    assert store.state(diary, entry) == {"refuted", "open"} and len(looks) == 1
    assert "How I know: он сказал" in store.read(diary, done["written"]) and f"[[{entry}]]" in store.read(diary, done["written"])
    # Not a word of the old entry has changed.
    assert store.read(diary, entry).split("#hermes-diary")[0] == before.split("#hermes-diary")[0]

    explained = {"action": "settle", "entry": entry, "outcome": "explained", "text": "Дело в цене.", "source": "чек"}
    call(**explained)
    call(**explained, final=True)
    assert store.state(diary, entry) == {"refuted"}
    assert "error" in call(**explained)


def test_without_anybody_to_look_it_is_saved_at_once(diary, monkeypatch):
    from agent import auxiliary_client

    def fail(**_kwargs):
        raise RuntimeError("offline")

    monkeypatch.setattr(auxiliary_client, "call_llm", fail)
    entry = expect()
    assert "written" in call(action="settle", entry=entry, outcome="came_true", text="Так и вышло.", source="видел")
    assert store.state(diary, entry) == {"came-true"}


def test_an_expectation_can_wait_longer(diary, looks):
    entry = expect()
    assert call(action="settle", entry=entry, outcome="not_yet", check=in_days(9)) == {"waits_until": in_days(9)}
    assert store.check_day(diary, entry).isoformat() == in_days(9) and store.state(diary, entry) == {"expected"} and not looks


@pytest.mark.parametrize("args", [{"check": "2020-01-01"}, {"check": "soon"}, {}])
def test_an_expectation_comes_before_the_outcome(diary, args):
    assert "error" in call(action="expect", title="x", text="y", **args) and not store.names(diary)


def test_only_the_unexplained_or_everything_else(diary, looks):
    call(action="write", title="Загадка про лён", text="Почему?", open=True)
    call(action="write", title="Ясно про лён", text="Понятно. Слово #open в тексте ничего не значит.")
    find = lambda **args: [hit["entry"][16:] for hit in call(action="search", query="лён", **args)["found"]]  # noqa: E731
    assert find(tags=["#open"]) == ["Загадка про лён"] and find(tags=["-#open"]) == ["Ясно про лён"] and len(find()) == 2
    assert call(action="recent", tags=["#open"])["total"] == 1


def test_other_peoples_text_is_named_also_when_it_was_only_reread(root, diary):
    def used(chat_id, name, arguments, profile=None):
        db = chat(root, chat_id, "x", profile=profile)
        db.append_message(chat_id, "assistant", "", tool_calls=[
            {"id": "1", "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}
        ])
        db.close()

    used("day", "web_search", {"query": "q"}, profile="work")
    used("evening", "session_search", {"session_id": "day", "profile": "work"})
    used("clean", "read_file", {"path": "x"})
    assert "With text by others: web_search\n" in store.read(diary, call("evening", action="write", title="a", text="b")["written"])
    assert "With text" not in store.read(diary, call("clean", action="write", title="c", text="d")["written"])


def test_the_evening_brings_back_what_is_due_and_what_is_open(root, diary):
    entry, later = expect(1), expect(5)
    question = call(action="write", title="Загадка", text="Почему?", open=True)["written"]
    now = time.time()
    assert evening.report(now) == ""
    tomorrow = evening.report(now + 86400)
    assert f"Due, to be settled: {entry}" in tomorrow and f"Still open: {question}" in tomorrow and "No chats today" in tomorrow
    assert f"settled: {later}" not in tomorrow
    # Once on its day; then it waits for an evening with chats.
    (root / "cron").mkdir(exist_ok=True)
    (root / "cron" / "diary.json").write_text(json.dumps({"last": now + 86400}), encoding="utf-8")
    assert evening.report(now + 2 * 86400) == ""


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
    assert state["states"] == {"expected": 0, "came-true": 0, "refuted": 0, "open": 0}
    assert _call_cron_for_profile("default", "list_jobs", True) == []
    assert (root / "config.yaml").read_text(encoding="utf-8").startswith("# mine")
    assert put(enabled=True)["folder"] == str(notes / "Дневник Hermes")
