"""Runs ``read_events.js`` (EventKit through ``osascript``, both part of macOS) and returns the events.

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
TIMEOUT_SECONDS = 120  # the script itself waits up to 90 s for the answer to the permission prompt


class CalendarError(ValueError):
    """A problem the model can act on; the message is shown to it."""


def read_events(start: float, end: float) -> List[Dict[str, Any]]:
    """Events overlapping the range (Unix seconds). Cancelled and declined ones are left out."""
    command = ["/usr/bin/osascript", "-l", "JavaScript", str(SCRIPT), str(start), str(end)]
    try:
        done = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired:
        raise CalendarError("The calendar did not answer in time.") from None
    if done.returncode != 0:
        raise CalendarError(f"The calendar could not be read: {done.stderr.strip()[-300:]}")
    result = json.loads(done.stdout)
    if result.get("status") != "ok":
        raise CalendarError(
            "macOS does not let Hermes read the calendar, or its question on the Mac's screen was not answered. Ask the "
            "user to allow full access: System Settings → Privacy & Security → Calendars → Hermes, or python when the "
            "chat comes through a messenger."
        )
    return result["events"]
