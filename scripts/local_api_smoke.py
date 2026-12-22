#!/usr/bin/env python3
"""Smoke test of a RUNNING Hermes Local API (the gateway's API server). Standard library only.

    python3 scripts/local_api_smoke.py                 # read-only checks
    python3 scripts/local_api_smoke.py --chat          # + one agent turn (costs a few tokens)
    python3 scripts/local_api_smoke.py --write         # + create and close a card, create a note
    python3 scripts/local_api_smoke.py --config /path/to/api.json

The address and token come from ``~/.hermes/api.json`` (written by the gateway while the API server
runs; ``--config`` or ``HERMES_HOME`` for another profile). Without ``--write`` nothing is changed.
With it, one card titled "API smoke test" is created on the ``default`` board and marked done, and
one note "API smoke test" is added to your notes library (delete it by hand).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

Result = Tuple[str, bool, str]


class Client:
    def __init__(self, url: str, token: str):
        self.url, self.token = url.rstrip("/"), token

    def call(
        self,
        method: str,
        path: str,
        body: Optional[dict] = None,
        *,
        auth: bool = True,
        headers: Optional[Dict[str, str]] = None,
        timeout: float = 120,
    ) -> Tuple[int, Any]:
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(self.url + path, data=data, method=method)
        if auth:
            request.add_header("Authorization", f"Bearer {self.token}")
        if body is not None:
            request.add_header("Content-Type", "application/json")
        for key, value in (headers or {}).items():
            request.add_header(key, value)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                raw, status = response.read(), response.status
        except urllib.error.HTTPError as exc:
            raw, status = exc.read(), exc.code
        try:
            return status, json.loads(raw)
        except ValueError:
            return status, raw.decode("utf-8", "replace")[:300]


def discovery_path(explicit: Optional[str]) -> Path:
    if explicit:
        return Path(explicit).expanduser()
    return Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes") / "api.json"


def _err(payload: Any) -> str:
    if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
        return f'{payload["error"].get("code")}: {payload["error"].get("message")}'
    return str(payload)[:200]


def run(client: Client, *, chat: bool = False, write: bool = False, log: Callable[[Result], None] = lambda r: None) -> List[Result]:
    results: List[Result] = []

    def check(name: str, ok: bool, detail: str = "") -> None:
        result = (name, ok, detail)
        results.append(result)
        log(result)

    status, payload = client.call("GET", "/health", auth=False)
    check("server answers /health", status == 200, f"HTTP {status}")

    status, _ = client.call("GET", "/v1/tasks", auth=False)
    check("a request without the token is refused (401)", status == 401, f"HTTP {status}")

    status, payload = client.call("GET", "/health", auth=False, headers={"Host": "evil.example.com"})
    check("a foreign Host header is refused (403)", status == 403, f"HTTP {status}")

    status, payload = client.call("GET", "/v1/boards")
    boards = payload.get("boards") if isinstance(payload, dict) else payload
    check("GET /v1/boards", status == 200 and isinstance(boards, list), f"HTTP {status}" if status != 200 else f"{len(boards or [])} board(s)")

    status, payload = client.call("GET", "/v1/tasks?board=default&limit=5")
    check("GET /v1/tasks", status == 200 and "tasks" in (payload if isinstance(payload, dict) else {}), f"HTTP {status}: {_err(payload)}" if status != 200 else f"{payload.get('count')} card(s) on the default board")

    status, payload = client.call("GET", "/v1/notes?limit=3")
    if status == 404 and isinstance(payload, dict) and payload["error"].get("code") == "no_library":
        check("GET /v1/notes", True, "no notes library configured (choose a notes folder in Notes)")
    else:
        mode = payload.get("mode") if isinstance(payload, dict) else None
        check("GET /v1/notes", status == 200, f"HTTP {status}: {_err(payload)}" if status != 200 else f"mode {mode}, {len(payload.get('notes', []))} note(s)")

    status, payload = client.call("GET", "/v1/debug/last-request?view=summary&n=1")
    if status == 404:
        check("debug endpoint", True, "off (Settings -> Local API -> Developer endpoint to turn it on)")
    else:
        check("debug endpoint", status == 200, f"HTTP {status}: {_err(payload)}" if status != 200 else f"{payload.get('kept')} request(s) kept")

    status, payload = client.call("POST", "/api/sessions", {})
    session_id = ((payload or {}).get("session") or {}).get("id") if isinstance(payload, dict) else None
    check("POST /api/sessions", status == 201 and bool(session_id), f"HTTP {status}: {_err(payload)}" if not session_id else session_id)

    if chat and session_id:
        status, payload = client.call("POST", f"/api/sessions/{session_id}/chat", {"message": "Reply with the single word: pong"})
        reply = ((payload or {}).get("message") or {}).get("content") if isinstance(payload, dict) else None
        check("agent answers a message", status == 200 and bool(reply), f"HTTP {status}: {_err(payload)}" if not reply else reply.strip()[:80])

    if session_id:
        # Leave no empty "session" behind in the user's chat list.
        status, _ = client.call("DELETE", f"/api/sessions/{session_id}")
        check("DELETE /api/sessions/{id} (clean up)", status == 200, f"HTTP {status}")

    if write:
        status, payload = client.call("POST", "/v1/tasks", {"board": "default", "title": "API smoke test", "owner": "me"})
        task = payload.get("task") if isinstance(payload, dict) else None
        check("POST /v1/tasks (create a card)", status == 201 and bool(task), f"HTTP {status}: {_err(payload)}" if not task else task["id"])
        if task:
            status, _ = client.call("POST", f"/v1/tasks/{task['id']}/comments?board=default", {"text": "created by local_api_smoke.py", "author": "smoke"})
            check("POST /v1/tasks/{id}/comments", status == 201, f"HTTP {status}")
            status, payload = client.call("PATCH", f"/v1/tasks/{task['id']}?board=default", {"status": "done"})
            closed = status == 200 and (payload.get("task") or {}).get("status") == "done"
            check("PATCH /v1/tasks/{id} (mark done)", closed, f"HTTP {status}" if closed else f"HTTP {status}: {_err(payload)}")
        status, payload = client.call("POST", "/v1/notes", {"title": "API smoke test", "text": "Created by scripts/local_api_smoke.py. You can delete this note.", "tags": ["smoke"]})
        if status == 404 and isinstance(payload, dict) and payload["error"].get("code") == "no_library":
            check("POST /v1/notes", True, "skipped: no notes library configured")
        else:
            note = payload.get("note") if isinstance(payload, dict) else None
            check("POST /v1/notes (create a note)", status == 201 and bool(note), f"HTTP {status}: {_err(payload)}" if not note else note["absolute_path"])

    return results


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Smoke test of a running Hermes Local API.")
    parser.add_argument("--config", help="path to api.json (default: ~/.hermes/api.json or $HERMES_HOME/api.json)")
    parser.add_argument("--chat", action="store_true", help="also send one message to the agent")
    parser.add_argument("--write", action="store_true", help="also create/close a card and create a note")
    args = parser.parse_args(argv)

    path = discovery_path(args.config)
    try:
        info = json.loads(path.read_text(encoding="utf-8"))
        client = Client(info["url"], info["token"])
    except (OSError, ValueError, KeyError) as exc:
        print(f"Cannot read {path}: {exc}\nIs the API on (Settings -> Local API) and the gateway running?", file=sys.stderr)
        return 2
    pid = info.get("pid")
    if isinstance(pid, int) and os.name == "posix":  # on Windows signal 0 is not a no-op
        try:
            os.kill(pid, 0)  # windows-footgun: ok
        except ProcessLookupError:
            print(f"Note: pid {pid} from {path.name} is not running; the file may be stale.", file=sys.stderr)
        except OSError:
            pass
    print(f"Local API at {client.url}\n")

    def show(result: Result) -> None:
        name, ok, detail = result
        print(f'{"PASS" if ok else "FAIL"}  {name}' + (f"  ({detail})" if detail else ""))

    results = run(client, chat=args.chat, write=args.write, log=show)
    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
