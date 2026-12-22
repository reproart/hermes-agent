"""The Mac's calendar for the agent — bundled plugin with one opt-in, read-only ``calendar`` tool, on macOS only.

Off until the user turns the toolset on (Skills & Tools, or ``hermes tools``).
"""

from __future__ import annotations

import sys


def register(ctx) -> None:
    if sys.platform != "darwin":
        return
    from .tool import CALENDAR_SCHEMA, check_calendar, handle_calendar

    ctx.register_tool(
        name="calendar", toolset="apple_calendar", schema=CALENDAR_SCHEMA, handler=handle_calendar, check_fn=check_calendar, emoji="📅"
    )
