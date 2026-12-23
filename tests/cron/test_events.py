"""Automations started by a new file, a feed item or a card's deadline."""

import json
import os
import time
from datetime import date, datetime, timedelta

import pytest

from cron import budget, events, jobs, scheduler
from hermes_constants import get_hermes_home


@pytest.fixture(autouse=True)
def home(monkeypatch):
    root = get_hermes_home()
    monkeypatch.setattr("hermes_state.DEFAULT_DB_PATH", root / "state.db")
    for name, path in {"CRON_DIR": "cron", "JOBS_FILE": "cron/jobs.json", "OUTPUT_DIR": "cron/output"}.items():
        monkeypatch.setattr(jobs, name, root / path)
    monkeypatch.setattr(events, "SETTLED", 0)
    return root


@pytest.fixture
def inbox(tmp_path):
    folder = tmp_path / "in box"
    folder.mkdir()
    (folder / "old.pdf").write_text("old")
    return folder


@pytest.fixture
def sent(monkeypatch):
    texts = []
    monkeypatch.setattr(scheduler, "_deliver_result", lambda job, text, **kw: texts.append(text))
    return texts


def add(schedule, **over):
    return jobs.create_job(prompt="Say what it is.", schedule=schedule, deliver="telegram", **over)


def look(job, times=2):
    """What the scheduler gets: a file is told at the second look, once it has stood still."""
    return [e for _ in range(times) for e in events.take(jobs.get_job(job["id"]))]


def names(found):
    return [e["fields"].get("name") or e["title"] for e in found]


# -- the string ---------------------------------------------------------------------


def test_schedules_survive_being_written_and_read_again(inbox):
    for text in (f"on file {inbox}/*.{{pdf,docx}}", f"on file {inbox}/**/*", f"on file {inbox}",
                 "on feed electric cars", "on feed", "on card due 1d at 08:30", "on card due", "on card"):
        parsed = jobs.parse_schedule(text)
        assert jobs.parse_schedule(parsed["display"]) == parsed
    assert parsed == {"kind": "event", "on": "card", "days": 0, "at": "09:00", "display": "on card due at 09:00"}


@pytest.mark.parametrize("text", ["on file", "on file relative/*.pdf", "on file /no/such/folder", "on card due soon",
                                  "on card due at 25:00", "on file /*/x.pdf", "on file ~/**/*.pdf"])
def test_what_cannot_be_watched_is_refused(text):
    with pytest.raises(ValueError):
        jobs.parse_schedule(text)


def test_hermes_own_folder_is_refused(home):
    (home / "cache").mkdir(exist_ok=True)
    with pytest.raises(ValueError):
        jobs.parse_schedule(f"on file {home}/cache")


# -- files --------------------------------------------------------------------------


def test_only_new_finished_files_of_the_wanted_kind_count(inbox):
    job = add(f"on file {inbox}/*.{{pdf,docx}}")
    for name in ("Счёт.PDF", "a.docx", "b.txt", "c.pdf.crdownload", ".hidden.pdf", "~$a.docx"):
        (inbox / name).write_text("x")
    (inbox / "deeper").mkdir()
    (inbox / "deeper" / "d.pdf").write_text("x")

    assert look(job, 1) == []
    assert sorted(names(look(job, 1))) == ["a.docx", "Счёт.PDF"]
    assert look(job) == []


def test_a_file_still_being_written_waits(inbox, monkeypatch):
    monkeypatch.setattr(events, "SETTLED", 20)
    clock = [time.time()]
    monkeypatch.setattr(events.time, "time", lambda: clock[0])
    job = add(f"on file {inbox}")
    file = inbox / "film.mov"
    file.write_text("x")
    assert look(job, 1) == []
    clock[0] += 60
    file.write_text("xx")
    assert look(job, 1) == []
    clock[0] += 19
    assert look(job, 1) == []
    clock[0] += 1
    assert names(look(job, 1)) == ["film.mov"]


def test_renaming_is_not_news_but_a_file_that_comes_back_is(inbox):
    job = add(f"on file {inbox}/**/*")
    (inbox / "sub").mkdir()
    (inbox / "old.pdf").rename(inbox / "sub" / "new name.pdf")
    assert look(job) == []
    (inbox / "sub" / "new name.pdf").unlink()
    look(job)
    (inbox / "sub" / "new name.pdf").write_text("again")
    assert names(look(job)) == ["new name.pdf"]


def test_nothing_is_lost_while_closed_or_while_the_disk_is_away(inbox, tmp_path):
    job = add(f"on file {inbox}")
    away = tmp_path / "away"
    inbox.rename(away)
    with pytest.raises(events.EventError):
        look(job)
    (away / "new.pdf").write_text("x")
    away.rename(inbox)
    assert names(look(job)) == ["new.pdf"]


