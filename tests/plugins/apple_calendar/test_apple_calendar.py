"""The calendar tool with a stand-in for macOS; .github/workflows/calendar-macos.yml reads the real one."""

import json
import subprocess
from datetime import datetime
from pathlib import Path

import pytest

from plugins.apple_calendar import script, tool


def event(title, start, end, **extra):
    return {
        "title": title, "startMs": datetime.fromisoformat(start).timestamp() * 1000, "endMs": datetime.fromisoformat(end).timestamp() * 1000,
        "allDay": False, "calendar": "Work", "calendarId": "1", "id": title, "location": "", **extra,
    }


@pytest.fixture
def mac(monkeypatch):
    """Answers with ``mac.events`` and records the ranges asked for."""
    class Mac:
        events = []

        def __init__(self):
            self.asked = []

        def __call__(self, start, end):
            self.asked.append((datetime.fromtimestamp(start), datetime.fromtimestamp(end)))
            return list(self.events)

    stand_in = Mac()
    monkeypatch.setattr(tool, "read_events", stand_in)
    return stand_in


def call(**args):
    return json.loads(tool.handle_calendar(args))


def test_events_are_in_order_and_in_local_time(mac):
    mac.events = [
        event("Late", "2026-12-22T18:00", "2026-12-23T01:00"),
        event("Call", "2026-12-22T10:00", "2026-12-22T10:30", location="Zoom"),
        event("Trip", "2026-12-22T00:00", "2026-12-23T23:59:59", allDay=True),
        event("Holiday", "2026-12-22T00:00", "2026-12-23T00:00", allDay=True),
    ]
    events = {e["title"]: e for e in call(**{"from": "2026-12-22", "days": 1})["events"]}
    assert list(events) == ["Holiday", "Trip", "Call", "Late"]
    assert (events["Call"]["start"], events["Call"]["end"], events["Call"]["location"]) == ("2026-12-22 Tue 10:00", "10:30", "Zoom")
    assert events["Late"]["end"] == "2026-12-23 Wed 01:00"
    assert events["Trip"]["last_day"] == "2026-12-23 Wed"
    assert "last_day" not in events["Holiday"]


def test_the_range_is_whole_local_days(mac):
    call(**{"from": "2026-12-22", "days": 2})
    call(days=9999)
    assert mac.asked[0] == (datetime(2026, 12, 22), datetime(2026, 12, 24))
    assert (mac.asked[1][1] - mac.asked[1][0]).days == tool.MAX_DAYS
    assert "error" in call(**{"from": "tomorrow"})


def test_query_and_chosen_calendars(mac, monkeypatch):
    mac.events = [
        event("Встреча с Аней", "2026-12-22T10:00", "2026-12-22T11:00"),
        event("Встреча", "2026-12-22T12:00", "2026-12-22T13:00", calendar="Family"),
    ]
    assert [e["title"] for e in call(query="ВСТРЕЧА аней")["events"]] == ["Встреча с Аней"]
    monkeypatch.setattr(tool, "_calendars", lambda: ["Family"])
    assert [e["calendar"] for e in call()["events"]] == ["Family"]


def test_a_refusal_tells_where_to_allow(monkeypatch):
    monkeypatch.setattr(script.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 0, '{"status": "denied"}', ""))
    assert "Calendars" in call()["error"]


def test_the_desktop_app_runs_the_same_script():
    source = (Path(__file__).parents[3] / "apps/desktop/electron/calendar.cjs").read_text(encoding="utf-8")
    assert source.split("const READ_EVENTS = `", 1)[1].split("`", 1)[0] == script.SCRIPT.read_text(encoding="utf-8")


def test_off_until_turned_on_and_untrusted():
    from agent.tool_dispatch_helpers import _is_untrusted_tool
    from hermes_cli.tools_config import _DEFAULT_OFF_TOOLSETS, toolset_turned_on

    assert tool.TOOLSET in _DEFAULT_OFF_TOOLSETS
    assert not toolset_turned_on(tool.TOOLSET, {})
    assert toolset_turned_on(tool.TOOLSET, {"platform_toolsets": {"telegram": ["hermes-telegram", tool.TOOLSET]}})
    assert _is_untrusted_tool("calendar")


