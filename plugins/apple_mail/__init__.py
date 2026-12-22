"""Apple Mail for the agent — bundled plugin with one opt-in ``mail`` tool, on macOS only.

Off until the user turns the toolset on (Skills & Tools, or ``hermes tools``). It reads the inbox and saves drafts;
there is deliberately no way to send.
"""

from __future__ import annotations

import sys


def register(ctx) -> None:
    if sys.platform != "darwin":
        return
    from .tool import MAIL_SCHEMA, check_mail, handle_mail

    ctx.register_tool(name="mail", toolset="apple_mail", schema=MAIL_SCHEMA, handler=handle_mail, check_fn=check_mail, emoji="✉️")
