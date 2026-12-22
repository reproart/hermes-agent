"""Task (kanban card) endpoints of the local API server.

A thin, authenticated JSON layer over the kanban dashboard plugin's own functions
(``plugins/kanban/dashboard/plugin_api.py``), so a script gets exactly the behaviour of the desktop
board: the same validation, status transitions and comments. Cards are what the desktop calls
"directions": a board is named after its profile; ``owner`` is ``"agent"`` (assigned to the
profile, so a worker picks it up) or ``"me"`` (yours; nobody runs it).

    GET   /v1/boards
    GET   /v1/tasks?board=&status=&owner=&limit=
    POST  /v1/tasks                      {title, body?, board?, owner?, priority?, due_date?, idempotency_key?}
    GET   /v1/tasks/{id}?board=
    PATCH /v1/tasks/{id}?board=          {status?, owner?, priority?, title?, body?, due_date?, summary?}
    POST  /v1/tasks/{id}/comments?board= {text, author?}

Errors use the API's usual ``{"error": {"message", "type", "code"}}`` envelope.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Callable, Dict, List, Optional

try:
    from aiohttp import web
except ImportError:  # pragma: no cover — the adapter refuses to start without aiohttp
    web = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

MAX_LIST = 200
DEFAULT_LIST = 50
OWNERS = ("me", "agent")


def _error(status: int, code: str, message: str) -> "web.Response":
    return web.json_response(
        {"error": {"message": message, "type": "invalid_request_error", "code": code}}, status=status
    )


def _kanban():
    """The dashboard plugin module (needs fastapi, which the dashboard installs)."""
    from plugins.kanban.dashboard import plugin_api

    return plugin_api


def _board_slug(request: "web.Request", body: Optional[Dict[str, Any]] = None) -> str:
    value = request.query.get("board") or (body or {}).get("board") or "default"
    return str(value).strip().lower() or "default"


def _view(task: Dict[str, Any], board: str) -> Dict[str, Any]:
    """The fields a script needs, with the owner spelled out."""
    assignee = (task.get("assignee") or "").strip()
    out = {
        "id": task.get("id"),
        "board": board,
        "title": task.get("title"),
        "body": task.get("body"),
        "status": task.get("status"),
        "owner": "agent" if assignee else "me",
        "assignee": assignee or None,
        "priority": task.get("priority"),
        "created_at": task.get("created_at"),
        "completed_at": task.get("completed_at"),
        "chat_session_id": task.get("chat_session_id"),
        "reminder_at": task.get("reminder_at"),
        "due_date": task.get("due_date"),
    }
    return out


async def _run(call: Callable[[], Any]) -> Any:
    """Run a blocking kanban call off the event loop; map the plugin's HTTP errors to ours."""
    loop = asyncio.get_running_loop()
    try:
        return await loop.run_in_executor(None, call)
    except Exception as exc:  # noqa: BLE001
        status = getattr(exc, "status_code", None)
        detail = getattr(exc, "detail", None)
        if isinstance(status, int) and 400 <= status < 500:
            code = {400: "bad_request", 404: "not_found", 409: "conflict"}.get(status, "bad_request")
            raise _ApiError(status, code, str(detail or exc)) from exc
        logger.warning("task API call failed", exc_info=True)
        raise _ApiError(500, "internal_error", "The task operation failed.") from exc


