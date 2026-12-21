"""Developer view of what really went to the model — bundled, auto-loaded, off by default.

When ``local_api.debug_endpoint`` is true the plugin subscribes to ``pre_api_request`` and keeps
the last few requests of this process (the gateway: API, Telegram, cron…) **in memory only**: the
full messages with the per-request additions, and the tool schemas. ``GET /v1/debug/last-request``
of the Local API reads them (see ``gateway/platforms/api_debug.py``).

The hook is registered only when the setting is on, so the sanitising copy the agent makes for hook
subscribers is not paid on every request while it is off; changing the setting takes effect when
the gateway restarts, like the other Local API settings.
"""

from __future__ import annotations

import collections
import threading
import time
from typing import Any, Deque, Dict, List

MAX_KEPT = 10

_lock = threading.Lock()
_requests: Deque[Dict[str, Any]] = collections.deque(maxlen=MAX_KEPT)
_active = False


def debug_enabled() -> bool:
    try:
        from hermes_cli.config import load_config

        return bool((load_config().get("local_api") or {}).get("debug_endpoint", False))
    except Exception:  # noqa: BLE001
        return False


def is_active() -> bool:
    """True when this process is recording (the setting was on when plugins loaded)."""
    return _active


def record(**kwargs: Any) -> None:
    """``pre_api_request`` callback: remember the request. Never raises into the agent loop."""
    try:
        entry = {
            "at": time.time(),
            "api_request_id": kwargs.get("api_request_id"),
            "session_id": kwargs.get("session_id"),
            "platform": kwargs.get("platform"),
            "model": kwargs.get("model"),
            "provider": kwargs.get("provider"),
            "api_mode": kwargs.get("api_mode"),
            "api_call_count": kwargs.get("api_call_count"),
            "message_count": kwargs.get("message_count"),
            "tool_count": kwargs.get("tool_count"),
            "approx_input_tokens": kwargs.get("approx_input_tokens"),
            "request_char_count": kwargs.get("request_char_count"),
            "request": kwargs.get("request"),
        }
        with _lock:
            _requests.append(entry)
    except Exception:  # noqa: BLE001
        pass


def latest(n: int = 1) -> List[Dict[str, Any]]:
    """The last *n* recorded requests, newest first."""
    with _lock:
        return list(_requests)[::-1][: max(1, n)]


def clear() -> int:
    with _lock:
        count = len(_requests)
        _requests.clear()
        return count


def register(ctx) -> None:
    global _active
    _active = debug_enabled()
    if _active:
        ctx.register_hook("pre_api_request", record)
