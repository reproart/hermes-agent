"""Viewing and editing the built-in memory (MEMORY.md / USER.md) from a GUI.

Everything goes through ``tools.memory_tool.MemoryStore``, the same class the agent's ``memory``
tool uses, so a manual edit gets the same file locking, atomic writes, character limits, duplicate
handling, injection scan and external-edit drift guard as a write by the agent. A manual edit is
the user's own decision, so it does not go through the agent's write-approval gate; staged writes
of the agent (when ``memory.write_approval`` is on) can be approved or rejected here.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

TARGETS = ("memory", "user")
ACTIONS = ("add", "replace", "remove")
DEFAULT_NUDGE = 10


class MemoryEntryError(ValueError):
    """Invalid request; ``status`` is the HTTP status to use."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _memory_config() -> Dict[str, Any]:
    from hermes_cli.config import load_config

    section = load_config().get("memory")
    return section if isinstance(section, dict) else {}


def open_store():
    """A MemoryStore on the current profile's files with the configured limits, loaded from disk."""
    from tools.memory_tool import MemoryStore

    cfg = _memory_config()

    def number(key: str, default: int) -> int:
        try:
            return max(1, int(cfg.get(key, default)))
        except (TypeError, ValueError):
            return default

    store = MemoryStore(memory_char_limit=number("memory_char_limit", 2200), user_char_limit=number("user_char_limit", 1375))
    store.load_from_disk()
    return store


def _target_view(store, target: str) -> Dict[str, Any]:
    from tools.memory_tool import ENTRY_DELIMITER
    from tools.threat_patterns import scan_for_threats

    entries = store.user_entries if target == "user" else store.memory_entries
    limit = store._char_limit(target)
    used = len(ENTRY_DELIMITER.join(entries)) if entries else 0
    return {
        "entries": [
            {"text": text, "chars": len(text), "blocked": bool(scan_for_threats(text, scope="strict"))}
            for text in entries
        ],
        "chars": used,
        "limit": limit,
        "percent": min(100, int(used / limit * 100)) if limit else 0,
    }


def _pending_view() -> List[Dict[str, Any]]:
    from tools import write_approval

    out = []
    for record in write_approval.list_pending(write_approval.MEMORY):
        payload = record.get("payload") or {}
        out.append(
            {
                "id": record.get("id"),
                "action": record.get("action") or payload.get("action"),
                "target": payload.get("target", "memory"),
                "summary": record.get("summary") or payload.get("content") or "",
                "origin": record.get("origin"),
                "created_at": record.get("created_at"),
                "operations": payload.get("operations") if payload.get("action") == "batch" else None,
                "content": payload.get("content"),
                "old_text": payload.get("old_text"),
            }
        )
    return out


def state(store=None) -> Dict[str, Any]:
    from tools import write_approval

    store = store or open_store()
    cfg = _memory_config()
    return {
        "memory": _target_view(store, "memory"),
        "user": _target_view(store, "user"),
        "memory_enabled": bool(cfg.get("memory_enabled", True)),
        "user_profile_enabled": bool(cfg.get("user_profile_enabled", True)),
        "write_approval": write_approval.write_approval_enabled(write_approval.MEMORY),
        "nudge_interval": int(cfg.get("nudge_interval", DEFAULT_NUDGE) or 0),
        "provider": str(cfg.get("provider") or ""),
        "pending": _pending_view(),
    }


def _raise_for(result: Dict[str, Any]) -> None:
    if result.get("success"):
        return
    message = str(result.get("error") or "The change was refused.")
    # An external edit of the file (drift) is a conflict the user has to resolve by hand.
    raise MemoryEntryError(message, 409 if result.get("drift_backup") else 400)


def _exact_change(store, target: str, action: str, old_text: str, content: str) -> Optional[Dict[str, Any]]:
    """Replace/remove the entry whose text is EXACTLY ``old_text``, or None when there is none.

    The agent's tool finds entries by substring, which is ambiguous for a GUI that already holds the
    full text (an entry "Likes tea." is a substring of "Likes tea. And coffee."). Same lock, drift
    guard, scan and limit as the store's own methods.
    """
    from tools.memory_tool import ENTRY_DELIMITER, _drift_error, _scan_memory_content

    if action == "replace":
        content = content.strip()
        if not content:
            return {"success": False, "error": "new_content cannot be empty. Use 'remove' to delete entries."}
        scan_error = _scan_memory_content(content)
        if scan_error:
            return {"success": False, "error": scan_error}
    with store._file_lock(store._path_for(target)):
        bak = store._reload_target(target)
        if bak:
            return _drift_error(store._path_for(target), bak)
        entries = list(store._entries_for(target))
        if old_text not in entries:
            return None
        index = entries.index(old_text)
        if action == "remove":
            entries.pop(index)
        else:
            entries[index] = content
            total = len(ENTRY_DELIMITER.join(entries))
            limit = store._char_limit(target)
            if total > limit:
                return {"success": False, "error": f"Replacement would put memory at {total:,}/{limit:,} chars. Shorten it or remove other entries."}
        store._set_entries(target, entries)
        store.save_to_disk(target)
    return {"success": True}


def apply_change(target: str, action: str, content: Optional[str] = None, old_text: Optional[str] = None) -> Dict[str, Any]:
    """Add, replace or remove one entry; returns the new state. Raises MemoryEntryError."""
    if target not in TARGETS:
        raise MemoryEntryError('target must be "memory" or "user".')
    if action not in ACTIONS:
        raise MemoryEntryError('action must be "add", "replace" or "remove".')
    if content is not None and "§" in content:
        raise MemoryEntryError('An entry cannot contain "§": it separates entries in the file.')
    store = open_store()
    if action == "add":
        result = store.add(target, content or "")
    else:
        result = _exact_change(store, target, action, (old_text or "").strip(), content or "") if (old_text or "").strip() else None
        if result is None:  # no exact entry: let the store resolve a unique substring (or explain)
            if action == "replace":
                result = store.replace(target, old_text or "", content or "")
            else:
                result = store.remove(target, old_text or "")
    _raise_for(result)
    return state()


def approve_pending(pending_id: str) -> Dict[str, Any]:
    from tools import write_approval
    from tools.memory_tool import apply_memory_pending

    record = write_approval.get_pending(write_approval.MEMORY, pending_id)
    if record is None:
        raise MemoryEntryError("No such pending write.", 404)
    result = apply_memory_pending(record.get("payload") or {}, open_store())
    _raise_for(result)
    write_approval.discard_pending(write_approval.MEMORY, pending_id)
    return state()


def reject_pending(pending_id: str) -> Dict[str, Any]:
    from tools import write_approval

    if not write_approval.discard_pending(write_approval.MEMORY, pending_id):
        raise MemoryEntryError("No such pending write.", 404)
    return state()
