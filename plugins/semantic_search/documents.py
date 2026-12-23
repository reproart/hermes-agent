"""Search in the text of the user's documents: PDF, Word, Excel and plain text, by meaning and by words.

Notes are few and small, so their index is rebuilt while one waits (index.py). Documents are not: a folder of a
thousand PDFs is tens of thousands of pages. So they live in a database, ``<root>/semantic/documents.db``, filled by a
process of its own (doc_worker.py), and a search answers from what is ready.

The folders belong to the user, not to a direction: one list for all profiles, in the root ``config.yaml`` under
``semantic_search.documents``. PDF, Word and Excel files lying in the notes folders are included without being asked for.
"""

from __future__ import annotations

import contextlib
import logging
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Sequence, Tuple

import numpy as np

from . import hybrid
from . import model as model_mod
from .model import MODEL_ID, PotionModel

logger = logging.getLogger(__name__)

#: Raise when documents have to be read again: another way of extracting or cutting the text.
VERSION = "1"
DOCUMENT_SUFFIXES = frozenset({".pdf", ".docx", ".xlsx"})
TEXT_SUFFIXES = frozenset({".txt", ".md", ".markdown"})

#: A search or the app's timer looks for new files again after this long.
FRESH = 5 * 60
SILENT = 10 * 60
#: Pages say many things, notes one: smaller pieces than for notes, and a lower bar. (Measured with
#: potion-multilingual-128M on Russian contracts, manuals and reports: answers 0.30..0.58, unrelated questions up to
#: 0.20; with the pieces and the bar of notes a third of the answers was lost.)
CHUNK = 400
THRESHOLD = 0.30
_LEXICAL_LIMIT = 300
#: One long file must not fill the whole list.
PER_FILE = 3
_SNIPPET = 220

SCHEMA = """
CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    mtime_ns INTEGER NOT NULL,
    size INTEGER NOT NULL,
    -- waiting, reading, ok, empty (no text: a scan), failed, big, cloud (its content is not on this disk)
    state TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    page INTEGER,
    section TEXT NOT NULL,
    text TEXT NOT NULL,
    vec BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_file ON chunks(file_id);
CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(stems, tokenize="unicode61 remove_diacritics 0");
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class FolderError(ValueError):
    """The folder cannot be a documents folder. ``code`` lets the app say it in the user's language."""

    def __init__(self, text: str, code: str):
        super().__init__(text)
        self.code = code


# -- the folders --------------------------------------------------------------------


def _root() -> Path:
    from hermes_constants import get_default_hermes_root

    return get_default_hermes_root()


def folders() -> List[Path]:
    """The folders the user chose."""
    import yaml

    try:
        config = yaml.safe_load((_root() / "config.yaml").read_text(encoding="utf-8"))
        listed = config["semantic_search"]["documents"]
    except (OSError, KeyError, TypeError, yaml.YAMLError):
        return []
    listed = [listed] if isinstance(listed, str) else listed or []
    return list(dict.fromkeys(Path(f.strip()).expanduser() for f in listed if isinstance(f, str) and f.strip()))


def note_folders() -> List[Path]:
    from hermes_cli.auto_backup import note_folders as registered

    return registered()


def set_folders(paths: Sequence[str]) -> List[Path]:
    """Save the list. Raises FolderError for a new folder that is missing or far too broad."""
    from utils import atomic_roundtrip_yaml_update

    known = set(folders())
    chosen = list(dict.fromkeys(Path(p.strip()).expanduser() for p in paths if p.strip()))
    for folder in chosen:
        if folder in known:
            continue  # it may be on a disk that is away now
        if not folder.is_absolute() or not folder.is_dir():
            raise FolderError(f"Folder not found: {folder}", "folder")
        real, home, root = folder.resolve(), Path.home().resolve(), _root().resolve()
        if real in (home, root) or real in home.parents or root in real.parents:
            raise FolderError(f"{folder} holds much more than documents. Choose a folder inside it.", "broad")
    atomic_roundtrip_yaml_update(_root() / "config.yaml", "semantic_search.documents", [str(f) for f in chosen])
    return chosen


# -- the database -------------------------------------------------------------------


def db_path() -> Path:
    return _root() / "semantic" / "documents.db"


@contextlib.contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    db_path().parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(db_path(), timeout=15)
    try:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA)
        os.chmod(db_path(), 0o600)
        yield db
    finally:
        db.close()


def get_meta(db: sqlite3.Connection, key: str, default: str = "") -> str:
    row = db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row[0] if row else default


def set_meta(db: sqlite3.Connection, **values: Any) -> None:
    db.executemany("INSERT OR REPLACE INTO meta VALUES (?, ?)", [(k, str(v)) for k, v in values.items()])


def drop_text(db: sqlite3.Connection, file_id: int) -> None:
    db.execute("DELETE FROM words WHERE rowid IN (SELECT id FROM chunks WHERE file_id = ?)", (file_id,))
    db.execute("DELETE FROM chunks WHERE file_id = ?", (file_id,))


