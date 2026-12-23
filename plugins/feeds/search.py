"""Search the feed items already fetched: meaning (local model, cached vectors) plus words.

The point is that the agent answers "what did my feeds say about smart homes?" from what is already
in feeds.db, instead of going back to the internet for it.
"""

from __future__ import annotations

import re
import time
from typing import Any, Dict, List, Optional

from .store import FeedStore

CANDIDATE_CAP = 4000
SNIPPET_CHARS = 260
DEFAULT_THRESHOLD = 0.25  # cosine to the closest topic; the same scale as the interests filter
WORD_THRESHOLD = 0.6  # share of a topic's words an item must contain to count as a word match
_SPLIT_TOPICS = re.compile(r"[\n,;]+|\s+(?:or|или|and/or)\s+", re.I)
_WORD = re.compile(r"\w+", re.U)


def split_topics(query: str) -> List[str]:
    """A query may list several topics (comma/newline/"or"-separated); each is matched on its own."""
    topics = [" ".join(part.split()) for part in _SPLIT_TOPICS.split(query or "")]
    return [t for t in topics if len(t) >= 2][:8]


def _same_word(word: str, token: str) -> bool:
    """The same word allowing for inflection: they share a long enough prefix ("умного"/"умный",
    "дома"/"дом", "homes"/"home"); short words must match as a whole prefix."""
    shorter = min(len(word), len(token))
    need = shorter if shorter <= 4 else shorter - 2
    if need < 3:
        return False
    common = 0
    for a, b in zip(word, token):
        if a != b:
            break
        common += 1
    return common >= need


def _tokens(text: str) -> List[str]:
    return _WORD.findall((text or "").lower())


def _index(tokens: List[str]) -> Dict[str, List[str]]:
    """Tokens by their first three letters, so a query word is compared with a handful, not all of them."""
    buckets: Dict[str, List[str]] = {}
    for token in tokens:
        buckets.setdefault(token[:3], []).append(token)
    return buckets


def word_score(topic: str, item_tokens: List[str], index: Optional[Dict[str, List[str]]] = None) -> float:
    """Share of the topic's words (3+ letters) that occur in the item, counting inflections."""
    words = [w for w in _tokens(topic) if len(w) >= 3]
    if not words:
        return 0.0
    index = index if index is not None else _index(item_tokens)
    hits = sum(1 for w in words if any(_same_word(w, tok) for tok in index.get(w[:3], ())))
    return hits / len(words)


def _item_haystack(item: Dict[str, Any]) -> str:
    return f"{item.get('title') or ''} {item.get('summary') or ''} {(item.get('article') or '')[:2000]}"


def _snippet(item: Dict[str, Any]) -> str:
    text = " ".join((item.get("summary") or item.get("article") or "").split())
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    return text if len(text) <= SNIPPET_CHARS else text[: SNIPPET_CHARS - 1].rstrip() + "…"


def match_items(
    store: FeedStore, items: List[Dict[str, Any]], query: str, *, model: Any = None, threshold: float = DEFAULT_THRESHOLD
) -> List[Dict[str, Any]]:
    """Which of ``items`` are about one of the query's topics, in order: ``item``, ``meaning`` and ``words`` (0..1)."""
    topics = split_topics(query)
    if not topics or not items:
        return []
    if model is None:
        from .interests import _model

        model = _model()

    cos: Optional[List[float]] = None
    if model is not None:
        import numpy as np

        from .vectors import vectors_for

        topic_vectors = np.stack([model.encode(t) for t in topics])
        cos = [max(0.0, float(v)) for v in (vectors_for(store, items, model) @ topic_vectors.T).max(axis=1)]

    matches = []
    for index, item in enumerate(items):
        tokens = _tokens(_item_haystack(item))
        buckets = _index(tokens)
        words = max(word_score(t, tokens, buckets) for t in topics)
        meaning = cos[index] if cos is not None else 0.0
        if meaning >= threshold or words >= WORD_THRESHOLD:
            matches.append({"item": item, "meaning": meaning, "words": words})
    return matches


def search_items(
    store: FeedStore,
    query: str,
    *,
    group: str = "",
    feed: Optional[int] = None,
    days: Optional[float] = None,
    unread: bool = False,
    limit: int = 10,
    model: Any = None,
    threshold: float = DEFAULT_THRESHOLD,
) -> Dict[str, Any]:
    """Best matches for *query* among the stored items, each with a 0..1 ``relevance``."""
    topics = split_topics(query)
    if not topics:
        return {"results": [], "searched": 0, "semantic": False, "unindexed": 0}
    since = time.time() - days * 86400 if days else None
    items = store.list_items(unread=unread, limit=CANDIDATE_CAP, feed=feed, group=group, since=since)
    if not items:
        return {"results": [], "searched": 0, "semantic": False, "unindexed": 0}

    if model is None:
        from .interests import _model

        model = _model()

    scored = [
        (m["meaning"] + 0.3 * m["words"], m["meaning"], m["words"], m["item"])
        for m in match_items(store, items, query, model=model, threshold=threshold)
    ]
    scored.sort(key=lambda row: (-row[0], -row[3]["published"]))
    unindexed = 0
    if model is not None:
        from .vectors import model_tag

        unindexed = store.count_without_vectors(model_tag(model))

    results = []
    for score, meaning, words, item in scored[: max(1, min(int(limit), 30))]:
        results.append(
            {
                "id": item["id"],
                "title": item["title"],
                "url": item["url"],
                "feed": item["feed_title"],
                "group": item["group_name"],
                "published": time.strftime("%Y-%m-%d", time.localtime(item["published"])),
                "read": bool(item["read"]),
                "relevance": round(min(1.0, score), 3),
                "matched_by": "meaning+words" if meaning >= threshold and words >= WORD_THRESHOLD else ("meaning" if meaning >= threshold else "words"),
                "snippet": _snippet(item),
            }
        )
    return {"results": results, "searched": len(items), "semantic": model is not None, "unindexed": unindexed, "total_matches": len(scored)}
