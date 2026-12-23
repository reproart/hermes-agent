"""What each source of model calls costs, and the daily limit for runs nobody is waiting for.

The limit (``cron.daily_budget_usd``) covers runs Hermes starts by itself: scheduled jobs and rules that react to
events. It is checked before a run starts, so a run already going is finished and its result is not lost. Chats, script
jobs without an agent and jobs the user starts by hand are never held back.

Costs are the estimates stored with each session. A model without a known price adds nothing to them, so ``status``
counts such runs separately instead of pretending they were free.
"""

from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime, time as clock, timedelta
from typing import Any, Dict, List, Optional, Tuple

from hermes_constants import get_hermes_home
from hermes_time import now as _now

logger = logging.getLogger(__name__)

_RUN_ID = re.compile(r"^cron_(.+)_\d{8}_\d{6}$")
_COLUMNS = """id, source, parent_session_id, title, estimated_cost_usd AS cost, cost_status, api_call_count AS calls,
    COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(cache_read_tokens, 0)
    + COALESCE(cache_write_tokens, 0) AS tokens"""
_notice_lock = threading.Lock()


class BudgetReached(Exception):
    """Raised instead of starting a run once today's limit is spent."""

    def __init__(self, spent: float, limit: float, resumes_at: datetime):
        super().__init__(f"daily limit for background runs reached: ${spent:.2f} of ${limit:.2f}")
        self.spent, self.limit, self.resumes_at = spent, limit, resumes_at

    def text(self, job_name: str) -> str:
        from agent.i18n import t

        return t("cron.budget_reached", name=job_name, spent=f"{self.spent:.2f}", limit=f"{self.limit:.2f}")


def parse_limit(value: Any) -> Optional[float]:
    """A positive number of dollars, or None for no limit. Raises ValueError for anything else."""
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise ValueError("The limit must be a number of dollars.")
    try:
        limit = float(value)
    except (TypeError, ValueError):
        raise ValueError("The limit must be a number of dollars.") from None
    if not 0 <= limit < float("inf"):
        raise ValueError("The limit must be a positive number of dollars.")
    return limit or None


def daily_limit() -> Optional[float]:
    from hermes_cli.config import load_config

    value = ((load_config() or {}).get("cron") or {}).get("daily_budget_usd")
    try:
        return parse_limit(value)
    except ValueError:
        logger.warning("cron.daily_budget_usd is not a number of dollars: %r. No limit is applied.", value)
        return None


def _midnight(days: int = 0) -> datetime:
    now = _now()
    return datetime.combine(now.date() + timedelta(days=days), clock(), tzinfo=now.tzinfo)


def _root(db, row: Dict[str, Any], rows: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """The session a chain of subagents and compressed continuations started from."""
    seen = {row["id"]}
    while (parent_id := row["parent_session_id"]) and parent_id not in seen:
        seen.add(parent_id)
        if parent_id not in rows:
            found = db._conn.execute(f"SELECT {_COLUMNS} FROM sessions WHERE id = ?", (parent_id,)).fetchone()
            if found is None:
                break
            rows[parent_id] = dict(found)
        row = rows[parent_id]
    return row


def _is_card_worker(db, session_id: str) -> bool:
    return db._conn.execute(
        "SELECT 1 FROM messages WHERE session_id = ? AND role = 'user' AND content LIKE 'work kanban task %' LIMIT 1",
        (session_id,),
    ).fetchone() is not None


def _source_of(db, root: Dict[str, Any], job_names: Dict[str, str]) -> Tuple[str, str]:
    """``(kind, name)``: an automation by its name, the agent's cards, or a chat by where it was held."""
    source = root["source"] or "cli"
    if source == "cron":
        match = _RUN_ID.match(root["id"])
        job_id = match.group(1) if match else root["id"]
        # Runs are titled "<job name> · <time>"; that outlives a deleted job and names event rules.
        return "automation", job_names.get(job_id) or (root["title"] or "").rpartition(" · ")[0] or job_id
    if source == "cli" and _is_card_worker(db, root["id"]):
        return "cards", ""
    return "chat", source


def usage_by_source(db, since: float, job_names: Optional[Dict[str, str]] = None) -> List[Dict[str, Any]]:
    """Cost per source for sessions started after ``since``, the most expensive first."""
    own = [dict(r) for r in db._conn.execute(f"SELECT {_COLUMNS} FROM sessions WHERE started_at >= ?", (since,))]
    rows = {row["id"]: row for row in own}
    totals: Dict[Tuple[str, str], Dict[str, Any]] = {}
    sources: Dict[str, Tuple[str, str]] = {}
    for row in own:
        if not row["tokens"] and not row["calls"]:
            continue
        root = _root(db, row, rows)
        if root["id"] not in sources:
            sources[root["id"]] = _source_of(db, root, job_names or {})
        kind, name = sources[root["id"]]
        entry = totals.setdefault(
            (kind, name), {"cost": 0.0, "kind": kind, "name": name, "runs": 0, "tokens": 0, "unpriced_runs": 0}
        )
        entry["cost"] += float(row["cost"] or 0)
        entry["tokens"] += int(row["tokens"])
        entry["runs"] += row is root
        entry["unpriced_runs"] += (row["cost_status"] or "unknown") == "unknown"
    return sorted(totals.values(), key=lambda e: (-e["cost"], -e["tokens"], e["name"]))


def status(db) -> Dict[str, Any]:
    """Today's background spending against the limit."""
    background = [e for e in usage_by_source(db, _midnight().timestamp()) if e["kind"] == "automation"]
    limit, spent = daily_limit(), sum(e["cost"] for e in background)
    return {
        "limit_usd": limit,
        "reached": limit is not None and spent >= limit,
        "spent_usd": spent,
        "unpriced_runs": sum(e["unpriced_runs"] for e in background),
    }


def check(job: Dict[str, Any]) -> None:
    """Raise :class:`BudgetReached` when ``job`` must wait until tomorrow."""
    if job.get("on_request") or daily_limit() is None:
        return
    try:
        from hermes_state import SessionDB

        db = SessionDB()
        try:
            today = status(db)
        finally:
            db.close()
    except Exception as exc:
        # A busy database must not silently switch every automation off.
        logger.warning("Could not check the daily limit for background runs: %s", exc)
        return
    if today["reached"]:
        raise BudgetReached(today["spent_usd"], today["limit_usd"], _midnight(1))


def first_notice_today() -> bool:
    """True once a day: one message about the pause is enough, however many runs it holds back."""
    from utils import atomic_json_write

    path = get_hermes_home() / "cron" / "budget_notice.json"
    today = _now().date().isoformat()
    with _notice_lock:
        try:
            if json.loads(path.read_text(encoding="utf-8")).get("date") == today:
                return False
        except (OSError, ValueError, AttributeError):
            pass
        path.parent.mkdir(parents=True, exist_ok=True)
        atomic_json_write(path, {"date": today})
        return True
