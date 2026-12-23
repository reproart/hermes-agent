"""Signs what the model writes into notes, and tells it whose words it reads."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from . import markup
from .markup import Authors, Note

logger = logging.getLogger(__name__)

SUFFIXES = frozenset({".md", ".markdown", ".mdx", ".txt", ".text"})
MAX_BYTES = 2 * 1024 * 1024
_PATCHED = re.compile(r"^\*\*\*\s+(?:Update|Add)\s+File:\s*(.+)$", re.M)


def model_of(session_id: Any) -> str:
    """Who signs: the model this chat runs on."""
    model = ""
    if session_id:
        from hermes_state import SessionDB

        db = SessionDB()
        try:
            model = (db.get_session(str(session_id)) or {}).get("model") or ""
        finally:
            db.close()
    if not model:
        from hermes_cli.config import load_config

        configured = load_config().get("model")
        model = configured.get("default") if isinstance(configured, dict) else configured
    return str(model or "unknown model")


def is_shared_note(path: Path) -> bool:
    """A text in one of the notes folders. Not the model's diary: that is signed as a whole."""
    if path.suffix.lower() not in SUFFIXES:
        return False
    from hermes_cli.auto_backup import note_folders
    from plugins.diary.store import folder as diary

    def inside(folder: Optional[Path]) -> bool:
        return folder is not None and folder.resolve() in path.parents

    return any(inside(folder) for folder in note_folders()) and not inside(diary())


# -- the text as it was last seen, for files changed by programs that do not know the block ----------------------------


def _memory(path: Path) -> Path:
    from hermes_constants import get_default_hermes_root

    return get_default_hermes_root() / "cache" / "note-authorship" / f"{hashlib.sha1(str(path).encode()).hexdigest()}.json"


def _remember(path: Path, raw: str) -> None:
    from utils import atomic_json_write

    if markup.split(raw).block:
        _memory(path).parent.mkdir(parents=True, exist_ok=True)
        atomic_json_write(_memory(path), {"raw": raw}, mode=0o600)


def load(path: Path) -> Optional[Note]:
    """A note with its authors; None when it is not a text to be read here."""
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        raw = path.read_bytes().decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    note = markup.split(raw)
    if note.authors is not None:
        return note
    # Changed elsewhere: what is new since then is nobody's of ours, so it is the user's.
    try:
        seen = markup.split(json.loads(_memory(path).read_text(encoding="utf-8"))["raw"])
    except (OSError, KeyError, TypeError, ValueError):
        return note
    if seen.block == note.block and seen.authors is not None:
        note.authors = markup.rewrite(seen.text, seen.authors, note.text, None)
    return note


def sign(path: Path, before: Optional[Note], who: str) -> bool:
    """Give ``who`` what is new in the file since ``before``. Returns whether there is anything signed in it."""
    raw = path.read_bytes().decode("utf-8")
    written = markup.split(raw)
    before = before or Note("", [])
    known: Authors = before.authors if before.authors is not None else [None] * len(markup.characters(before.text))
    signed = markup.join(written.text, markup.rewrite(before.text, known, written.text, who))
    if signed != raw:
        stat = path.stat()
        path.write_bytes(signed.encode("utf-8"))
        # The file tools remember the time of their write and would warn that somebody else changed the file.
        os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))
    _remember(path, signed)
    return signed != written.text


# -- around the file tools ----------------------------------------------------------------------------------------------


def _targets(tool: str, args: Dict[str, Any], task_id: str) -> List[Path]:
    names = [str(args["path"])] if args.get("path") else []
    if tool == "patch" and args.get("mode") == "patch":
        names = _PATCHED.findall(str(args.get("patch") or ""))
    if not any(Path(name.strip()).suffix.lower() in SUFFIXES for name in names):
        return []
    from tools.file_tools import _resolve_path_for_task
    from tools.terminal_tool import _get_env_config

    if _get_env_config()["env_type"] != "local":
        return []  # the file is on another machine
    paths = {Path(_resolve_path_for_task(name.strip(), task_id)) for name in names}
    return [path for path in paths if is_shared_note(path)]


def _with(result: Any, **more: Any) -> Any:
    try:
        data = json.loads(result)
    except (TypeError, ValueError):
        return result
    return json.dumps({**data, **more}, ensure_ascii=False) if isinstance(data, dict) and not data.get("error") else result


def _lines(numbers: List[int]) -> str:
    out: List[List[int]] = []
    for number in numbers:
        if out and number == out[-1][1] + 1:
            out[-1][1] = number
        else:
            out.append([number, number])
    return ", ".join(str(a) if a == b else f"{a}-{b}" for a, b in out)


def describe(note: Note) -> str:
    """Whose text this is, in words."""
    if note.authors is None:
        return "Unknown: the note was changed by a program that does not keep track of authors."
    lines: Dict[str, List[int]] = {}
    for number, authors in enumerate(markup.line_authors(note.text, note.authors), 1):
        for author in authors:
            if author:
                name = markup.name_of(author)
                lines.setdefault(f"quoted from {name}" if author[0] == "*" else name, []).append(number)
    if not lines:
        return "Written by the user."
    parts = "; ".join(f"{name}: lines {_lines(numbers)}" for name, numbers in lines.items())
    return f"{parts} (whole or in part). Everything else: the user."


def _read(result: Any, path: Path) -> Any:
    """Replace the block, which only programs can read, by words."""
    note = load(path)
    if note is None:
        return result
    try:
        data = json.loads(result)
    except (TypeError, ValueError):
        return result
    if not isinstance(data, dict) or data.get("error") or "content" not in data:
        return result
    if note.block:
        count = len(note.text.splitlines())
        kept = [line for line in str(data["content"]).split("\n") if not (m := re.match(r"\s*(\d+)\|", line)) or int(m[1]) <= count]
        data.update(content="\n".join(kept), total_lines=count)
        _remember(path, path.read_bytes().decode("utf-8"))
    data["authors"] = describe(note)
    return json.dumps(data, ensure_ascii=False)


def around_file_tools(*, tool_name: str, args: Dict[str, Any], next_call: Callable[..., Any], **context: Any) -> Any:
    if tool_name not in ("patch", "read_file", "write_file") or not isinstance(args, dict):
        return next_call(args)
    try:
        paths = _targets(tool_name, args, str(context.get("task_id") or "default"))
        before = {path: load(path) for path in paths} if tool_name != "read_file" else {}
    except Exception:  # noqa: BLE001 — writing a note matters more than signing it
        logger.warning("Could not look at a note's authors", exc_info=True)
        return next_call(args)
    result = next_call(args)
    try:
        if tool_name == "read_file":
            return _read(result, paths[0]) if paths else result
        who = ""
        for path, note in before.items():
            if not path.is_file() or (note is None and path.stat().st_size > MAX_BYTES):
                continue
            who = who or model_of(context.get("session_id"))
            sign(path, note, markup.ai(who))
        return _with(result, signed=f"What you wrote is marked as {who}'s in the file; add no signature.") if who else result
    except Exception:  # noqa: BLE001
        logger.warning("Could not sign a note", exc_info=True)
        return result
