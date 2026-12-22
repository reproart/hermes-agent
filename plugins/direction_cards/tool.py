"""The ``cards`` tool: one compact tool over the direction's board, for ordinary chats.

The ``kanban_*`` tools are for dispatcher workers and orchestrators (nine schemas, off in chats). This one goes
through the dashboard plugin's own functions, like the Local API, so a card behaves exactly as on the desktop board.

A chat opened from a card is linked to it (``tasks.chat_session_id``), so ``card_id`` may be left out there. Context
compression continues a chat under a new session id; the link is therefore looked up through the session's ancestors.

The main profile is where the user looks at everything (the review chat, scheduled briefings), so there ``list`` and
``show`` cover every direction. Changing a card stays with its own direction.
"""

from __future__ import annotations

import logging
import os
import sqlite3
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from hermes_cli.kanban_repeat import RULES
from tools.registry import tool_error, tool_result

logger = logging.getLogger(__name__)

MAX_LIST = 50
MAX_BODY_CHARS = 8000
MAX_COMMENTS = 20
AUTHOR = "agent"
CLOSED = ("done", "archived")

CARDS_SCHEMA = {
    "name": "cards",
    "description": (
        "The user's task board for this direction (what they call cards, tasks or the board). A chat may belong to "
        "one card: its first message then ends with \"Card: <id>\", and card_id can be omitted for that card. "
        "list: open cards; in the main profile those of every direction, each with its direction. show: description, comments and files of a card; do this first when working on one. "
        "create: a new card (title). update: change title, body, due, repeat or owner. comment: record a result, decision or link "
        "on the card (text). done: close the card with a short summary of the outcome (text), only once the user "
        "confirms or asked you to finish it. reopen: undo done. "
        "Do not create or change cards the user did not ask about."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["list", "show", "create", "update", "comment", "done", "reopen"]},
            "card_id": {"type": "string", "description": "Card id (default: this chat's card)."},
            "title": {"type": "string"},
            "body": {"type": "string", "description": "Card description (create, update)."},
            "text": {"type": "string", "description": "The comment, or the summary for done."},
            "due": {"type": "string", "description": "Deadline YYYY-MM-DD (create, update; empty string removes it)."},
            "repeat": {
                "type": "string",
                "enum": [*RULES, "never"],
                "description": "create, update: a repeating card. Closing it creates the next one, due on its next date.",
            },
            "owner": {
                "type": "string",
                "enum": ["me", "agent"],
                "description": "me = the user (default). agent = a background agent starts on it by itself; only when the user asks for that.",
            },
            "include_done": {"type": "boolean", "description": "list: also closed cards."},
        },
        "required": ["action"],
    },
}


class CardError(ValueError):
    """A problem the model can act on; the message is shown to it."""


def _board() -> str:
    from hermes_cli.profiles import get_active_profile_name

    return get_active_profile_name().lower()


def _boards(own: str) -> List[str]:
    """The boards this profile may read: its own, and for the main profile every direction's."""
    from hermes_cli import kanban_db

    if own != kanban_db.DEFAULT_BOARD:
        return [own]
    slugs = [str(entry["slug"]) for entry in kanban_db.list_boards(include_archived=False)]
    return [slug for slug in slugs if kanban_db.kanban_db_path(board=slug).exists()]


def _has_card(path: Path, where: str, *params: str) -> bool:
    if not path.exists():
        return False
    conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=2)
    try:
        return conn.execute(f"SELECT 1 FROM tasks WHERE {where} LIMIT 1", params).fetchone() is not None
    finally:
        conn.close()


def _board_of(card_id: str, own: str) -> str:
    """The readable board that holds the card; the own one when none does, so that its refusal is what the model sees."""
    from hermes_cli import kanban_db

    boards = sorted(_boards(own), key=lambda slug: slug != own)
    return next((b for b in boards if _has_card(kanban_db.kanban_db_path(board=b), "id = ?", card_id)), own)


