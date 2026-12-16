"""The ``semantic_search`` tool (service-gated: appears only once the model is installed)."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Optional

from tools.registry import tool_error, tool_result

from . import hybrid
from .index import Index
from .model import get_model, is_installed

logger = logging.getLogger(__name__)

_TERMINAL_CWD_SENTINELS = frozenset({"", ".", "./", "auto", "cwd"})

SEMANTIC_SEARCH_SCHEMA = {
    "name": "semantic_search",
    "description": (
        "Search a folder of notes (.md/.txt) by meaning and keywords, in any language. Returns the best "
        "matching sections with file paths. Searches the working directory unless `path` is given. "
        "Use it to find notes by topic; use search_files for exact strings."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "What to look for, as a question or phrase."},
            "path": {"type": "string", "description": "Folder to search (default: working directory)."},
            "limit": {"type": "integer", "description": "Max results (default 6, max 20)."},
        },
        "required": ["query"],
    },
}


def check_semantic_search() -> bool:
    try:
        return is_installed()
    except Exception:  # noqa: BLE001 — availability checks must never raise
        return False


def default_folder() -> Path:
    """The agent's working directory: ``TERMINAL_CWD`` when it is a real absolute path, else cwd."""
    raw = (os.environ.get("TERMINAL_CWD") or "").strip()
    if raw.lower() not in _TERMINAL_CWD_SENTINELS:
        candidate = Path(raw).expanduser()
        if candidate.is_absolute() and candidate.is_dir():
            return candidate
    return Path.cwd()


def resolve_folder(path: Optional[str]) -> Path:
    base = default_folder()
    if not path or not str(path).strip():
        return base
    candidate = Path(str(path).strip()).expanduser()
    if not candidate.is_absolute():
        candidate = base / candidate
    return candidate


def search_folder(folder: Path, query: str, limit: int = hybrid.DEFAULT_TOP_K) -> dict:
    """Sync the index of *folder* and search it. Raises FileNotFoundError / NotADirectoryError."""
    if not folder.exists():
        raise FileNotFoundError(f"Folder not found: {folder}")
    if not folder.is_dir():
        raise NotADirectoryError(f"Not a folder: {folder}")
    model = get_model()
    index = Index.load(folder.resolve()).sync(model)
    results = index.search(model, query, limit)
    out = {"query": query, "results": results, "index": index.stats()}
    if not results:
        out["note"] = (
            "Nothing relevant found." if index.chunks
            else "No note files (.md/.markdown/.txt) in this folder."
        )
    return out


def handle_semantic_search(args: dict, **_kw) -> str:
    query = str((args or {}).get("query") or "").strip()
    if not query:
        return tool_error("query is required")
    try:
        limit = int((args or {}).get("limit") or hybrid.DEFAULT_TOP_K)
    except (TypeError, ValueError):
        limit = hybrid.DEFAULT_TOP_K
    try:
        return tool_result(search_folder(resolve_folder((args or {}).get("path")), query, limit))
    except (FileNotFoundError, NotADirectoryError) as exc:
        return tool_error(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.warning("semantic_search failed", exc_info=True)
        return tool_error(f"semantic_search failed: {exc}")
