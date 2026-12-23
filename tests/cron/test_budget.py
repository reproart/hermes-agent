"""The daily limit for background runs, and what each source of model calls costs."""

from datetime import datetime, timedelta

import pytest

from cron import budget, jobs, scheduler
from hermes_cli.config import load_config, save_config
from hermes_constants import get_hermes_home
from hermes_state import SessionDB


@pytest.fixture
def db(monkeypatch):
    home = get_hermes_home()
    monkeypatch.setattr("hermes_state.DEFAULT_DB_PATH", home / "state.db")
    for name, path in {"CRON_DIR": "cron", "JOBS_FILE": "cron/jobs.json", "OUTPUT_DIR": "cron/output"}.items():
        monkeypatch.setattr(jobs, name, home / path)
    database = SessionDB()
    yield database
    database.close()


def session(db, id, source="cron", cost=0.5, parent=None, title=None, status="estimated", days_ago=0.0):
    db.create_session(session_id=id, source=source, model="m", parent_session_id=parent)
    db.update_token_counts(id, input_tokens=100, estimated_cost_usd=cost, cost_status=status, api_call_count=1)
    if title:
        db.set_session_title(id, title)
    if days_ago:
        db._conn.execute("UPDATE sessions SET started_at = started_at - ? WHERE id = ?", (days_ago * 86400, id))
        db._conn.commit()


def set_limit(value):
    config = load_config()
    config.setdefault("cron", {})["daily_budget_usd"] = value
    save_config(config)


@pytest.fixture
def launches(monkeypatch):
    """What reached the agent, and what was sent to the user."""
    seen = {"runs": [], "sent": []}

    class Agent:
        def __init__(self, **kwargs):
            seen["runs"].append(kwargs["session_id"])
            raise RuntimeError("stop here")

    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key")
    monkeypatch.setattr("run_agent.AIAgent", Agent)
    monkeypatch.setattr(scheduler, "_deliver_result", lambda job, text, **kw: seen["sent"].append(text))
    return seen


def test_costs_are_attributed_to_what_started_the_chain(db):
    session(db, "cron_abc_20260101_080000", cost=0.2)
    session(db, "child", source="subagent", cost=0.3, parent="cron_abc_20260101_080000")
    session(db, "cron_rule-1f2e3d_20260101_080000", cost=0.1, title="Leak · Jan 01 08:00:00")
    session(db, "cron_rule-aaaaaa_20260101_080100", cost=0.1, title="Leak · Jan 01 08:01:00")
    session(db, "old-chat", source="telegram", cost=9, days_ago=3)
    session(db, "continued", source="telegram", cost=0.05, parent="old-chat")
    session(db, "worker", source="cli", cost=0.01)
    db.append_message("worker", "user", "work kanban task t_1")

    rows = budget.usage_by_source(db, budget._midnight().timestamp(), {"abc": "Morning brief"})

    assert [(r["kind"], r["name"], round(r["cost"], 2)) for r in rows] == [
        ("automation", "Morning brief", 0.5),
        ("automation", "Leak", 0.2),
        ("chat", "telegram", 0.05),
        ("cards", "", 0.01),
    ]
    assert [r["runs"] for r in rows[:2]] == [1, 2]


def test_only_todays_background_runs_count(db):
    set_limit(1)
    session(db, "chat", source="desktop", cost=50)
    session(db, "cron_a_20260101_080000", cost=50, days_ago=1)
    session(db, "cron_a_20260102_080000", cost=0.9)
    assert budget.status(db) == {"limit_usd": 1.0, "reached": False, "spent_usd": 0.9, "unpriced_runs": 0}

    session(db, "cron_a_20260102_090000", cost=None, status="unknown")
    assert budget.status(db)["unpriced_runs"] == 1

    session(db, "cron_a_20260102_100000", cost=0.1)
    assert budget.status(db)["reached"]


def test_a_recurring_job_waits_and_the_user_hears_of_it_once(db, launches):
    job = jobs.create_job(prompt="news", schedule="every 1h", deliver="telegram", repeat=5, name="News")
    session(db, "cron_x_20260101_080000", cost=2)
    set_limit(1)

    scheduler.run_one_job(jobs.get_job(job["id"]))
    scheduler.run_one_job(jobs.get_job(job["id"]))

    after = jobs.get_job(job["id"])
    assert after["last_status"] == "skipped" and after["last_skipped_at"]
    assert (after["last_run_at"], after["repeat"]["completed"]) == (None, 0)
    assert after["enabled"]
    assert not launches["runs"]
    assert len(launches["sent"]) == 1 and "News" in launches["sent"][0]

    set_limit(None)
    scheduler.run_one_job(jobs.get_job(job["id"]))
    assert launches["runs"]


def test_a_reminder_is_postponed_not_lost(db, launches):
    job = jobs.create_job(prompt="call the bank", schedule="1m", deliver="local")
    session(db, "cron_x_20260101_080000", cost=2)
    set_limit(1)

    scheduler.run_one_job(job)

    after = jobs.get_job(job["id"])
    postponed = datetime.fromisoformat(after["next_run_at"])
    assert after["enabled"]
    assert datetime.now().astimezone() < postponed <= budget._midnight(1)


def test_the_job_script_does_not_run_while_paused(db, launches, monkeypatch):
    ran = []
    monkeypatch.setattr(scheduler, "_run_script_of", lambda job: ran.append(job) or (True, "text"))
    session(db, "cron_x_20260101_080000", cost=2)
    set_limit(1)

    with pytest.raises(budget.BudgetReached):
        scheduler.run_job({"id": "digest", "prompt": "p", "script": "digest.py"})
    assert not ran

    # No agent, no cost: nothing to hold back.
    assert scheduler.run_job({"id": "watch", "script": "w.py", "no_agent": True})[0]


def test_a_job_started_by_hand_runs_past_the_limit_once(db, launches):
    job = jobs.create_job(prompt="news", schedule="every 1h", deliver="local")
    session(db, "cron_x_20260101_080000", cost=2)
    set_limit(1)

    scheduler.run_one_job(jobs.trigger_job(job["id"]))
    assert len(launches["runs"]) == 1

    scheduler.run_one_job(jobs.get_job(job["id"]))
    assert len(launches["runs"]) == 1


@pytest.mark.parametrize(("value", "limit"), [(None, None), (0, None), ("", None), ("2.5", 2.5), (3, 3.0)])
def test_limit_values(value, limit):
    assert budget.parse_limit(value) == limit


@pytest.mark.parametrize("value", ["lots", -1, True, float("nan"), float("inf")])
def test_values_that_are_no_limit_are_refused(value):
    with pytest.raises(ValueError):
        budget.parse_limit(value)


def test_the_pause_ends_at_the_next_local_midnight():
    start, end = budget._midnight(), budget._midnight(1)
    assert start <= budget._now() < end
    assert (end.hour, end.minute, end - start) == (0, 0, timedelta(days=1))
