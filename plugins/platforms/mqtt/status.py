"""What the gateway tells the app about each rule, and requests the app leaves for the gateway.

They are separate processes, so both go through small files in ``HERMES_HOME/mqtt``.
"""

from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List

from hermes_constants import get_hermes_home
from utils import atomic_json_write

_SHOWN_PAYLOAD = 2000
#: A request the gateway did not pick up in this time belongs to a previous life.
_REQUEST_TTL = 60


def _dir() -> Path:
    return get_hermes_home() / "mqtt"


def _read(path: Path) -> Dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def read_status() -> Dict[str, Any]:
    return _read(_dir() / "status.json")


class StatusBoard:
    """Per-rule status, written at most once per :meth:`flush` (a chatty topic must not wear the disk)."""

    def __init__(self) -> None:
        self._rules: Dict[str, Dict[str, Any]] = {k: v for k, v in read_status().items() if isinstance(v, dict)}
        self._dirty = False

    def _entry(self, rule_id: str) -> Dict[str, Any]:
        self._dirty = True
        return self._rules.setdefault(rule_id, {})

    def message(self, rule_id: str, topic: str, payload: str, skipped: str | None) -> None:
        shown = payload if len(payload) <= _SHOWN_PAYLOAD else payload[:_SHOWN_PAYLOAD] + "…"
        self._entry(rule_id)["last_message"] = {"at": time.time(), "payload": shown, "skipped": skipped, "topic": topic}

    def run(self, rule_id: str, state: str, detail: str = "") -> None:
        """``state``: running, delivered, saved, silent, paused or failed."""
        self._entry(rule_id)["last_run"] = {"at": time.time(), "detail": detail[:_SHOWN_PAYLOAD], "state": state}

    def last_state(self, rule_id: str) -> str:
        return (self._rules.get(rule_id, {}).get("last_run") or {}).get("state", "")

    def keep_only(self, rule_ids: List[str]) -> None:
        gone = set(self._rules) - set(rule_ids)
        for rule_id in gone:
            del self._rules[rule_id]
        self._dirty = self._dirty or bool(gone)

    def interrupted(self) -> None:
        """The gateway stopped during these runs."""
        for rule_id, entry in self._rules.items():
            if (entry.get("last_run") or {}).get("state") == "running":
                self.run(rule_id, "failed", "Interrupted by a gateway restart.")

    def flush(self) -> None:
        if self._dirty:
            atomic_json_write(_dir() / "status.json", self._rules, mode=0o600)
            self._dirty = False


def request_run(rule_id: str, topic: str, payload: str) -> None:
    """Ask the running gateway to treat this message as if it had just arrived for the rule."""
    folder = _dir() / "requests"
    folder.mkdir(parents=True, exist_ok=True)
    body = {"at": time.time(), "payload": payload, "rule": rule_id, "topic": topic}
    atomic_json_write(folder / f"{uuid.uuid4().hex}.json", body, mode=0o600)


def take_requests() -> List[Dict[str, Any]]:
    folder = _dir() / "requests"
    taken = []
    for path in sorted(folder.glob("*.json")) if folder.is_dir() else []:
        body = _read(path)
        path.unlink(missing_ok=True)
        if time.time() - float(body.get("at") or 0) < _REQUEST_TTL:
            taken.append(body)
    return taken
