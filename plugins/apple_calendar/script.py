"""Runs ``read_events.js`` and ``write_event.js`` (EventKit through ``osascript``, both part of macOS) and returns the events.

The desktop app carries the same script in ``apps/desktop/electron/calendar.cjs``, because it is packaged without this
folder; a test keeps the two equal. macOS asks the user once for access, separately for the desktop app and for a
gateway that runs on its own.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any, Dict, List

SCRIPT = Path(__file__).with_name("read_events.js")
WRITE_SCRIPT = Path(__file__).with_name("write_event.js")
TIMEOUT_SECONDS = 120  # the script itself waits up to 90 s for the answer to the permission prompt


class CalendarError(ValueError):
    """A problem the model can act on; the message is shown to it."""


def _run(script: Path, *args: str) -> Dict[str, Any]:
    command = ["/usr/bin/osascript", "-l", "JavaScript", str(script), *args]
    try:
        done = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired:
        raise CalendarError("The calendar did not answer in time.") from None
    if done.returncode != 0:
        raise CalendarError(f"The calendar did not work: {done.stderr.strip()[-300:]}")
    result = json.loads(done.stdout)
    if result.get("status") == "failed":
        raise CalendarError(f"The Calendar app refused the event: {result.get('error') or 'no reason given'}")
    if result.get("status") != "ok":
        raise CalendarError(
            "macOS does not let Hermes read the calendar, or its question on the Mac's screen was not answered. Ask the "
            "user to allow full access: System Settings → Privacy & Security → Calendars → Hermes, or python when the "
            "chat comes through a messenger."
        )
    return result


def read_events(start: float, end: float) -> List[Dict[str, Any]]:
    """Events overlapping the range (Unix seconds). Cancelled and declined ones are left out."""
    return _run(SCRIPT, str(start), str(end))["events"]


def writable_calendars() -> List[Dict[str, Any]]:
    """``id``, ``title`` and ``default`` of the calendars events may be added to. Call read_events first: it asks macOS
    for access."""
    return _run(WRITE_SCRIPT, "calendars")["calendars"]


def add_event(event: Dict[str, Any]) -> str:
    """Save one event and return its id. Without asking anyone: that is the caller's part."""
    return _run(WRITE_SCRIPT, "add", json.dumps(event, ensure_ascii=False))["id"]
