"""Repeating cards: which rules there are, and when the next card is due."""

from __future__ import annotations

import calendar
from datetime import date, timedelta
from typing import Optional

# Rule → how far one step goes. "weekdays" is a day at a time, skipping Saturday and Sunday.
_DAYS = {"daily": 1, "weekdays": 1, "weekly": 7, "biweekly": 14}
_MONTHS = {"monthly": 1, "quarterly": 3, "yearly": 12}
RULES = (*_DAYS, *_MONTHS)


def normalize_rule(value: Optional[str]) -> Optional[str]:
    """A known rule, or None for an empty value. Raises ValueError for anything else."""
    rule = (value or "").strip().lower()
    if not rule:
        return None
    if rule not in RULES:
        raise ValueError(f"repeat must be one of {', '.join(RULES)}, got {rule!r}")
    return rule


def _add_months(day: date, months: int, day_of_month: int) -> date:
    years, month = divmod(day.month - 1 + months, 12)
    year, month = day.year + years, month + 1
    return date(year, month, min(day_of_month, calendar.monthrange(year, month)[1]))


def next_due(rule: str, due: str, today: date, day_of_month: Optional[int] = None) -> str:
    """The first date of the series after both ``due`` and ``today``, so missed ones do not pile up.

    ``day_of_month`` is the day a monthly series is really about: the 31st stays the 31st after a February.
    """
    day = date.fromisoformat(due)
    anchor = day_of_month or day.day
    while True:
        if rule in _MONTHS:
            day = _add_months(day, _MONTHS[rule], anchor)
        else:
            day += timedelta(days=_DAYS[rule])
        if day > today and not (rule == "weekdays" and day.weekday() >= 5):
            return day.isoformat()
