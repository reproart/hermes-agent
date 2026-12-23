"""The ``semantic_search`` tool (service-gated: appears only once the model is installed)."""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Optional

from tools.registry import tool_error, tool_result

from . import hybrid, links
from .index import MAX_FILES, Index
from .model import PotionModel, get_model, is_installed

logger = logging.getLogger(__name__)

_TERMINAL_CWD_SENTINELS = frozenset({"", ".", "./", "auto", "cwd"})

SEMANTIC_SEARCH_SCHEMA = {
    "name": "semantic_search",
    "description": (
        "Search the user's notes (.md/.txt) by meaning and keywords, in any language. Returns the best "
        "matching sections with file paths (open one with read_file). Searches the working directory when "
        "it is a notes folder, otherwise the user's configured notes library (if none is configured and the "
        "working directory is not a notes folder, pass `path`). `path` picks a folder; \"library\" means all "
        "configured notes folders. Use search_files for exact strings.\n"
        "`path`=\"documents\" searches the user's documents instead (contracts, bills, manuals, tables: PDF, Word, "
        "Excel, text) and names the page; use it whenever the answer may be in a document. "
        "Pass `note` instead of `query` to walk the notes graph: it returns the notes this one links to, the "
        "notes linking to it, and notes similar in meaning; call it again on any of them to go further. Notes "
        "link to each other as [[file name]] or [[title]]; add such links when you write or update notes.\n"
        "The notes are shared: the user and you both read and write them (write_file, patch), and results say who wrote "
        "what (written_by). You may leave a note, or add to one, on your own accord when it will help both of you; "
        "nothing obliges you to. Look for a note to continue before starting a new one. Add your text next to the "
        "user's and leave theirs as it is unless they ask you to edit it. Your text and edits are marked with your "
        "name in the file automatically: do not sign them yourself. Earlier notes of yours are your opinion then, not "
        "the user's and not a fact. #open in a note means that something in it is still unexplained or undecided: put it "
        "there when that is so, take it away once it is settled, and do not build on such a note as if it were settled."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "What to look for, as a question or phrase."},
            "note": {"type": "string", "description": "A note (path, file name or title): return its connections."},
            "path": {"type": "string", "description": "Folder to search, \"library\" or \"documents\" (default: automatic)."},
            "tags": {
                "type": "array", "items": {"type": "string"},
                "description": "Only notes with these #tags, and without those written -#tag, e.g. [\"#open\"] or [\"-#open\"].",
            },
            "limit": {"type": "integer", "description": "Max results (default 6, max 20)."},
        },
        "required": [],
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


LIBRARY = "library"
DOCUMENTS = "documents"


def configured_folders() -> list[Path]:
    """``semantic_search.folders`` from config.yaml: the user's notes library (e.g. an iA Writer folder)."""
    try:
        from hermes_cli.config import load_config

        raw = (load_config().get("semantic_search") or {}).get("folders") or []
    except Exception:  # noqa: BLE001 — a broken config must not break the tool
        return []
    if isinstance(raw, str):
        raw = [raw]
    folders: list[Path] = []
    for item in raw if isinstance(raw, list) else []:
        if isinstance(item, str) and item.strip():
            folders.append(Path(item.strip()).expanduser())
    return folders


def _inside(folder: Path, parent: Path) -> bool:
    try:
        folder.resolve().relative_to(parent.resolve())
        return True
    except (OSError, ValueError):
        return False


class NoNotesFolder(ValueError):
    """Nothing sensible to search (the message tells the model what to do next)."""


def _too_broad(folder: Path) -> bool:
    """The home directory, the filesystem root, or anything above home: not a notes folder."""
    try:
        resolved = folder.resolve()
        home = Path.home().resolve()
    except OSError:
        return False
    return resolved == home or resolved == resolved.parent or _inside(home, resolved)


def target_folders(path: Optional[str]) -> list[Path]:
    """Folders to search. An explicit ``path`` wins; ``"library"`` is every configured folder;
    otherwise the working directory when it is (inside) a notes folder or none is configured,
    else the configured library."""
    text = (path or "").strip()
    library = configured_folders()
    if text.lower() == LIBRARY:
        if library:
            return library
        raise NoNotesFolder(
            "No notes library is configured. Ask the user where their notes are and pass it as `path`, or "
            "have them choose a notes folder in the Notes page (or set semantic_search.folders in config.yaml)."
        )
    if text:
        return [resolve_folder(text)]
    cwd = default_folder()
    if library and any(_inside(cwd, folder) for folder in library):
        return [cwd]
    if library:
        return library
    if _too_broad(cwd):
        raise NoNotesFolder(
            "No notes folder is set up, and the working directory is not a notes folder, so there is "
            "nothing to search. Ask the user where their notes are and pass it as `path`, or have them "
            "choose a notes folder in the Notes page (or set semantic_search.folders in config.yaml)."
        )
    return [cwd]


def search_folder(folder: Path, query: str, limit: int = hybrid.DEFAULT_TOP_K, tags: object = None) -> dict:
    """Sync the index of *folder* and search it. Raises FileNotFoundError / NotADirectoryError."""
    if not folder.exists():
        raise FileNotFoundError(f"Folder not found: {folder}")
    if not folder.is_dir():
        raise NotADirectoryError(f"Not a folder: {folder}")
    model = get_model()
    index = Index.load(folder.resolve()).sync(model)
    results = index.search(model, query, limit, tags=tags)
    out = {"query": query, "results": results, "index": index.stats()}
    if index.scan_info.truncated:
        out["warning"] = (
            f"Only the first {MAX_FILES} note files of this folder are indexed, so results may be incomplete; "
            "pass a narrower `path` (a subfolder) for a complete search."
        )
    if not results:
        out["note"] = (
            "Nothing relevant found." if index.chunks
            else "No note files (.md/.markdown/.txt) in this folder."
        )
    return out


