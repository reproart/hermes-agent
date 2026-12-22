"""Search the cards of every board: words (inflections and unfinished words included) and, when the local
embedding model is installed, meaning. Covers the title, the description, the comments and what an agent
handed back. There are at most a few thousand cards, so they are read and scored on the spot: no index to keep.
"""

from __future__ import annotations

import logging
import re
from contextlib import closing
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

from hermes_cli import kanban_db

log = logging.getLogger(__name__)

WORD_SHARE = 0.6  # share of the query's words a card must contain to match by words
MEANING = 0.35  # cosine that separates related from unrelated for this model (see semantic_search/hybrid.py)
SNIPPET_CHARS = 200
EMBED_CHARS = 600
_WORD = re.compile(r"\w+", re.U)


def _norm(text: str) -> str:
    return text.lower().replace("ё", "е")


def _matches(word: str, token: str) -> bool:
    """The token is the word, continues it ("нал" → "налоги"), or is another form of it ("налогов" → "налоги")."""
    if token.startswith(word):
        return True
    shorter = min(len(word), len(token))
    common = next((i for i in range(shorter) if word[i] != token[i]), shorter)
    if shorter >= 5:
        return common >= max(4, shorter - 2)
    return shorter >= 3 and common == shorter and len(word) - len(token) <= 2


def _word_share(query: str, text: str) -> float:
    """0..1: how much of the query the (normalized) text contains."""
    if query in text:
        return 1.0
    words = [w for w in _WORD.findall(query) if len(w) >= 2]
    if not words:
        return 0.0
    tokens = set(_WORD.findall(text))
    return sum(any(_matches(w, t) for t in tokens) for w in words) / len(words)


def _snippet(query: str, texts: List[str]) -> str:
    """The surroundings of the first match outside the title, else the beginning of the description."""
    words = [w for w in _WORD.findall(query) if len(w) >= 2]
    for raw in texts:
        text = " ".join(raw.split())
        hit = next((m for m in _WORD.finditer(_norm(text)) if any(_matches(w, m.group()) for w in words)), None)
        if hit:
            start = max(0, hit.start() - 60)
            return ("…" if start else "") + _clip(text[start:])
    return _clip(" ".join(texts[0].split())) if texts else ""


def _clip(text: str) -> str:
    return text if len(text) <= SNIPPET_CHARS else text[:SNIPPET_CHARS].rstrip() + "…"


def _model() -> Any:
    try:
        from plugins.semantic_search.model import get_model, is_installed

        return get_model() if is_installed() else None
    except Exception:  # noqa: BLE001 — without the model the words still work
        log.debug("card search: no embedding model", exc_info=True)
        return None


@lru_cache(maxsize=4096)
def _encode(model: Any, text: str) -> Any:
    return model.encode(text)


def _cards(slug: str) -> List[Tuple[Dict[str, Any], List[str]]]:
    """Every card of a board that is not archived, with its texts (description, results, comments)."""
    with closing(kanban_db.connect(board=slug)) as conn:
        texts: Dict[str, List[str]] = {}
        rows = conn.execute(
            "SELECT id, title, body, result, status, assignee, due_date, created_at FROM tasks WHERE status != 'archived'"
        ).fetchall()
        for row in rows:
            texts[row["id"]] = [t for t in (row["body"], row["result"]) if t]
        for sql in (
            "SELECT task_id, summary AS text FROM task_runs WHERE summary IS NOT NULL ORDER BY id DESC",
            "SELECT task_id, body AS text FROM task_comments ORDER BY id DESC",
        ):
            for row in conn.execute(sql):
                own = texts.get(row["task_id"])
                if own is not None and row["text"] and row["text"] not in own:
                    own.append(row["text"])
    return [(dict(row), texts[row["id"]]) for row in rows]


def search_cards(query: str, limit: int = 20, model: Optional[Any] = None) -> List[Dict[str, Any]]:
    wanted = _norm(" ".join(query.split()))
    if not wanted:
        return []
    model = model or _model()
    vector = model.encode(query) if model is not None else None

    scored = []
    for board in kanban_db.list_boards(include_archived=False):
        slug = board["slug"]
        try:
            cards = _cards(slug)
        except Exception:  # noqa: BLE001 — one unreadable board must not hide the others
            log.warning("card search: board %s skipped", slug, exc_info=True)
            continue
        for card, texts in cards:
            title = _norm(card["title"])
            in_title = _word_share(wanted, title)
            words = 1.0 if wanted == card["id"] else _word_share(wanted, "\n".join([title, *map(_norm, texts)]))
            meaning = 0.0
            if vector is not None:
                about = f"{card['title']}. {texts[0] if texts else ''}"[:EMBED_CHARS]
                meaning = max(0.0, float(_encode(model, about) @ vector))
            if words < WORD_SHARE and meaning < MEANING:
                continue
            # Words weigh more than meaning, the title more than the rest; open cards go before equal closed ones.
            score = words + in_title + meaning - (0.2 if card["status"] == "done" else 0.0)
            scored.append((score, card["created_at"] or 0, slug, card, texts))
    scored.sort(key=lambda row: (-row[0], -row[1]))
    return [
        {
            "id": card["id"],
            "board": slug,
            "title": card["title"],
            "status": card["status"],
            "assignee": card["assignee"],
            "due_date": card["due_date"],
            "snippet": _snippet(wanted, texts),
        }
        for _score, _created, slug, card, texts in scored[: max(1, min(int(limit), 50))]
    ]