def test_what_came_during_a_pause_is_not_news(inbox):
    job = add(f"on file {inbox}")
    jobs.pause_job(job["id"])
    (inbox / "paused.pdf").write_text("x")
    jobs.resume_job(job["id"])
    (inbox / "after.pdf").write_text("x")
    assert names(look(job)) == ["after.pdf"]


# -- through the scheduler ------------------------------------------------------------


def tick(times=2):
    return [scheduler.tick(verbose=False, sync=True) for _ in range(times)]


def test_several_files_make_one_notice(inbox, sent):
    job = add(f"on file {inbox}", notice="{name} came")
    for name in "abc":
        (inbox / name).write_text("x")
    tick(3)
    assert len(sent) == 1 and sorted(sent[0].split("\n\n")) == ["a came", "b came", "c came"]
    after = jobs.get_job(job["id"])
    assert (after["last_status"], after["state"], after["enabled"], after["next_run_at"]) == ("ok", "scheduled", True, None)
    assert "a came" in after["last_event"]


@pytest.fixture
def agent(monkeypatch):
    seen = []

    class Agent:
        def __init__(self, **kwargs):
            self.kwargs = kwargs

        def run_conversation(self, prompt):
            seen.append({"prompt": prompt, "tools": self.kwargs["enabled_toolsets"]})
            if work := getattr(Agent, "work", None):
                work(self.kwargs["session_db"], self.kwargs["session_id"])
            return {"final_response": "It is a bill.", "completed": True}

    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    monkeypatch.setattr("run_agent.AIAgent", Agent)
    seen_agent = type("Seen", (list,), {"cls": Agent})(seen)
    seen_agent.runs = seen
    return seen_agent


def test_the_agent_gets_the_files_and_only_the_tools_it_needs(inbox, sent, agent):
    add(f"on file {inbox}/*.pdf")
    (inbox / "bill.pdf").write_text("x")
    tick()
    [run] = agent.runs
    assert str(inbox / "bill.pdf") in run["prompt"] and "old.pdf" not in run["prompt"]
    assert run["prompt"].rstrip().endswith("Say what it is.")
    assert run["tools"] == ["file", "vision"]
    assert sent == ["It is a bill."]


def test_all_tools_on_request(inbox, sent, agent):
    add(f"on file {inbox}", all_tools=True)
    (inbox / "x.pdf").write_text("x")
    tick()
    assert "terminal" in agent.runs[0]["tools"]


def test_the_agents_own_files_do_not_start_it_again_but_the_users_do(inbox, sent, agent):
    def work(db, session_id):
        db.create_session(session_id=session_id, source="cron", model="m")
        call = {"id": "1", "type": "function", "function": {"name": "write_file", "arguments": json.dumps({"path": "Итог.md"})}}
        db.append_message(session_id, "assistant", "", tool_calls=[call])
        (inbox / "Итог.md").write_text("summary")
        (inbox / "from the user.pdf").write_text("x")

    agent.cls.work = staticmethod(work)
    add(f"on file {inbox}")
    (inbox / "bill.pdf").write_text("x")
    tick(2)
    agent.cls.work = None
    tick(3)
    assert len(agent.runs) == 2
    assert "from the user.pdf" in agent.runs[1]["prompt"] and "Итог.md" not in agent.runs[1]["prompt"]


def test_past_the_daily_limit_events_wait(inbox, sent, agent, monkeypatch):
    clock = [time.time()]
    monkeypatch.setattr(events.time, "time", lambda: clock[0])

    def reached(_job):
        raise budget.BudgetReached(2, 1, datetime.now().astimezone() + timedelta(hours=1))

    monkeypatch.setattr(budget, "check", reached)
    job = add(f"on file {inbox}")
    (inbox / "bill.pdf").write_text("x")
    tick(4)
    assert jobs.get_job(job["id"])["last_status"] == "skipped" and not agent.runs
    monkeypatch.setattr(budget, "check", lambda _job: None)
    clock[0] += 16 * 60
    tick(1)
    assert "bill.pdf" in agent.runs[0]["prompt"]


def test_a_flood_waits_instead_of_running_all_day(inbox, monkeypatch):
    monkeypatch.setattr(events, "RUNS_PER_HOUR", 2)
    job = add(f"on file {inbox}")
    runs = []
    for number in range(5):
        (inbox / f"{number}.pdf").write_text("x")
        if found := look(job):
            runs.append(names(found))
    assert len(runs) == 2
    monkeypatch.setattr(events, "RUNS_PER_HOUR", 3)
    assert names(look(job, 1)) == ["2.pdf", "3.pdf", "4.pdf"]


def test_by_hand_it_runs_on_the_last_event_or_on_what_is_there(inbox, sent, agent):
    job = add(f"on file {inbox}/*.pdf")
    jobs.trigger_job(job["id"])
    tick(1)
    assert "old.pdf" in agent.runs[0]["prompt"]
    assert jobs.get_job(job["id"])["next_run_at"] is None

    (inbox / "old.pdf").unlink()
    with pytest.raises(ValueError):
        jobs.trigger_job(job["id"])