def check_cards() -> bool:
    """True when a board this profile reads has a card. Read-only, cheap, never raises.

    Never for a dispatcher worker: it has its own ``kanban_*`` tools, scoped to its one task.
    """
    if os.environ.get("HERMES_KANBAN_TASK"):
        return False
    try:
        from hermes_cli import kanban_db

        return any(_has_card(kanban_db.kanban_db_path(board=b), "status != 'archived'") for b in _boards(_board()))
    except Exception:  # noqa: BLE001 — availability checks must never raise
        return False


def _session_lineage(session_id: str) -> List[str]:
    """The session and everything it was continued from, newest first."""
    ids = [session_id]
    try:
        from hermes_state import SessionDB

        db = SessionDB()
        try:
            while len(ids) < 100:
                parent = (db.get_session(ids[-1]) or {}).get("parent_session_id")
                if not parent or parent in ids:
                    break
                ids.append(parent)
        finally:
            db.close()
    except Exception:  # noqa: BLE001 — without the lineage the direct link still works
        logger.debug("could not read the session lineage", exc_info=True)
    return ids


def _linked_card(board: str, session_id: Optional[str]) -> Optional[str]:
    if not session_id:
        return None
    from hermes_cli import kanban_db

    with kanban_db.connect_closing(board=board) as conn:
        for sid in _session_lineage(session_id):
            row = conn.execute(
                "SELECT id FROM tasks WHERE chat_session_id = ? AND status != 'archived' LIMIT 1", (sid,)
            ).fetchone()
            if row:
                return row["id"]
    return None


def _closed_at(task: Dict[str, Any]) -> bool:
    return task.get("status") in CLOSED and bool(task.get("completed_at"))


def _view(task: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": task.get("id"),
        "title": task.get("title"),
        "status": task.get("status"),
        "owner": "agent" if (task.get("assignee") or "").strip() else "me",
        **({"due": task["due_date"]} if task.get("due_date") else {}),
        **({"repeat": task["repeat"]} if task.get("repeat") else {}),
        **({"closed": time.strftime("%Y-%m-%d", time.localtime(task["completed_at"]))} if _closed_at(task) else {}),
    }


def _clip(text: Optional[str]) -> Optional[str]:
    return text[:MAX_BODY_CHARS] + "…" if text and len(text) > MAX_BODY_CHARS else text


def _get(api: Any, board: str, card_id: str) -> Dict[str, Any]:
    return api.get_task(card_id, board=board, run_state_type=None, run_state_name=None)


def _show(api: Any, board: str, card_id: str, this_chat: bool) -> Dict[str, Any]:
    found = _get(api, board, card_id)
    task = found["task"]
    comments = found.get("comments") or []
    out = {
        **_view(task),
        "this_chat": this_chat,
        "body": _clip(task.get("body")),
        "result": _clip(task.get("latest_summary") or task.get("result")),
        "comments": [{"author": c["author"], "text": _clip(c["body"])} for c in comments[-MAX_COMMENTS:]],
        "files": [a["stored_path"] for a in found.get("attachments") or []],
    }
    if len(comments) > MAX_COMMENTS:
        out["note"] = f"Showing the last {MAX_COMMENTS} of {len(comments)} comments."
    return out


def _tasks(api: Any, board: str) -> List[Dict[str, Any]]:
    data = api.get_board(
        tenant=None, include_archived=False, board=board, workflow_template_id=None, current_step_key=None
    )
    return [task for column in data.get("columns", []) for task in column.get("tasks", [])]


def _list(api: Any, board: str, include_done: bool, linked: Optional[str]) -> Dict[str, Any]:
    boards = _boards(board)
    everywhere = boards not in ([], [board])
    tasks = [{**task, "direction": b} for b in boards for task in _tasks(api, b)]
    if not include_done:
        tasks = [task for task in tasks if task.get("status") not in CLOSED]
    # Only the first MAX_LIST are shown: open before closed, then what is due soonest, or was closed last.
    tasks.sort(
        key=lambda task: (
            task.get("status") in CLOSED,
            -(task.get("completed_at") or 0) if task.get("status") in CLOSED else 0,
            task.get("due_date") or "~",
            -(task.get("priority") or 0),
        )
    )
    # The date lets the model tell what is overdue: a long chat only knows the day it started.
    today = time.strftime("%Y-%m-%d")
    out: Dict[str, Any] = {"board": board, "today": today, "total": len(tasks)}
    out["cards"] = [{**_view(task), **({"direction": task["direction"]} if everywhere else {})} for task in tasks[:MAX_LIST]]
    if linked:
        out["this_chat_card"] = linked
    return out


