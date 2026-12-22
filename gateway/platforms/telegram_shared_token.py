"""Notices that another program keeps using the same Telegram bot token.

Telegram gives each message to whichever program asks first, so two programs
answer in turns.  One conflict is normal while a gateway restarts; conflicts
that keep coming back after polling resumed mean a second program is running.
"""

from __future__ import annotations

import asyncio
import time
from typing import Callable, List, Optional

ERROR_CODE = "telegram_token_shared"
MESSAGE = (
    "Another program is using this bot's token, so it receives and answers some of "
    "your messages instead of Hermes. Stop that program, or get a new token from "
    "@BotFather (/revoke) and save it only here."
)

_CONFLICTS_TO_WARN = 3
_QUIET_SECONDS = 15 * 60


class SharedTokenWatch:
    """Calls *on_change(True)* when the token looks shared and *on_change(False)* after a quiet spell."""

    def __init__(self, on_change: Callable[[bool], None]) -> None:
        self._on_change = on_change
        self._conflicts: List[float] = []
        self._timer: Optional[asyncio.TimerHandle] = None
        self.shared = False

    def conflict(self) -> None:
        now = time.monotonic()
        self._conflicts = [at for at in self._conflicts if now - at < _QUIET_SECONDS] + [now]
        self.stop()
        self._timer = asyncio.get_running_loop().call_later(_QUIET_SECONDS, self._quiet)
        if len(self._conflicts) >= _CONFLICTS_TO_WARN and not self.shared:
            self.shared = True
            self._on_change(True)

    def stop(self) -> None:
        if self._timer:
            self._timer.cancel()
            self._timer = None

    def _quiet(self) -> None:
        self._timer = None
        self._conflicts.clear()
        if self.shared:
            self.shared = False
            self._on_change(False)