def search_folders(folders: list[Path], query: str, limit: int = hybrid.DEFAULT_TOP_K, tags: object = None) -> dict:
    """Search several folders and merge the hits (best cosine first). A folder that cannot be
    searched (iCloud not mounted, deleted) is reported in ``skipped`` instead of failing the call."""
    if len(folders) == 1:
        return search_folder(folders[0], query, limit, tags)
    merged: list[dict] = []
    stats: list[dict] = []
    skipped: list[str] = []
    warnings: list[str] = []
    for folder in folders:
        try:
            one = search_folder(folder, query, limit, tags)
        except (FileNotFoundError, NotADirectoryError):
            skipped.append(str(folder))
            continue
        merged.extend(one["results"])
        stats.append(one["index"])
        if one.get("warning"):
            warnings.append(f"{folder}: {one['warning']}")
    merged.sort(key=lambda r: ((r.get("relevance") or 0.0), r.get("score") or 0.0), reverse=True)
    out: dict = {
        "query": query,
        "results": merged[: max(1, min(limit, 20))],
        "index": {
            "folders": len(stats),
            "files": sum(i["files"] for i in stats),
            "chunks": sum(i["chunks"] for i in stats),
        },
    }
    if skipped:
        out["skipped"] = skipped
    if warnings:
        out["warning"] = " ".join(warnings)
    if not out["results"]:
        out["note"] = "Nothing relevant found."
    return out


def _graph_folders(note: str, path: Optional[str]) -> list[Path]:
    """Folders whose graph may hold *note*. A chat working in a subfolder still sees the whole library
    around it: links do not stop at a subfolder."""
    library = configured_folders()
    named = Path(note).expanduser()
    if named.is_absolute():
        around = [folder for folder in library if _inside(named, folder)]
        return around[:1] or [named.parent]
    if (path or "").strip():
        return target_folders(path)
    cwd = default_folder()
    around = [folder for folder in library if _inside(cwd, folder)]
    # A name unknown there may belong to another folder of the library.
    return [*around, *(folder for folder in library if folder not in around)] or target_folders(None)


def related_notes(note: str, folders: list[Path], model: Optional[PotionModel] = None) -> dict:
    """What *note* is connected to. Raises FileNotFoundError when none of the folders has it."""
    for folder in folders:
        if not folder.is_dir():
            continue
        graph = links.Graph.load(folder)
        rel = links.find_note(folder, graph, note)
        if rel:
            return links.related(folder, rel, graph, model)
    raise FileNotFoundError(f"Note not found: {note}. Use `query` to find it first.")


def notes_with_tags(folders: list[Path], tags: object) -> dict:
    """Notes chosen by their tags alone, the latest first."""
    from plugins.note_authorship.tags import parse_filter, passes, tags_of

    from .index import _read_text, scan

    have, lack = parse_filter(tags)
    found = []
    for folder in folders:
        for rel, (changed, _size) in scan(folder).files.items() if folder.is_dir() else ():
            own = tags_of(_read_text(folder / rel))
            if passes(own, have, lack):
                found.append((changed, {"path": str(folder / rel), "tags": sorted(own)}))
    found.sort(key=lambda item: -item[0])
    return {"total": len(found), "notes": [note for _changed, note in found[:50]]}


def _search_documents(query: str, limit: int) -> dict:
    from . import documents

    if not documents.folders() and not documents.note_folders():
        raise NoNotesFolder(
            "No documents folder is chosen. Ask the user to choose one on the Search page (button \"Documents\"), or "
            "search with search_files and open files with read_file."
        )
    documents.refresh()
    out = documents.search(query, min(limit, 20))
    for hit in out["results"]:
        del hit["snippet"]
    waiting = out.pop("waiting")
    if waiting:
        out["warning"] = f"{waiting} documents are not read yet, so something may be missing. Tell the user if it matters."
    if not out["results"]:
        out["note"] = "Nothing relevant found. Try the words the document itself would use (e.g. \"termination\" for \"cancel\")."
    return out


def handle_semantic_search(args: dict, **_kw) -> str:
    query = str((args or {}).get("query") or "").strip()
    note = str((args or {}).get("note") or "").strip()
    if not query and not note and not (args or {}).get("tags"):
        return tool_error("query, note or tags is required")
    try:
        limit = int((args or {}).get("limit") or hybrid.DEFAULT_TOP_K)
    except (TypeError, ValueError):
        limit = hybrid.DEFAULT_TOP_K
    try:
        if note:
            path = (args or {}).get("path")
            return tool_result(related_notes(note, _graph_folders(note, path), get_model()))
        if not query:
            return tool_result(notes_with_tags(target_folders((args or {}).get("path")), (args or {})["tags"]))
        if str((args or {}).get("path") or "").strip().lower() == DOCUMENTS:
            return tool_result(_search_documents(query, limit))
        out = search_folders(target_folders((args or {}).get("path")), query, limit, (args or {}).get("tags"))
        # `score` only orders the hits (it is 1.0 for the first one whatever the query); a model
        # reading it as relevance misreports weak matches as strong. `relevance` is the real signal.
        for hit in out.get("results", []):
            hit.pop("score", None)
        return tool_result(out)
    except (FileNotFoundError, NotADirectoryError, NoNotesFolder) as exc:
        return tool_error(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.warning("semantic_search failed", exc_info=True)
        return tool_error(f"semantic_search failed: {exc}")