def test_a_missing_folder_is_shown_on_the_job_until_it_is_back(inbox, tmp_path):
    job = add(f"on file {inbox}")
    inbox.rename(tmp_path / "away")
    tick(1)
    assert "Cannot open" in jobs.get_job(job["id"])["event_error"]["text"]
    (tmp_path / "away").rename(inbox)
    tick(1)
    assert jobs.get_job(job["id"])["event_error"] is None


def test_a_script_gets_the_events_as_json(inbox, home, sent):
    (home / "scripts").mkdir(exist_ok=True)
    (home / "scripts" / "s.py").write_text("import json, sys\nprint(*[e['name'] for e in json.load(sys.stdin)])\n")
    jobs.create_job(prompt="", schedule=f"on file {inbox}", deliver="telegram", script="s.py", no_agent=True)
    (inbox / "a b.pdf").write_text("x")
    tick()
    assert sent == ["a b.pdf"]


def test_two_processes_do_not_run_it_twice(inbox):
    job = add(f"on file {inbox}")
    with events._claimed(job["id"]) as mine:
        assert mine and events.take(job) == []


def test_changing_and_deleting(inbox, home):
    job = add(f"on file {inbox}", notice="")
    state = home / "cron" / "events" / f"{job['id']}.json"
    assert state.exists()
    jobs.update_job(job["id"], {"schedule": "every 1h"})
    after = jobs.get_job(job["id"])
    assert (after["notice"], bool(after["next_run_at"]), state.exists()) == (None, True, False)
    jobs.update_job(job["id"], {"schedule": "on card due"})
    assert jobs.get_job(job["id"])["next_run_at"] is None and state.exists()
    jobs.remove_job(job["id"])
    assert not state.exists()


def test_a_plain_notification_needs_an_event():
    with pytest.raises(ValueError):
        add("every 1h", notice="x")


# -- cards --------------------------------------------------------------------------


@pytest.fixture
def board(monkeypatch):
    from hermes_cli import kanban_db

    noon = datetime.now().astimezone().replace(hour=12, minute=0)
    clock = [noon]
    monkeypatch.setattr(events, "_now", lambda: clock[0])

    def card(title, days, **over):
        with kanban_db.connect_closing(board="default") as conn:
            due = (date.today() + timedelta(days=days)).isoformat()
            return kanban_db.create_task(conn, title=title, due_date=due, **over)

    card.clock = clock
    return card


def test_a_deadline_is_told_once_and_again_when_it_moves(board):
    from hermes_cli import kanban_db

    board("known", 0)
    job = add("on card due at 09:00", notice="")
    pay = board("Pay", 0)
    board("later", 3)
    assert names(look(job)) == ["Pay"]
    with kanban_db.connect_closing(board="default") as conn:
        kanban_db.set_task_due(conn, pay, (date.today() - timedelta(days=1)).isoformat())
    assert names(look(job)) == ["Pay"]


def test_not_before_the_chosen_hour_and_days_ahead(board):
    board.clock[0] = board.clock[0].replace(hour=8)
    board("tomorrow", 1)
    job = add("on card due 1d at 09:00", notice="")
    assert look(job) == []
    board.clock[0] = board.clock[0].replace(hour=9)
    [event] = look(job)
    assert event["title"] == "tomorrow" and "tomorrow" in events.notice({"event": events.describe(job, [event]), "notice": ""})


# -- feeds --------------------------------------------------------------------------


@pytest.fixture
def feeds(monkeypatch):
    from plugins.feeds import events as feed_events
    from plugins.feeds.parser import Entry
    from plugins.feeds.store import FeedStore

    monkeypatch.setattr(feed_events, "scan_feeds", lambda store: None)
    monkeypatch.setattr("plugins.feeds.interests._model", lambda: None)
    store = FeedStore()
    feed = store.add_feed("https://a.b/rss", title="News")
    clock = [time.time()]

    def publish(*titles):
        clock[0] += 60
        store.add_items(feed["id"], [
            Entry(guid=t, title=t, url=f"https://a.b/{i}", author="", published=clock[0], summary="", content="")
            for i, t in enumerate(titles)
        ], now=clock[0])

    yield publish
    store.close()


def test_new_items_on_the_topic(feeds):
    feeds("An old story about batteries")
    job = add("on feed batteries, electric cars")
    feeds("A better battery", "Football results", "Electric cars are cheaper")
    assert names(look(job)) == ["A better battery", "Electric cars are cheaper"]
    assert look(job) == []


def test_the_archive_of_a_new_feed_is_not_news(feeds):
    job = add("on feed")
    feeds("From the archive", "Another one")
    assert look(job) == []
    feeds("Fresh")
    assert names(look(job)) == ["Fresh"]


def test_without_feeds_it_says_so():
    with pytest.raises(ValueError, match="no feeds"):
        add("on feed cars")
