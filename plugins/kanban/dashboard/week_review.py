"""What a weekly review needs beyond the boards themselves: what was finished in a period, how many cards
were added, and when each open card last moved. Every board is covered."""

from __future__ import annotations

import logging
from contextlib import closing
from typing import Any, Dict

from hermes_cli import kanban_db

log = logging.getLogger(__name__)

RESULT_CHARS = 300

# Dragging one card renumbers its neighbours, and "promoted" is the board's own bookkeeping: neither is work.
# Nor is archiving a card and taking that back (the "status" event right after "archived").
_NOT_WORK = ("reprioritized", "promoted", "archived")

# A finished card that was then archived still counts; one that was reopened first and dropped does not.
_DONE_SQL = """
SELECT t.id, t.title, t.assignee, t.completed_at, t.chat_session_id, t.status,
       COALESCE((SELECT r.summary FROM task_runs r WHERE r.task_id = t.id AND r.summary IS NOT NULL
                 AND r.outcome = 'completed' ORDER BY r.id DESC LIMIT 1), t.result, '') AS result
  FROM tasks t
 WHERE t.completed_at >= ? AND t.completed_at < ?
   AND (t.status = 'done' OR (t.status = 'archived' AND NOT EXISTS (
        SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.kind = 'status'
           AND e.id > COALESCE((SELECT MAX(c.id) FROM task_events c WHERE c.task_id = t.id AND c.kind = 'completed'), 0))))
"""

_ACTIVITY_SQL = f"""
SELECT t.id, MAX(t.created_at, COALESCE((
       SELECT MAX(e.created_at) FROM task_events e
        WHERE e.task_id = t.id AND e.kind NOT IN ({",".join("?" * len(_NOT_WORK))})
          AND NOT (e.kind = 'status' AND 'archived' = (
              SELECT p.kind FROM task_events p WHERE p.task_id = e.task_id AND p.id < e.id ORDER BY p.id DESC LIMIT 1))), 0)) AS at
  FROM tasks t WHERE t.status NOT IN ('done', 'archived')
"""


def week_review(since: int, until: int) -> Dict[str, Any]:
    """Cards finished in [since, until) newest first, the number added, and ``activity``:
    board -> open card id -> when it last moved (epoch seconds)."""
    done, added, activity = [], 0, {}
    for board in kanban_db.list_boards(include_archived=False):
        slug = board["slug"]
        try:
            with closing(kanban_db.connect(board=slug)) as conn:
                finished = [dict(row) for row in conn.execute(_DONE_SQL, (since, until))]
                new = conn.execute(
                    "SELECT COUNT(*) FROM tasks WHERE created_at >= ? AND created_at < ?", (since, until)
                ).fetchone()[0]
                moved = {row["id"]: row["at"] for row in conn.execute(_ACTIVITY_SQL, _NOT_WORK)}
        except Exception:  # noqa: BLE001 — one unreadable board must not hide the others
            log.warning("week review: board %s skipped", slug, exc_info=True)
            continue
        for card in finished:
            text = " ".join(card["result"].split())
            card["result"] = text if len(text) <= RESULT_CHARS else text[:RESULT_CHARS].rstrip() + "…"
            card["board"] = slug
        done.extend(finished)
        added += new
        activity[slug] = moved
    done.sort(key=lambda card: -card["completed_at"])
    return {"done": done, "added": added, "activity": activity}