def add_text(db: sqlite3.Connection, file_id: int, name: str, rows: Sequence[Tuple[Optional[int], str, str, np.ndarray]]) -> None:
    """Chunks of one file as ``(page, section, text, vector)``."""
    for page, section, text, vector in rows:
        cursor = db.execute(
            "INSERT INTO chunks (file_id, page, section, text, vec) VALUES (?, ?, ?, ?, ?)",
            # Half precision: the order of results is the same, the database half the size.
            (file_id, page, section, text, vector.astype(np.float16).tobytes()),
        )
        db.execute("INSERT INTO words (rowid, stems) VALUES (?, ?)", (cursor.lastrowid, stems(f"{name} {section} {text}")))


def stems(text: str) -> str:
    return " ".join(hybrid.stem(word) for word in hybrid._raw_words(text))


# -- the worker process ---------------------------------------------------------------


def is_running(db: sqlite3.Connection) -> bool:
    from gateway.status import _pid_exists

    pid = int(get_meta(db, "pid", "0"))
    # It reports at every file. A number that is silent for longer belongs to some other program by now.
    return bool(pid) and time.time() - float(get_meta(db, "beat", "0")) < SILENT and _pid_exists(pid)


def refresh(*, force: bool = False) -> bool:
    """Look for new and changed documents in the background. Returns whether a process was started."""
    if not model_mod.is_installed() or not (folders() or note_folders()):
        return False
    with connect() as db:
        if is_running(db):
            if force:
                set_meta(db, again=1)
                db.commit()
            return False
        if not force and time.time() - float(get_meta(db, "finished", "0")) < FRESH:
            return False
    from hermes_cli._subprocess_compat import windows_hide_flags

    project = Path(__file__).resolve().parents[2]
    env = {**os.environ, "HERMES_HOME": str(_root())}
    env["PYTHONPATH"] = os.pathsep.join(filter(None, [str(project), env.get("PYTHONPATH")]))
    command = [sys.executable, "-m", "plugins.semantic_search.doc_worker", str(model_mod.configured_model_dir()), str(os.getpid())]
    log_path = _root() / "logs" / "documents.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "wb") as log:
        process = subprocess.Popen(
            command, cwd=project, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
            creationflags=windows_hide_flags(),
        )
    with connect() as db:
        set_meta(db, beat=time.time(), pid=process.pid)
        db.commit()
    # Collect it when it ends, or it stays as a zombie that still counts as running.
    threading.Thread(target=process.wait, daemon=True, name="documents-index-wait").start()
    return True


def keep_fresh(stop: threading.Event, first_after: int = 120, every: int = 1800) -> None:
    """For the desktop app: documents that came meanwhile are searchable without anyone having searched before."""
    wait = first_after
    while not stop.wait(wait):
        wait = every
        try:
            refresh()
        except Exception:
            logger.exception("Could not refresh the documents index")


def status() -> Dict[str, Any]:
    chosen = folders()
    with connect() as db:
        counts = dict(db.execute("SELECT state, COUNT(*) FROM files GROUP BY state").fetchall())
        running = is_running(db)
        problems = db.execute(
            "SELECT path, state, error FROM files WHERE state IN ('failed', 'big') ORDER BY path LIMIT 50"
        ).fetchall()
        pdf_error = get_meta(db, "pdf_error")
    return {
        "cloud": counts.get("cloud", 0),
        "empty": counts.get("empty", 0),
        "folders": [{"missing": not f.is_dir(), "path": str(f)} for f in chosen],
        "installed": model_mod.is_installed(),
        "note_folders": [str(f) for f in note_folders()],
        "pdf_error": pdf_error or None,
        "problems": [{"error": error, "path": path, "state": state} for path, state, error in problems],
        "ready": counts.get("ok", 0),
        "running": running,
        "waiting": counts.get("waiting", 0) + counts.get("reading", 0),
    }


# -- searching ----------------------------------------------------------------------


class _Words:
    """The word half for ``hybrid.fuse``, on SQLite's full-text index instead of one built in memory."""

    def __init__(self, db: sqlite3.Connection):
        self.db = db

    @staticmethod
    def _match(terms: Sequence[str]) -> str:
        return " OR ".join('"' + term.replace('"', "") + '"' for term in terms)

    def search(self, query: str) -> List[Tuple[int, float]]:
        terms = list(dict.fromkeys(hybrid.stem(w) for w in hybrid._raw_words(query)))
        if not terms:
            return []
        rows = self.db.execute(
            "SELECT rowid, bm25(words) FROM words WHERE words MATCH ? ORDER BY rank LIMIT ?",
            (self._match(terms), _LEXICAL_LIMIT),
        )
        return [(doc, -score) for doc, score in rows]

    def anchor(self, query: str) -> Tuple[List[str], List[str]]:
        known: List[str] = []
        absent: List[str] = []
        for term in dict.fromkeys(hybrid.stem(w) for w in hybrid._raw_words(query) if hybrid._informative(w)):
            found = self.db.execute("SELECT 1 FROM words WHERE words MATCH ? LIMIT 1", (self._match([term]),)).fetchone()
            (known if found else absent).append(term)
        return known, absent

    def has_all(self, doc: int, terms: Sequence[str]) -> bool:
        row = self.db.execute("SELECT stems FROM words WHERE rowid = ?", (doc,)).fetchone()
        return row is not None and set(terms) <= set(row[0].split())