class _ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def register_task_routes(app: "web.Application", adapter: Any) -> None:
    """Add the task endpoints to *app*; every handler checks the adapter's bearer key first."""

    def guarded(handler):
        async def wrapper(request: "web.Request") -> "web.Response":
            denied = adapter._check_auth(request)
            if denied is not None:
                return denied
            try:
                import fastapi  # noqa: F401  (the kanban plugin module imports it)
            except ImportError:
                return _error(501, "not_available", "The task API needs the dashboard dependencies (fastapi).")
            try:
                return await handler(request)
            except _ApiError as exc:
                return _error(exc.status, exc.code, exc.message)

        return wrapper

    async def read_json(request: "web.Request") -> Dict[str, Any]:
        try:
            data = await request.json()
        except Exception:  # noqa: BLE001
            raise _ApiError(400, "bad_json", "The body must be a JSON object.")
        if not isinstance(data, dict):
            raise _ApiError(400, "bad_json", "The body must be a JSON object.")
        return data

    async def list_boards(request: "web.Request") -> "web.Response":
        result = await _run(lambda: _kanban().list_boards(include_archived=False))
        return web.json_response(result)

    async def list_tasks(request: "web.Request") -> "web.Response":
        board = _board_slug(request)
        status = (request.query.get("status") or "").strip().lower()
        owner = (request.query.get("owner") or "").strip().lower()
        if owner and owner not in OWNERS:
            raise _ApiError(400, "bad_request", 'owner must be "me" or "agent".')
        try:
            limit = max(1, min(int(request.query.get("limit") or DEFAULT_LIST), MAX_LIST))
        except ValueError:
            raise _ApiError(400, "bad_request", "limit must be a number.")

        def call():
            return _kanban().get_board(
                tenant=None, include_archived=False, board=board, workflow_template_id=None, current_step_key=None
            )

        data = await _run(call)
        tasks: List[Dict[str, Any]] = []
        for column in data.get("columns", []):
            for task in column.get("tasks", []):
                view = _view(task, board)
                if status and view["status"] != status:
                    continue
                if owner and view["owner"] != owner:
                    continue
                tasks.append(view)
        return web.json_response({"board": board, "count": len(tasks), "tasks": tasks[:limit]})

    async def create_task(request: "web.Request") -> "web.Response":
        body = await read_json(request)
        title = str(body.get("title") or "").strip()
        if not title:
            raise _ApiError(400, "bad_request", "title is required.")
        owner = str(body.get("owner") or "me").lower()
        if owner not in OWNERS:
            raise _ApiError(400, "bad_request", 'owner must be "me" or "agent".')
        board = _board_slug(request, body)
        assignee = (str(body["assignee"]).strip() or None) if body.get("assignee") else None
        if owner == "agent" and not assignee:
            assignee = board  # the board's own profile is the agent that works on it
        try:
            priority = int(body.get("priority") or 0)
        except (TypeError, ValueError):
            raise _ApiError(400, "bad_request", "priority must be a number.")

        def call():
            api = _kanban()
            payload = api.CreateTaskBody(
                title=title,
                body=(str(body["body"]) if body.get("body") else None),
                assignee=assignee,
                priority=priority,
                due_date=(str(body["due_date"]) if body.get("due_date") else None),
                idempotency_key=(str(body["idempotency_key"]) if body.get("idempotency_key") else None),
            )
            return api.create_task(payload, board=board)

        result = await _run(call)
        out = {"task": _view(result.get("task") or {}, board)}
        if result.get("warning"):
            out["warning"] = result["warning"]
        return web.json_response(out, status=201)

    async def get_task(request: "web.Request") -> "web.Response":
        board = _board_slug(request)
        task_id = request.match_info["task_id"]
        result = await _run(lambda: _kanban().get_task(task_id, board=board, run_state_type=None, run_state_name=None))
        task = result.get("task") or {}
        out = {"task": _view(task, board), "comments": result.get("comments", [])}
        return web.json_response(out)

    async def update_task(request: "web.Request") -> "web.Response":
        body = await read_json(request)
        board = _board_slug(request, body)
        task_id = request.match_info["task_id"]
        fields: Dict[str, Any] = {}
        for key in ("status", "title", "body", "summary"):
            if key in body:
                fields[key] = body[key]
        if "priority" in body:
            try:
                fields["priority"] = int(body["priority"])
            except (TypeError, ValueError):
                raise _ApiError(400, "bad_request", "priority must be a number.")
        if "due_date" in body:
            fields["due_date"] = str(body["due_date"] or "")  # null or "" clears it
        if "owner" in body:
            owner = str(body["owner"]).lower()
            if owner not in OWNERS:
                raise _ApiError(400, "bad_request", 'owner must be "me" or "agent".')
            fields["assignee"] = board if owner == "agent" else ""
        if not fields:
            raise _ApiError(400, "bad_request", "Nothing to change.")

        def call():
            api = _kanban()
            return api.update_task(task_id, api.UpdateTaskBody(**fields), board=board)

        result = await _run(call)
        task = (result or {}).get("task") if isinstance(result, dict) else None
        if task is None:
            fresh = await _run(lambda: _kanban().get_task(task_id, board=board, run_state_type=None, run_state_name=None))
            task = fresh.get("task") or {}
        return web.json_response({"task": _view(task, board)})

    async def add_comment(request: "web.Request") -> "web.Response":
        body = await read_json(request)
        text = str(body.get("text") or body.get("body") or "").strip()
        if not text:
            raise _ApiError(400, "bad_request", "text is required.")
        board = _board_slug(request, body)
        task_id = request.match_info["task_id"]
        author = str(body.get("author") or "api")[:64]

        def call():
            api = _kanban()
            return api.add_comment(task_id, api.CommentBody(body=text, author=author), board=board)

        await _run(call)
        return web.json_response({"ok": True, "task_id": task_id}, status=201)

    app.router.add_get("/v1/boards", guarded(list_boards))
    app.router.add_get("/v1/tasks", guarded(list_tasks))
    app.router.add_post("/v1/tasks", guarded(create_task))
    app.router.add_get("/v1/tasks/{task_id}", guarded(get_task))
    app.router.add_patch("/v1/tasks/{task_id}", guarded(update_task))
    app.router.add_post("/v1/tasks/{task_id}/comments", guarded(add_comment))
