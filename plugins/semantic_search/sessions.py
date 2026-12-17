"""Meaning-based hits for ``session_search`` (past conversations).

``session_search`` is FTS5: words, no stemming, every word must match. This plugin registers a
result augmenter (``tools.session_search_tool.register_result_augmenter``) that adds messages
whose *meaning* is close to the query and fuses them with the FTS5 hits (RRF), using the same
local embedding model and the same relevance gate as the notes search.

The vectors live next to the state database, per database, in
``<HERMES_HOME>/semantic/sessions-<id>/`` (``ids.npy``, ``vectors.npy``, ``state.json``), and
are built incrementally: only messages newer than the last indexed one are embedded. A small
backlog is embedded inside the search call; a large one (first use on a long history) in a
background thread, while searches use what is indexed so far. Nothing changes without the
model: no model, no augmenting, ``session_search`` behaves exactly as before.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from . import hybrid
from .index import semantic_root
from .model import MODEL_ID, get_model, is_installed

logger = logging.getLogger(__name__)

STATE_VERSION = 1
CHUNK_CHARS = 1000  # one vector per this many characters of a message ...
MAX_CHUNKS = 3  # ... up to this many (the start of a long message carries its topic)
MIN_CHARS = 12
BATCH = 5000
INLINE_LIMIT = 1500  # a backlog up to this size is embedded inside the search call
SAVE_EVERY_BATCHES = 5
CANDIDATES = 60
GATE = hybrid.DEFAULT_COSINE_THRESHOLD


def enabled() -> bool:
    try:
        from hermes_cli.config import load_config

        value = (load_config().get("semantic_search") or {}).get("sessions", True)
        return bool(value)
    except Exception:  # noqa: BLE001
        return True


def _chunks(content: str) -> List[str]:
    text = content.strip()
    pieces = [text[i : i + CHUNK_CHARS] for i in range(0, min(len(text), CHUNK_CHARS * MAX_CHUNKS), CHUNK_CHARS)]
    return [p for n, p in enumerate(pieces) if n == 0 or len(p.strip()) >= MIN_CHARS]


class SessionVectors:
    """The embedding index of one session database."""

    def __init__(self, db_path: Path):
        key = hashlib.sha1(str(Path(db_path).resolve()).encode("utf-8")).hexdigest()[:10]
        self.dir = semantic_root() / f"sessions-{key}"
        self.lock = threading.RLock()
        self.ids = np.zeros(0, dtype=np.int64)
        self.vectors = np.zeros((0, 256), dtype=np.float32)
        self.last_id = 0
        self.worker: Optional[threading.Thread] = None
        self._unsaved = 0
        self._load()

    # -- persistence --------------------------------------------------------------------------

    def _load(self) -> None:
        try:
            state = json.loads((self.dir / "state.json").read_text(encoding="utf-8"))
            if state.get("version") != STATE_VERSION or state.get("model") != MODEL_ID:
                return
            ids = np.load(self.dir / "ids.npy")
            vectors = np.load(self.dir / "vectors.npy")
            if vectors.dtype == np.float32 and vectors.ndim == 2 and ids.shape[0] == vectors.shape[0]:
                self.ids, self.vectors, self.last_id = ids.astype(np.int64), vectors, int(state["last_id"])
        except (OSError, ValueError, KeyError):
            return

    def save(self) -> None:
        with self.lock:
            self.dir.mkdir(parents=True, exist_ok=True)
            for name, array in (("ids", self.ids), ("vectors", self.vectors)):
                tmp = self.dir / f"{name}.tmp.npy"
                np.save(tmp, array)
                os.replace(tmp, self.dir / f"{name}.npy")
            state = {"version": STATE_VERSION, "model": MODEL_ID, "last_id": self.last_id}
            (self.dir / "state.json").write_text(json.dumps(state), encoding="utf-8")
            self._unsaved = 0

    # -- building -----------------------------------------------------------------------------

    def add(self, rows: List[Dict[str, Any]], model) -> None:
        """Embed *rows* (``id``/``content`` dicts, oldest first) and append them."""
        new_ids: List[int] = []
        new_texts: List[str] = []
        for row in rows:
            for piece in _chunks(str(row["content"])):
                new_ids.append(int(row["id"]))
                new_texts.append(piece)
        vectors = (
            np.stack([model.encode(t) for t in new_texts]).astype(np.float32)
            if new_texts else np.zeros((0, model.dim), dtype=np.float32)
        )
        with self.lock:
            if vectors.shape[0]:
                self.ids = np.concatenate([self.ids, np.asarray(new_ids, dtype=np.int64)])
                self.vectors = np.concatenate([self.vectors, vectors]) if self.vectors.shape[0] else vectors
            if rows:
                self.last_id = int(rows[-1]["id"])
            self._unsaved += 1

    def ensure_synced(self, db, model) -> None:
        with self.lock:
            if self.worker and self.worker.is_alive():
                return  # the background build is already working through the backlog
            rows = db.messages_for_indexing(self.last_id, INLINE_LIMIT + 1)
            if not rows:
                return
            if len(rows) <= INLINE_LIMIT:
                self.add(rows, model)
                self.save()
                return
            self.worker = threading.Thread(
                target=self._build_in_background, args=(Path(db.db_path), model), name="semantic-sessions", daemon=True
            )
            self.worker.start()

    def _build_in_background(self, db_path: Path, model) -> None:
        from hermes_state import SessionDB

        try:
            db = SessionDB(db_path=db_path, read_only=True)
        except Exception:  # noqa: BLE001
            logger.warning("semantic-search: cannot open %s for indexing", db_path, exc_info=True)
            return
        try:
            batches = 0
            while True:
                rows = db.messages_for_indexing(self.last_id, BATCH)
                if not rows:
                    break
                self.add(rows, model)
                batches += 1
                if batches % SAVE_EVERY_BATCHES == 0:
                    self.save()
            self.save()
        except Exception:  # noqa: BLE001
            logger.warning("semantic-search: session indexing stopped", exc_info=True)
            try:
                self.save()
            except Exception:  # noqa: BLE001
                pass
        finally:
            try:
                db.close()
            except Exception:  # noqa: BLE001
                pass

    # -- searching ----------------------------------------------------------------------------

    def search(self, query_vec: np.ndarray, limit: int) -> List[Tuple[int, float]]:
        """(message id, cosine) best first, one entry per message (its best chunk)."""
        with self.lock:
            ids, vectors = self.ids, self.vectors
        if not ids.shape[0]:
            return []
        best: Dict[int, float] = {}
        for row, cos in hybrid.vector_hits(vectors, query_vec, limit * 3):
            mid = int(ids[row])
            if cos > best.get(mid, -1.0):
                best[mid] = cos
        return sorted(best.items(), key=lambda kv: -kv[1])[:limit]


_INDEXES: Dict[str, SessionVectors] = {}
_INDEXES_LOCK = threading.Lock()


def get_index(db_path: Path) -> SessionVectors:
    key = str(Path(db_path).resolve())
    with _INDEXES_LOCK:
        index = _INDEXES.get(key)
        if index is None:
            index = _INDEXES[key] = SessionVectors(Path(db_path))
        return index


def forget_indexes() -> None:
    """Drop the in-process cache (tests)."""
    with _INDEXES_LOCK:
        _INDEXES.clear()


def augment(
    *,
    db,
    query: str,
    role_filter: Optional[List[str]],
    exclude_sources: Optional[List[str]],
    limit: int,
    results: List[Dict[str, Any]],
) -> Optional[List[Dict[str, Any]]]:
    """Add messages close in meaning to *query* to the FTS5 *results* (RRF-fused, best first)."""
    if not enabled() or not is_installed():
        return None
    model = get_model()
    index = get_index(db.db_path)
    index.ensure_synced(db, model)

    hits = [(mid, cos) for mid, cos in index.search(model.encode(query), CANDIDATES) if cos >= GATE]
    if not hits:
        return None

    fts_ids = {int(r["id"]): rank for rank, r in enumerate(results)}
    extra_ids = [mid for mid, _cos in hits if mid not in fts_ids]
    rows: Dict[int, Dict[str, Any]] = {int(r["id"]): r for r in results}
    for row in db.search_rows_by_ids(extra_ids, exclude_sources=exclude_sources, role_filter=role_filter):
        rows[int(row["id"])] = row

    vec_rank = {mid: rank for rank, (mid, _cos) in enumerate(m for m in hits if m[0] in rows)}
    scored: List[Tuple[float, int]] = []
    for mid in rows:
        score = 0.0
        if mid in fts_ids:
            score += hybrid.RRF_ALPHA / (hybrid.RRF_K + fts_ids[mid])
        if mid in vec_rank:
            score += (1 - hybrid.RRF_ALPHA) / (hybrid.RRF_K + vec_rank[mid])
        scored.append((score, mid))
    scored.sort(key=lambda pair: -pair[0])
    return [rows[mid] for _score, mid in scored[:limit]]
