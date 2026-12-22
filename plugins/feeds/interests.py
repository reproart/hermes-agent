"""Rank feed items by how close they are to what the user says they are interested in.

Runs on the local embedding model of the semantic-search plugin (installed with
``hermes semantic install``): no tokens, no network. Without the model everything here reports
"not available" and callers fall back to newest-first.

The interests are free text, one topic per line ("small language models", "Rust async",
"борщ и русская кухня"). An item's relevance is its similarity to the *closest* topic, so a
long list of unrelated topics does not dilute each other the way one averaged vector would.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Sequence

from .store import FeedStore

META_KEY = "interests"
MAX_INTERESTS_CHARS = 2000
ITEM_TEXT_CHARS = 600
DEFAULT_THRESHOLD = 0.30


def clean_interests(text: str) -> str:
    """One topic per non-empty line, trimmed, bounded."""
    lines = [" ".join(line.split()) for line in (text or "").splitlines()]
    return "\n".join(line for line in lines if line)[:MAX_INTERESTS_CHARS]


def get_interests(store: FeedStore) -> str:
    return store.get_meta(META_KEY)


def set_interests(store: FeedStore, text: str) -> str:
    cleaned = clean_interests(text)
    store.set_meta(META_KEY, cleaned)
    return cleaned


def _model():
    """The embedding model, or None when it is not installed (or cannot be loaded)."""
    try:
        from plugins.semantic_search.model import get_model, is_installed

        return get_model() if is_installed() else None
    except Exception:  # noqa: BLE001 — a missing/broken model must never break the feed list
        return None


def model_installed() -> bool:
    try:
        from plugins.semantic_search.model import is_installed

        return bool(is_installed())
    except Exception:  # noqa: BLE001
        return False


_MD_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")


def item_text(item: Dict[str, Any]) -> str:
    summary = _MD_LINK.sub(r"\1", item.get("summary") or "")[:ITEM_TEXT_CHARS]
    return f"{item.get('title') or ''}. {summary}".strip()


def score_items(items: Sequence[Dict[str, Any]], interests: str, *, model: Any = None, store: Optional[FeedStore] = None) -> Optional[List[float]]:
    """Relevance (0..1, the cosine to the closest topic) of each item, in order; None when it cannot be
    computed (no interests, or the model is not installed)."""
    topics = [line for line in clean_interests(interests).splitlines() if line]
    if not topics:
        return None
    model = model or _model()
    if model is None:
        return None
    import numpy as np

    topic_vectors = np.stack([model.encode(topic) for topic in topics])
    if store is not None and all("id" in item for item in items):
        # Cached vectors: no per-item embedding after the first time.
        from .vectors import vectors_for

        similarity = vectors_for(store, items, model) @ topic_vectors.T
        return [max(0.0, min(1.0, float(row.max()))) for row in similarity] if len(items) else []
    scores: List[float] = []
    for item in items:
        vector = model.encode(item_text(item))
        value = float((topic_vectors @ vector).max()) if vector.any() else 0.0
        scores.append(max(0.0, min(1.0, value)))
    return scores


def rank_items(
    items: Sequence[Dict[str, Any]], interests: str, *, model: Any = None, store: Optional[FeedStore] = None
) -> Optional[List[Dict[str, Any]]]:
    """Items with a ``relevance`` field, best first (ties keep the newest first); None when unavailable."""
    scores = score_items(items, interests, model=model, store=store)
    if scores is None:
        return None
    ranked = [{**item, "relevance": round(score, 4)} for item, score in zip(items, scores)]
    ranked.sort(key=lambda item: (-item["relevance"], -item["published"]))
    return ranked
