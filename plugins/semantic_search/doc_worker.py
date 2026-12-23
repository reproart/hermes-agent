"""The process that reads documents into the index: ``python -m plugins.semantic_search.doc_worker <model> <parent pid>``.

On its own because taking text out of PDFs is slow, busy Python: inside the app's server it would make every chat
stutter, and one malformed file could take the server down. Here such a file costs this process, which starts again and
leaves the file out.
"""

from __future__ import annotations

import contextlib
import logging
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from plugins.note_authorship.markup import split

from . import documents
from .chunker import chunk_document
from .model import MODEL_ID, PotionModel

logger = logging.getLogger(__name__)

#: One file may take this long. Then it is given up on.
FILE_SECONDS = 180
MAX_BYTES = {".pdf": 100 * 1024 * 1024, ".docx": 50 * 1024 * 1024, ".xlsx": 20 * 1024 * 1024}
MAX_TEXT_BYTES = 2 * 1024 * 1024
MAX_FILES = 20_000
MAX_CHUNKS = 10_000
MAX_DEPTH = 12
#: How often a running search gets to see new files.
PUBLISH_SECONDS = 5

_SKIPPED_DIRS = frozenset({"node_modules", "site-packages", "venv", "__pycache__", "Library"})
_HYPHEN = re.compile(r"(\w)[-\u00ad\u2010]\n(\w)")


def _in_cloud(stat: os.stat_result) -> bool:
    """The content is not on this disk (iCloud, OneDrive): reading would download it, and with it the whole folder."""
    return bool(getattr(stat, "st_flags", 0) & 0x40000000 or getattr(stat, "st_file_attributes", 0) & 0x400000)


def _walk(folder: Path, suffixes: frozenset, found: Dict[str, os.stat_result], skip: Tuple[Path, ...] = ()) -> None:
    for dirpath, dirnames, names in os.walk(folder):
        here = Path(dirpath)
        depth = len(here.relative_to(folder).parts)
        dirnames[:] = [
            d for d in dirnames if not d.startswith(".") and d not in _SKIPPED_DIRS and not d.endswith(".app") and depth < MAX_DEPTH
        ]
        texts = suffixes - (documents.TEXT_SUFFIXES if any(here == s or s in here.parents for s in skip) else frozenset())
        for name in names:
            path = here / name
            if name.startswith((".", "~$")) or path.suffix.lower() not in texts or path.is_symlink():
                continue
            with contextlib.suppress(OSError):
                found[str(path)] = path.stat()
            if len(found) >= MAX_FILES:
                return


def scan() -> Tuple[Dict[str, os.stat_result], List[Path]]:
    """Every document there is, and the folders that cannot be looked at now (a disk that is not connected)."""
    found: Dict[str, os.stat_result] = {}
    away = []
    notes = tuple(documents.note_folders())
    every = documents.DOCUMENT_SUFFIXES | documents.TEXT_SUFFIXES
    for folder, suffixes in [*((f, every) for f in documents.folders()), *((f, documents.DOCUMENT_SUFFIXES) for f in notes)]:
        try:
            # macOS answers "yes" to a question about rights and refuses only when it comes to it.
            os.listdir(folder)
        except OSError:
            away.append(folder)
        else:
            # Texts among the notes are notes, which have a search of their own.
            _walk(folder, suffixes, found, skip=notes)
    return found, away


def read(path: Path) -> List[Tuple[Optional[int], str]]:
    """The text of a document as ``(page number, text)``; one part without a number where there are no pages."""
    from tools.read_extract import extract_document_text, read_pdf_pages

    suffix = path.suffix.lower()
    if suffix == ".pdf":
        pages, _total = read_pdf_pages(str(path))
        # Words are cut at the ends of lines there.
        return [(number, _HYPHEN.sub(r"\1\2", text)) for number, text in enumerate(pages, 1) if text]
    text = extract_document_text(str(path)) if suffix in MAX_BYTES else split(path.read_bytes().decode("utf-8", errors="replace")).text
    return [(None, text)] if text.strip() else []


def _update_list(db) -> None:
    """Bring the list of files in line with the disk; what is new or changed waits to be read."""
    found, away = scan()
    known = {row[1]: row for row in db.execute("SELECT id, path, mtime_ns, size, state FROM files")}
    for path, (file_id, *_rest) in known.items():
        if path not in found and not any(folder in Path(path).parents for folder in away):
            documents.drop_text(db, file_id)
            db.execute("DELETE FROM files WHERE id = ?", (file_id,))
    for path, stat in found.items():
        row = known.get(path)
        same = row is not None and (row[2], row[3]) == (stat.st_mtime_ns, stat.st_size)
        if same and row[4] != "cloud":
            continue
        suffix = Path(path).suffix.lower()
        state = "cloud" if _in_cloud(stat) else "big" if stat.st_size > MAX_BYTES.get(suffix, MAX_TEXT_BYTES) else "waiting"
        if same and state == "cloud":
            continue
        if row is not None:
            documents.drop_text(db, row[0])
        db.execute(
            "INSERT INTO files (path, mtime_ns, size, state) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET "
            "mtime_ns = excluded.mtime_ns, size = excluded.size, state = excluded.state, error = ''",
            (path, stat.st_mtime_ns, stat.st_size, state),
        )
    documents.set_meta(db, generation=time.time_ns())
    db.commit()