def test_scheduled_runs_that_read_the_calendar_get_nothing_dangerous(monkeypatch):
    from cron import blueprint_catalog
    from toolsets import resolve_toolset

    monkeypatch.setattr(blueprint_catalog, "_private_toolsets_on", lambda: {"apple_calendar"})
    specs = {b.key: blueprint_catalog.fill_blueprint(b, {}) for b in blueprint_catalog.CATALOG if b.own_toolsets}
    readers = [s["enabled_toolsets"] for s in specs.values() if "enabled_toolsets" in s]
    assert readers and all("apple_calendar" in toolsets for toolsets in readers)
    assert "enabled_toolsets" not in specs["important-mail"], "the calendar does not change a job that only reads mail"
    tools = {name for toolsets in readers for toolset in toolsets for name in resolve_toolset(toolset)}
    assert not tools & {"terminal", "execute_code", "write_file", "patch", "read_file", "web_extract", "browser_navigate", "send_message", "delegate_task", "memory"}


# -- adding ------------------------------------------------------------------------------------------------------------


@pytest.fixture
def adding(mac, monkeypatch):
    """The Mac takes events; ``adding.answer`` is what the user says to the question."""
    from tools import approval

    class Adding:
        answer = "accept"
        asked = []
        saved = []

    Adding.asked, Adding.saved, Adding.mac = [], [], mac
    calendars = [{"id": "h", "title": "Holidays", "default": False}, {"id": "w", "title": "Work", "default": True}]
    monkeypatch.setattr(tool, "writable_calendars", lambda: calendars)
    monkeypatch.setattr(tool, "add_event", lambda e: Adding.saved.append(e) or "id")
    monkeypatch.setattr(approval, "confirm_with_user", lambda details, question: Adding.asked.append(details) or Adding.answer)
    monkeypatch.setenv("HERMES_LANGUAGE", "ru")
    return Adding


def add(**args):
    return call(action="add", **{"title": "Врач", "start": "2026-12-24 15:00", **args})


def test_the_user_sees_everything_that_is_saved(adding):
    adding.mac.events = [event("Планёрка", "2026-12-24T15:30", "2026-12-24T16:30"), event("Обед", "2026-12-24T13:00", "2026-12-24T15:00")]
    out = add(location="ул. Мира, 5", notes="Взять полис", alert_minutes=30, repeat="weekly", repeat_until="2027-01-31")

    assert out["added"] == "Врач" and out["at_the_same_time"] == ["Планёрка 15:30–16:30"]
    [details] = adding.asked
    for part in ("Врач", "2026-12-24 (чт) 15:00–16:00", "Каждую неделю, до 2027-01-31", "ул. Мира, 5", "Календарь: Work", "за 30 мин", "Взять полис", "Планёрка 15:30–16:30"):
        assert part in details
    [saved] = adding.saved
    assert (saved["calendar_id"], saved["end"] - saved["start"], saved["all_day"], saved["alert_minutes"]) == ("w", 3600, False, 30)
    json.dumps(saved)


@pytest.mark.parametrize("answer", ["decline", "cancel", "unattended"])
def test_nothing_is_saved_without_a_yes(adding, answer):
    adding.answer = answer
    assert "error" in add() and not adding.saved


def test_whole_days(adding):
    assert add(start="2026-12-24", end="2026-12-26")["when"] == "2026-12-24 (чт) – 2026-12-26 (сб)"
    assert adding.saved[0]["all_day"] and adding.saved[0]["end"] - adding.saved[0]["start"] == 2 * 86400


def test_calendars(adding, monkeypatch):
    assert add(calendar="holidays")["calendar"] == "Holidays"
    assert "Holidays, Work" in add(calendar="Family")["error"]
    monkeypatch.setattr(tool, "_calendars", lambda: ["Holidays"])
    assert add()["calendar"] == "Holidays" and "error" in add(calendar="Work")


@pytest.mark.parametrize("args", [
    {"title": " "}, {"start": "tomorrow"}, {"end": "2026-12-24 14:00"}, {"end": "2026-12-25"}, {"repeat": "hourly"},
    {"repeat_until": "2027-01-01"}, {"repeat": "daily", "repeat_until": "2026-01-01"},
])
def test_what_makes_no_sense_is_refused_before_the_user_is_asked(adding, args):
    assert "error" in add(**args) and not adding.asked


def test_the_same_event_is_not_added_twice(adding):
    adding.mac.events = [event("врач", "2026-12-24T15:00", "2026-12-24T16:00")]
    assert "already" in add()["error"] and not adding.asked


def test_a_scheduled_run_adds_nothing_even_when_commands_are_allowed(adding, monkeypatch):
    from tools import approval

    monkeypatch.setattr(approval, "_YOLO_MODE_FROZEN", True)
    token = approval.enter_unattended_run()
    try:
        assert "Nobody is here" in add()["error"]
    finally:
        approval.leave_unattended_run(token)
    assert not adding.saved and add()["added"]