_vectors: Tuple[Tuple[str, str], np.ndarray, np.ndarray] = (("", ""), np.zeros(0, np.int64), np.zeros((0, 1), np.float32))
_vectors_lock = threading.Lock()


def _all_vectors(db: sqlite3.Connection, dim: int) -> Tuple[np.ndarray, np.ndarray]:
    """``(chunk ids, matrix)``, kept in memory until the worker reports a change."""
    global _vectors
    key = (str(db_path()), get_meta(db, "generation"))
    with _vectors_lock:
        if _vectors[0] != key:
            rows = db.execute("SELECT id, vec FROM chunks ORDER BY id").fetchall()
            ids = np.array([row[0] for row in rows], dtype=np.int64)
            matrix = np.frombuffer(b"".join(row[1] for row in rows), dtype=np.float16).reshape(len(rows), dim)
            _vectors = (key, ids, matrix.astype(np.float32))
        return _vectors[1], _vectors[2]


def _snippet(text: str, query: str) -> str:
    """The part of the text where the words of the query are, else its beginning."""
    flat = " ".join(text.split())
    if len(flat) <= _SNIPPET:
        return flat
    wanted = {hybrid.stem(w) for w in hybrid._raw_words(query) if hybrid._informative(w)}
    at = [m.start() for m in re.finditer(r"\w+", flat) if hybrid.stem(m.group().lower().replace("ё", "е")) in wanted]
    # The window that holds the most of them.
    start = max(at, key=lambda pos: sum(pos <= other < pos + _SNIPPET for other in at), default=0)
    start = max(0, min(start - 40, len(flat) - _SNIPPET))
    start = flat.find(" ", start) + 1 if start else 0
    cut = flat[start:start + _SNIPPET].rsplit(" ", 1)[0]
    return f"{'…' if start else ''}{cut}…"


def search(query: str, limit: int = hybrid.DEFAULT_TOP_K, model: Optional[PotionModel] = None) -> Dict[str, Any]:
    """The best pages for ``query``; the index goes on being built meanwhile, ``waiting`` says how much is left."""
    model = model or model_mod.get_model()
    limit = max(1, min(limit, 50))
    results: List[Dict[str, Any]] = []
    with connect() as db:
        waiting = db.execute("SELECT COUNT(*) FROM files WHERE state IN ('waiting', 'reading')").fetchone()[0]
        if query.strip() and get_meta(db, "model") == f"{MODEL_ID}/{model.dim}/{VERSION}":
            ids, matrix = _all_vectors(db, model.dim)
            near = hybrid.vector_hits(matrix, model.encode(query), limit * hybrid.CANDIDATE_FACTOR)
            candidates = hybrid.fuse(_Words(db), query, [(int(ids[row]), cosine) for row, cosine in near])
            seen = set()
            for hit in hybrid.gate(candidates, THRESHOLD, limit * hybrid.CANDIDATE_FACTOR):
                row = db.execute(
                    "SELECT f.path, c.file_id, c.page, c.section, c.text FROM chunks c JOIN files f ON f.id = c.file_id "
                    "WHERE c.id = ?", (hit.doc,),
                ).fetchone()
                if row is None or (row[1], row[2], row[3]) in seen or sum(s[0] == row[1] for s in seen) >= PER_FILE:
                    continue
                path, file_id, page, section, text = row
                seen.add((file_id, page, section))
                results.append({
                    "file": os.path.basename(path), "matched_by": hit.matched_by, "page": page, "path": path,
                    "relevance": None if hit.relevance is None else round(hit.relevance, 4),
                    "section": section, "snippet": _snippet(text, query), "text": _whole(db, file_id, page, section, text),
                })
                if len(results) >= limit:
                    break
    return {"query": query, "results": results, "waiting": waiting}


def _whole(db: sqlite3.Connection, file_id: int, page: Optional[int], section: str, text: str) -> str:
    """The whole page or section around a hit when it is not too long."""
    parts = db.execute(
        "SELECT text FROM chunks WHERE file_id = ? AND page IS ? AND section = ? ORDER BY id", (file_id, page, section)
    ).fetchall()
    whole = "\n\n".join(part[0] for part in parts)
    return whole if len(whole) <= hybrid.SECTION_BUDGET else text