def _pdf_ready(db) -> bool:
    from tools.lazy_deps import ensure

    try:
        ensure("document.pdf", prompt=False)
        import pypdf  # noqa: F401
    except Exception as exc:  # noqa: BLE001 — offline, or installs are not allowed: the PDFs wait for the next time
        documents.set_meta(db, pdf_error=str(exc) or type(exc).__name__)
        return False
    documents.set_meta(db, pdf_error="")
    return True


def _index_file(db, model: PotionModel, file_id: int, path: Path) -> str:
    rows = []
    for page, text in read(path):
        # Only the beginning stands for the name: with it in every page, all of "Car manual.pdf" would be about cars.
        for piece in chunk_document(text, "" if rows else path.name, documents.CHUNK)[: MAX_CHUNKS - len(rows)]:
            rows.append((page, piece.section, piece.text, model.encode(piece.embed_text)))
    documents.drop_text(db, file_id)
    documents.add_text(db, file_id, path.stem, rows)
    return "ok" if rows else "empty"


class _Watch:
    """Starts the process anew when one file takes too long, and ends it when the app that started it is gone."""

    def __init__(self, parent: int):
        self.since: Optional[float] = None
        self.parent = parent
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        from gateway.status import _pid_exists

        while True:
            time.sleep(1)
            if self.since is not None and time.monotonic() - self.since > FILE_SECONDS:
                os.execv(sys.executable, [sys.executable, "-m", "plugins.semantic_search.doc_worker", *sys.argv[1:]])
            if self.parent and not _pid_exists(self.parent):
                os._exit(0)


def run(model: PotionModel, watch: Optional[_Watch] = None) -> None:
    with documents.connect() as db:
        made_with = f"{MODEL_ID}/{model.dim}/{documents.VERSION}"
        if documents.get_meta(db, "model") != made_with:
            for table in ("words", "chunks", "files"):
                db.execute(f"DELETE FROM {table}")
        # A file still being read when the process ended is what ended it.
        db.execute("UPDATE files SET state = 'failed', error = 'It could not be read.' WHERE state = 'reading'")
        documents.set_meta(db, beat=time.time(), model=made_with, pid=os.getpid())
        db.commit()
        try:
            while True:
                documents.set_meta(db, again=0)
                _update_list(db)
                _read_waiting(db, model, watch)
                if documents.get_meta(db, "again") != "1":
                    break
        finally:
            db.rollback()
            documents.set_meta(db, finished=time.time(), generation=time.time_ns(), pid=0)
            db.commit()


def _read_waiting(db, model: PotionModel, watch: Optional[_Watch]) -> None:
    # Newest first: that is what people look for.
    waiting = db.execute("SELECT id, path FROM files WHERE state = 'waiting' ORDER BY mtime_ns DESC").fetchall()
    pdf = not any(path.lower().endswith(".pdf") for _id, path in waiting) or _pdf_ready(db)
    published = time.monotonic()
    for file_id, path in waiting:
        if documents.get_meta(db, "again") == "1":
            return
        if path.lower().endswith(".pdf") and not pdf:
            continue
        db.execute("UPDATE files SET state = 'reading' WHERE id = ?", (file_id,))
        documents.set_meta(db, beat=time.time())
        db.commit()
        if watch:
            watch.since = time.monotonic()
        try:
            state, error = _index_file(db, model, file_id, Path(path)), ""
        except FileNotFoundError:
            state, error = "waiting", ""  # gone; the next look at the folder drops it
        except Exception as exc:  # noqa: BLE001 — damaged and protected files are part of life
            db.rollback()
            state, error = "failed", str(exc)[:300] or type(exc).__name__
        finally:
            if watch:
                watch.since = None
        db.execute("UPDATE files SET state = ?, error = ? WHERE id = ?", (state, error, file_id))
        if time.monotonic() - published > PUBLISH_SECONDS:
            documents.set_meta(db, generation=time.time_ns())
            published = time.monotonic()
        db.commit()


def main(argv: List[str]) -> int:
    from gateway.status import _release_file_lock, _try_acquire_file_lock

    with contextlib.suppress(AttributeError, OSError):
        os.nice(10)
    lock_path = documents.db_path().with_suffix(".lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a+", encoding="utf-8") as lock:
        if not _try_acquire_file_lock(lock):
            return 0
        try:
            run(PotionModel.load(Path(argv[0])), _Watch(int(argv[1]) if len(argv) > 1 else 0))
        finally:
            _release_file_lock(lock)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