def _run(args: Dict[str, Any], session_id: Optional[str]) -> Dict[str, Any]:
    from plugins.kanban.dashboard import plugin_api as api

    action = str(args.get("action") or "").strip().lower()
    text = str(args.get("text") or "").strip()
    title = str(args.get("title") or "").strip()
    owner = str(args.get("owner") or "").strip().lower()
    if owner not in ("", "me", "agent"):
        raise CardError('owner must be "me" or "agent".')
    repeat = "" if args.get("repeat") == "never" else args.get("repeat")
    board = _board()

    if action == "create":
        if not title:
            raise CardError("title is required for create.")
        payload = api.CreateTaskBody(
            title=title,
            body=args.get("body") or None,
            assignee=board if owner == "agent" else None,
            due_date=args.get("due") or None,
            repeat=repeat or None,
        )
        created = api.create_task(payload, board=board)
        out = {"created": _view(created.get("task") or {})}
        if created.get("warning"):
            out["warning"] = created["warning"]
        return out

    linked = _linked_card(board, session_id)
    if action == "list":
        return _list(api, board, bool(args.get("include_done")), linked)
    if action not in ("show", "update", "comment", "done", "reopen"):
        raise CardError(f"Unknown action {action!r}.")

    card_id = str(args.get("card_id") or "").strip() or linked
    if not card_id:
        raise CardError("This chat does not belong to a card. Pass card_id (find it with action=list).")
    home = _board_of(card_id, board)
    if action == "show":
        return {**_show(api, home, card_id, card_id == linked), **({"direction": home} if home != board else {})}
    if home != board:
        raise CardError(f"This card belongs to the direction {home!r}. It can be changed in a chat of that direction.")

    task = _get(api, board, card_id)["task"]
    if action == "comment":
        if not text:
            raise CardError("text is required for comment.")
        api.add_comment(card_id, api.CommentBody(body=text, author=AUTHOR), board=board)
        return {"commented": _view(task)}

    # A background agent holds the card: closing or reassigning it here would cut that run off.
    if task.get("status") == "running":
        raise CardError("A background agent is working on this card right now; leave a comment instead, or ask the user.")

    fields: Dict[str, Any] = {}
    if action == "done":
        if task.get("status") in CLOSED:
            raise CardError(f"The card is already {task['status']}.")
        fields = {"status": "done", "summary": text or None}
    elif action == "reopen":
        if task.get("status") != "done":
            raise CardError(f"The card is not closed (status: {task.get('status')}).")
        fields = {"status": "todo"}
    else:
        if title:
            fields["title"] = title
        if args.get("body") is not None:
            fields["body"] = str(args["body"])
        if args.get("due") is not None:
            fields["due_date"] = str(args["due"])
        if repeat is not None:
            fields["repeat"] = str(repeat)
        if owner:
            fields["assignee"] = board if owner == "agent" else ""
            if owner == "agent" and task.get("status") not in ("ready", *CLOSED):
                fields["status"] = "ready"  # what the desktop's Me/Agent switch does
        if not fields:
            raise CardError("Nothing to change: pass title, body, due, repeat or owner.")
    updated = api.update_task(card_id, api.UpdateTaskBody(**fields), board=board)
    return {"updated": _view(updated.get("task") or {})}


def handle_cards(args: Dict[str, Any], **kwargs: Any) -> str:
    try:
        return tool_result(_run(args or {}, kwargs.get("session_id")))
    except CardError as exc:
        return tool_error(str(exc))
    except Exception as exc:  # noqa: BLE001
        status = getattr(exc, "status_code", None)  # the board's own refusals (404, 409, ...)
        if isinstance(status, int) and 400 <= status < 500:
            return tool_error(str(getattr(exc, "detail", exc)))
        logger.warning("cards tool failed", exc_info=True)
        return tool_error(f"cards failed: {exc}")
