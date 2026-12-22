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
