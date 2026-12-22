"""Cached embedding vectors of feed items (title + summary), made by the semantic-search model.

Embedding costs ~5 ms per item, so ranking or searching thousands of items on the fly takes many
seconds. Each item is embedded once (when a scan brings it in, or lazily the first time it is needed)
and the float32 vector is kept in feeds.db, tagged with the model so a different model recomputes.
"""

from __future__ import annotations

import time
from typing import Any, Dict, List, Optional, Sequence

import numpy as np

from .store import FeedStore

BATCH = 200


def _dim(model: Any) -> int:
    dim = getattr(model, "dim", None)
    return int(dim) if dim else int(len(model.encode("a")))


def model_tag(model: Any) -> str:
    return f"potion-multilingual-128M:{_dim(model)}"


def item_text(item: Dict[str, Any]) -> str:
    from .interests import item_text as text

    return text(item)


def fill_vectors(store: FeedStore, model: Any, *, max_seconds: float = 4.0) -> int:
    """Embed items that have no vector yet, newest first, for at most ``max_seconds``. Returns how many
    items still lack one (0 = everything is embedded)."""
    tag = model_tag(model)
    deadline = time.monotonic() + max_seconds
    while True:
        batch = store.items_missing_vectors(tag, limit=BATCH)
        if not batch:
            return 0
        pairs = [(item["id"], model.encode(item_text(item)).astype(np.float32).tobytes()) for item in batch]
        store.set_vectors(pairs, tag)
        if time.monotonic() >= deadline:
            return store.count_without_vectors(tag)


def vectors_for(store: FeedStore, items: Sequence[Dict[str, Any]], model: Any, *, max_seconds: float = 4.0) -> np.ndarray:
    """A (len(items), dim) matrix of unit vectors in item order. Missing vectors are made now (within
    ``max_seconds``, then stored); items still without one get zeros (they score 0)."""
    tag = model_tag(model)
    ids = [int(item["id"]) for item in items]
    have = store.get_vectors(ids, tag)
    missing = [item for item in items if int(item["id"]) not in have]
    if missing:
        deadline = time.monotonic() + max_seconds
        made = []
        for item in missing:
            if time.monotonic() >= deadline:
                break
            made.append((int(item["id"]), model.encode(item_text(item)).astype(np.float32).tobytes()))
        store.set_vectors(made, tag)
        have.update(dict(made))
    dim = _dim(model)
    matrix = np.zeros((len(items), dim), dtype=np.float32)
    for row, item_id in enumerate(ids):
        blob = have.get(item_id)
        if blob:
            matrix[row] = np.frombuffer(blob, dtype=np.float32)
    return matrix
