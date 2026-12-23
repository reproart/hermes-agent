"""How often the expert was asked: at most a few times for one answer, and so many times in 24 hours."""

from __future__ import annotations

import json
import threading
import time
from typing import Dict, List

from hermes_constants import get_hermes_home
from utils import atomic_json_write

PER_ANSWER = 3
_DAY = 24 * 60 * 60
_lock = threading.Lock()
_this_answer: Dict[str, int] = {}


class TooMany(Exception):
    pass


def _file():
    return get_hermes_home() / "expert_calls.json"


def _recent() -> List[float]:
    try:
        times = json.loads(_file().read_text(encoding="utf-8"))
        return [float(t) for t in times if float(t) > time.time() - _DAY]
    except (OSError, ValueError, TypeError):
        return []


def today() -> int:
    with _lock:
        return len(_recent())


def new_answer(session_id: str) -> None:
    with _lock:
        _this_answer.pop(session_id, None)


def take(session_id: str, per_day: int) -> float:
    """Count a call before it is made; returns its mark for ``give_back``."""
    with _lock:
        if _this_answer.get(session_id, 0) >= PER_ANSWER:
            raise TooMany(f"The expert can be asked at most {PER_ANSWER} times for one answer. Go on with what you have.")
        recent = _recent()
        if per_day > 0 and len(recent) >= per_day:
            raise TooMany(
                f"The limit of {per_day} questions to the expert in 24 hours is reached. Tell the user; it can be changed "
                "in Settings -> Model."
            )
        mark = time.time()
        atomic_json_write(_file(), [*recent, mark])
        _this_answer[session_id] = _this_answer.get(session_id, 0) + 1
        return mark


def give_back(mark: float) -> None:
    """The expert did not answer: the day is not charged. The answer is, so that a dead expert is not asked forever."""
    with _lock:
        atomic_json_write(_file(), [t for t in _recent() if t != mark])
