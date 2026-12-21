"""Developer endpoint of the local API: what really went to the model.

    GET    /v1/debug/last-request?n=1&view=full|summary
    DELETE /v1/debug/requests

Off unless ``local_api.debug_endpoint`` is true in config.yaml (Settings -> Local API); the
requests are kept in memory by ``plugins/debug_requests`` while it is on and never written to
disk. ``full`` (default) returns the messages exactly as sent, per-request additions included,
and the tool schemas; ``summary`` only the sizes. Secrets in the text are redacted and inline
images (data URLs) are replaced by a placeholder.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List

try:
    from aiohttp import web
except ImportError:  # pragma: no cover
    web = None  # type: ignore[assignment]

MAX_N = 10
_DATA_URL = re.compile(r"data:[\w/+.-]+;base64,[A-Za-z0-9+/=\s]{200,}")


def _error(status: int, code: str, message: str) -> "web.Response":
    return web.json_response(
        {"error": {"message": message, "type": "invalid_request_error", "code": code}}, status=status
    )


def _chars(value: Any) -> int:
    try:
        return len(json.dumps(value, ensure_ascii=False, default=str))
    except Exception:  # noqa: BLE001
        return 0


def _text_of(message: Dict[str, Any]) -> str:
    content = message.get("content")
    if isinstance(content, str):
        return content
    return json.dumps(content, ensure_ascii=False, default=str) if content is not None else ""


def summarize(entry: Dict[str, Any]) -> Dict[str, Any]:
    """Sizes of one recorded request: the numbers behind the token bill."""
    body = ((entry.get("request") or {}).get("body")) or {}
    messages: List[Dict[str, Any]] = body.get("messages") or body.get("input") or []
    tools: List[Dict[str, Any]] = body.get("tools") or []
    by_role: Dict[str, int] = {}
    for message in messages if isinstance(messages, list) else []:
        if isinstance(message, dict):
            role = str(message.get("role") or "?")
            by_role[role] = by_role.get(role, 0) + 1
    system_chars = sum(
        len(_text_of(m)) for m in messages if isinstance(m, dict) and m.get("role") in ("system", "developer")
    ) + len(str(body.get("system") or body.get("instructions") or ""))
    names = []
    for tool in tools:
        fn = tool.get("function") if isinstance(tool, dict) and isinstance(tool.get("function"), dict) else tool
        names.append(str((fn or {}).get("name") or "?"))
    return {
        "messages": {"count": len(messages) if isinstance(messages, list) else 0, "by_role": by_role},
        "system_prompt_chars": system_chars,
        "tools": {"count": len(tools), "chars": _chars(tools), "names": names},
        "total_chars": entry.get("request_char_count") or _chars(body),
        "approx_input_tokens": entry.get("approx_input_tokens"),
    }


def _view(entry: Dict[str, Any], view: str) -> Dict[str, Any]:
    body = ((entry.get("request") or {}).get("body")) or {}
    out: Dict[str, Any] = {
        "at": datetime.fromtimestamp(entry["at"], tz=timezone.utc).isoformat(),
        "session_id": entry.get("session_id"),
        "platform": entry.get("platform"),
        "model": entry.get("model"),
        "provider": entry.get("provider"),
        "api_mode": entry.get("api_mode"),
        "api_call_count": entry.get("api_call_count"),
        "summary": summarize(entry),
    }
    if view == "full":
        out["messages"] = body.get("messages") or body.get("input") or []
        out["tools"] = body.get("tools") or []
        out["parameters"] = {k: v for k, v in body.items() if k not in ("messages", "input", "tools")}
    return out


def _scrub(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Redact secrets and drop inline images from the serialised answer."""
    from agent.redact import redact_sensitive_text

    text = json.dumps(payload, ensure_ascii=False, default=str)
    text = _DATA_URL.sub("data:…[image omitted]", text)
    return json.loads(redact_sensitive_text(text, force=True))


def register_debug_routes(app: "web.Application", adapter: Any) -> None:
    def guarded(handler):
        async def wrapper(request: "web.Request") -> "web.Response":
            denied = adapter._check_auth(request)
            if denied is not None:
                return denied
            try:
                from plugins import debug_requests as store
            except Exception:  # noqa: BLE001
                return _error(404, "debug_off", "The developer endpoint is not available.")
            if not store.is_active():
                return _error(
                    404,
                    "debug_off",
                    "The developer endpoint is off. Turn it on in Settings -> Local API "
                    "(local_api.debug_endpoint) and restart the gateway.",
                )
            return await handler(request, store)

        return wrapper

    async def last_request(request: "web.Request", store) -> "web.Response":
        try:
            n = max(1, min(int(request.query.get("n") or 1), MAX_N))
        except ValueError:
            return _error(400, "bad_request", "n must be a number.")
        view = (request.query.get("view") or "full").lower()
        if view not in ("full", "summary"):
            return _error(400, "bad_request", 'view must be "full" or "summary".')
        entries = store.latest(n)
        payload = {"enabled": True, "kept": len(entries), "requests": [_view(e, view) for e in entries]}
        return web.json_response(_scrub(payload))

    async def clear(request: "web.Request", store) -> "web.Response":
        return web.json_response({"cleared": store.clear()})

    app.router.add_get("/v1/debug/last-request", guarded(last_request))
    app.router.add_delete("/v1/debug/requests", guarded(clear))
