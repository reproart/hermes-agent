"""Whether other people's text was in a chat. The program says so in the entry: what somebody wanted the model to believe
must stay recognisable, months later, as something it had read."""

from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import List, Optional, Set, Tuple

_ALSO = frozenset({"feeds", "vision_analyze"})


def _calls(db_path: Path, session_id: str) -> List[Tuple[str, dict]]:
    with closing(sqlite3.connect(f"{db_path.resolve().as_uri()}?mode=ro", uri=True, timeout=5)) as db:
        rows = db.execute("SELECT tool_calls FROM messages WHERE session_id = ? AND tool_calls IS NOT NULL", (session_id,)).fetchall()
    found = []
    for (raw,) in rows:
        for call in json.loads(raw) or []:
            function = call.get("function") or {}
            try:
                arguments = json.loads(function.get("arguments") or "{}")
            except ValueError:
                arguments = {}
            found.append((str(function.get("name")), arguments if isinstance(arguments, dict) else {}))
    return found


def of_chat(session_id: Optional[str]) -> List[str]:
    """Tools that brought such text into this chat, or into the chats reread in it."""
    from agent.tool_dispatch_helpers import _is_untrusted_tool
    from hermes_constants import get_default_hermes_root, get_hermes_home

    if not session_id:
        return []
    root = get_default_hermes_root()
    found: Set[str] = set()
    todo = [(get_hermes_home() / "state.db", str(session_id))]
    seen = set()
    while todo:
        chat = todo.pop()
        if chat in seen or not chat[0].is_file():
            continue
        seen.add(chat)
        for name, arguments in _calls(*chat):
            if _is_untrusted_tool(name) or name in _ALSO:
                found.add(name)
            elif name == "session_search" and arguments.get("session_id") and len(seen) < 20:
                profile = str(arguments.get("profile") or "")
                home = chat[0].parent if not profile else root if profile == "default" else root / "profiles" / Path(profile).name
                todo.append((home / "state.db", str(arguments["session_id"])))
    return sorted(found)
