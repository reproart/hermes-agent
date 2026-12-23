"""Note endpoints of the local API server: list/search, read, create and append to notes.

The "notes" are the files of the user's notes library (``semantic_search.folders`` in config.yaml,
which the desktop fills from the folders chosen in Notes, e.g. an iA Writer folder). Everything is
confined to those folders: a path that resolves outside them (``..``, symlinks, absolute paths
elsewhere) is refused, only note files (.md .markdown .mdx .txt .text) are touched, nothing is ever
overwritten or deleted, and a note is capped at 2 MB.

    GET  /v1/notes?q=&root=&limit=       newest notes; with q, search (by meaning when the model is
                                         installed, else by file name)
    GET  /v1/notes/read?path=&root=      one note's text
    POST /v1/notes                       {title?, text, root?, folder?, tags?, ext?} -> new note
    POST /v1/notes/append                {path, text, root?} -> adds text to the end of a note
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

try:
    from aiohttp import web
except ImportError:  # pragma: no cover
    web = None  # type: ignore[assignment]

logger = logging.getLogger(__name__)

NOTE_SUFFIXES = (".md", ".markdown", ".mdx", ".txt", ".text")
CREATE_SUFFIXES = {"md": ".md", "txt": ".txt"}
MAX_NOTE_BYTES = 2 * 1024 * 1024
DEFAULT_LIMIT = 20
MAX_LIMIT = 100
MAX_TITLE = 80


class _ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _error(status: int, code: str, message: str) -> "web.Response":
    return web.json_response(
        {"error": {"message": message, "type": "invalid_request_error", "code": code}}, status=status
    )


def library_roots() -> List[Path]:
    from plugins.semantic_search.tool import configured_folders

    return [folder for folder in configured_folders() if folder.is_dir()]


def _pick_root(roots: List[Path], wanted: Optional[str]) -> Path:
    if not roots:
        raise _ApiError(
            404,
            "no_library",
            "No notes library is configured. Choose a notes folder in the Notes page of the desktop app "
            "or set semantic_search.folders in config.yaml.",
        )
    if not wanted:
        return roots[0]
    text = wanted.strip()
    for root in roots:
        if text in (str(root), root.name):
            return root
    raise _ApiError(404, "root_not_found", f'"{wanted}" is not one of the notes folders: ' + ", ".join(r.name for r in roots))


def _inside(path: Path, root: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except (OSError, ValueError):
        return False


def resolve_note(roots: List[Path], raw: str, wanted_root: Optional[str], *, must_exist: bool = True) -> Tuple[Path, Path]:
    """(root, file) for *raw*, an absolute path inside a notes folder or a path relative to the
    chosen root. Refuses anything that escapes the root or is not a visible note file."""
    text = (raw or "").strip()
    if not text:
        raise _ApiError(400, "bad_request", "path is required.")
    if "\x00" in text:
        raise _ApiError(400, "bad_request", "Invalid path.")
    candidate = Path(text).expanduser()
    if candidate.is_absolute():
        root = next((r for r in roots if _inside(candidate, r)), None)
        if root is None:
            raise _ApiError(403, "path_not_allowed", "That path is outside the notes folders.")
    else:
        root = _pick_root(roots, wanted_root)
        candidate = root / candidate
    if not _inside(candidate, root):
        raise _ApiError(403, "path_not_allowed", "That path is outside the notes folder.")
    relative = candidate.resolve().relative_to(root.resolve())
    if any(part.startswith(".") for part in relative.parts):
        raise _ApiError(403, "path_not_allowed", "Hidden files and folders are not available.")
    if candidate.suffix.lower() not in NOTE_SUFFIXES:
        raise _ApiError(400, "not_a_note", "Only note files (.md, .markdown, .mdx, .txt, .text) are available.")
    if must_exist and not candidate.is_file():
        raise _ApiError(404, "note_not_found", "No such note.")
    return root, candidate


_UNSAFE = re.compile(r'[\\/:*?"<>|\x00-\x1f]')


def safe_title(title: str) -> str:
    cleaned = _UNSAFE.sub(" ", title)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned[:MAX_TITLE].strip(" .")


def unique_path(folder: Path, stem: str, suffix: str) -> Path:
    """``stem.md``, or ``stem 2.md``, ``stem 3.md`` … the first that does not exist yet."""
    path = folder / f"{stem}{suffix}"
    n = 2
    while path.exists():
        path = folder / f"{stem} {n}{suffix}"
        n += 1
    return path


def _note_view(root: Path, path: Path, *, text: Optional[str] = None) -> Dict[str, Any]:
    stat = path.stat()
    out: Dict[str, Any] = {
        "root": str(root),
        "path": str(path.resolve().relative_to(root.resolve())).replace(os.sep, "/"),
        "absolute_path": str(path),
        "name": path.name,
        "size": stat.st_size,
        "modified": int(stat.st_mtime),
    }
    if text is not None:
        out["text"] = text
    return out


def _recent(root: Path, limit: int, name_filter: str = "") -> List[Dict[str, Any]]:
    from plugins.semantic_search.index import scan

    result = scan(root)
    needle = name_filter.lower()
    rows = []
    for rel, (mtime_ns, size) in result.files.items():
        if needle and needle not in rel.lower():
            continue
        rows.append((mtime_ns, rel, size))
    rows.sort(reverse=True)
    return [
        {"root": str(root), "path": rel, "absolute_path": str(root / rel), "name": Path(rel).name, "size": size, "modified": int(mtime_ns / 1e9)}
        for mtime_ns, rel, size in rows[:limit]
    ]


async def _run(call: Callable[[], Any]) -> Any:
    loop = asyncio.get_running_loop()
    try:
        return await loop.run_in_executor(None, call)
    except _ApiError:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("notes API call failed", exc_info=True)
        raise _ApiError(500, "internal_error", "The note operation failed.") from exc


def register_note_routes(app: "web.Application", adapter: Any) -> None:
    def guarded(handler):
        async def wrapper(request: "web.Request") -> "web.Response":
            denied = adapter._check_auth(request)
            if denied is not None:
                return denied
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

    def limit_of(request: "web.Request") -> int:
        try:
            return max(1, min(int(request.query.get("limit") or DEFAULT_LIMIT), MAX_LIMIT))
        except ValueError:
            raise _ApiError(400, "bad_request", "limit must be a number.")

    async def list_notes(request: "web.Request") -> "web.Response":
        limit = limit_of(request)
        query = (request.query.get("q") or "").strip()
        wanted = request.query.get("root")
        roots = library_roots()
        root = _pick_root(roots, wanted)

        def call() -> Dict[str, Any]:
            if not query:
                return {"mode": "recent", "notes": _recent(root, limit)}
            try:
                from plugins.semantic_search.model import is_installed
                from plugins.semantic_search.tool import search_folders

                if is_installed():
                    searched = [root] if wanted else roots
                    found = search_folders(searched, query, limit)
                    hits = [
                        {
                            "root": next((str(r) for r in roots if _inside(Path(h["path"]), r)), str(root)),
                            "path": h["path"],
                            "absolute_path": h["path"],
                            "name": h["file"],
                            "section": h["section"],
                            "text": h["text"],
                            "relevance": h.get("relevance"),
                            "matched_by": h.get("matched_by"),
                        }
                        for h in found.get("results", [])
                    ]
                    out: Dict[str, Any] = {"mode": "semantic", "notes": hits}
                    if found.get("warning"):
                        out["warning"] = found["warning"]
                    return out
            except Exception:  # noqa: BLE001 — fall back to names rather than fail the request
                logger.debug("semantic note search failed", exc_info=True)
            return {"mode": "name", "notes": _recent(root, limit, query)}

        result = await _run(call)
        return web.json_response({"query": query, **result})

    async def read_note(request: "web.Request") -> "web.Response":
        roots = library_roots()
        root, path = resolve_note(roots, request.query.get("path", ""), request.query.get("root"))

        def call() -> Dict[str, Any]:
            if path.stat().st_size > MAX_NOTE_BYTES:
                raise _ApiError(413, "too_large", "This note is too large to return.")
            from plugins.note_authorship.markup import split

            return _note_view(root, path, text=split(path.read_text(encoding="utf-8", errors="replace")).text)

        return web.json_response({"note": await _run(call)})

    async def create_note(request: "web.Request") -> "web.Response":
        body = await read_json(request)
        text = str(body.get("text") or "")
        if not text.strip():
            raise _ApiError(400, "bad_request", "text is required.")
        ext = str(body.get("ext") or "md").lower().lstrip(".")
        if ext not in CREATE_SUFFIXES:
            raise _ApiError(400, "bad_request", 'ext must be "md" or "txt".')
        roots = library_roots()
        root = _pick_root(roots, body.get("root"))

        folder = root
        sub = str(body.get("folder") or "").strip().strip("/")
        if sub:
            folder = root / sub
            if not _inside(folder, root) or any(p.startswith(".") for p in Path(sub).parts):
                raise _ApiError(403, "path_not_allowed", "That folder is outside the notes folder.")

        title = safe_title(str(body.get("title") or "")) or safe_title(text.strip().splitlines()[0]) or time.strftime("Note %Y-%m-%d %H.%M")
        tags = [re.sub(r"[^\w/-]", "", str(t)).strip("#") for t in (body.get("tags") or []) if str(t).strip()]
        content = text.rstrip("\n") + "\n"
        if tags:
            content += "\n" + " ".join(f"#{t}" for t in tags if t) + "\n"
        if len(content.encode("utf-8")) > MAX_NOTE_BYTES:
            raise _ApiError(413, "too_large", "The note is too large (max 2 MB).")

        def call() -> Dict[str, Any]:
            folder.mkdir(parents=True, exist_ok=True)
            # 'x' mode: never replace a file, even if one appears between the check and the write.
            for _ in range(50):
                path = unique_path(folder, title, CREATE_SUFFIXES[ext])
                try:
                    with open(path, "x", encoding="utf-8") as handle:
                        handle.write(content)
                    return _note_view(root, path)
                except FileExistsError:
                    continue
            raise _ApiError(409, "conflict", "Could not find a free file name.")

        return web.json_response({"note": await _run(call)}, status=201)

    async def append_note(request: "web.Request") -> "web.Response":
        body = await read_json(request)
        text = str(body.get("text") or "")
        if not text.strip():
            raise _ApiError(400, "bad_request", "text is required.")
        roots = library_roots()
        root, path = resolve_note(roots, str(body.get("path") or ""), body.get("root"))

        def call() -> Dict[str, Any]:
            from plugins.note_authorship import markup, signing

            note = signing.load(path)
            signed = note is not None and bool(note.block) and note.authors is not None
            existing = note.text if signed else path.read_text(encoding="utf-8", errors="replace")
            addition = text.rstrip("\n") + "\n"
            separator = "" if not existing or existing.endswith("\n\n") else ("\n" if existing.endswith("\n") else "\n\n")
            if len((existing + separator + addition).encode("utf-8")) > MAX_NOTE_BYTES:
                raise _ApiError(413, "too_large", "The note would exceed 2 MB.")
            if signed:
                # Before the block that says who wrote what; a program's text counts as the user's.
                whole = existing + separator + addition
                path.write_bytes(markup.join(whole, markup.rewrite(existing, note.authors, whole, None)).encode("utf-8"))
                return _note_view(root, path)
            with open(path, "a", encoding="utf-8") as handle:
                handle.write(separator + addition)
            return _note_view(root, path)

        return web.json_response({"note": await _run(call)})

    app.router.add_get("/v1/notes", guarded(list_notes))
    app.router.add_get("/v1/notes/read", guarded(read_note))
    app.router.add_post("/v1/notes", guarded(create_note))
    app.router.add_post("/v1/notes/append", guarded(append_note))
