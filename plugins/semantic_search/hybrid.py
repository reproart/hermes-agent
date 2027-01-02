"""Hybrid retrieval over chunks: vectors + BM25 words, fused with RRF for ORDER, gated for RELEVANCE.

After rebox's hybrid-search.ts (itself after go_proxy_min's internal/semantic/search.go):

- RRF fuses ranks, so the top hit scores ~1 whatever you search for: it orders, it never says
  "this is relevant".
- The cosine gate decides relevance: an unrelated query scores low however the index looks. (0.35 is
  the gate that separates answerable from unanswerable questions for potion-multilingual-128M: on
  rebox's golden set answerable questions top out at 0.40..0.77, unrelated ones at 0.16..0.28.)
- Cosine alone loses exact matches (a short query against a long section, a name), so a chunk also
  passes when BM25 ranks it near the top AND it contains every informative query word; one shared
  rare word is not enough.
- A hit is expanded back to its whole section when that fits the budget: a chunk is an indexing
  artefact, piece 3 of 5 answers half a question.

Word matching uses a light prefix "stem" (no stemmer dependency): "заметка", "заметки", "заметке" all
become "замет". It is a recall aid for the words half only; the meaning half does not need it.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from typing import Optional, Sequence

import numpy as np

RRF_K = 60
RRF_ALPHA = 0.5
DEFAULT_COSINE_THRESHOLD = 0.35
DEFAULT_TOP_K = 6
CANDIDATE_FACTOR = 4
SECTION_BUDGET = 4000
BM25_K1 = 1.2
BM25_B = 0.75

_STOPWORDS = frozenset(
    (
        "the and for are but not you all any can had her was one our out has his how its may new now see two way who did get "
        "let put say she too use what when where which while with this that from have they will would there their about into "
        "than then them these those been being does doing more most other some such only also just very should could "
        "как что это для или при так все его она они оно был была было были быть если чтобы когда где кто чем там тут "
        "уже ещё еще его её ее ним них нам вам вас нас мне меня тебя себя этот эта эти тот той тем того этом этой "
        "который которая которое которые также тоже лишь даже очень можно нужно надо есть нет без под над через после перед "
        "сколько какой какая какое какие каких каком какую почему зачем куда откуда делать why whom whose"
    ).split()
)
_WORD = re.compile(r"\w+", re.UNICODE)


def _raw_words(text: str) -> list[str]:
    return _WORD.findall(text.lower().replace("ё", "е"))


def stem(word: str) -> str:
    if len(word) <= 4:
        return word
    return word[: max(4, min(len(word) - 1, 5))]


def _informative(word: str) -> bool:
    return (len(word) >= 3 or word.isdigit()) and word not in _STOPWORDS


def informative_stems(text: str) -> Counter:
    """The stems of the words that say something, with how many times each is there."""
    return Counter(stem(w) for w in _raw_words(text) if _informative(w))


class Bm25:
    """BM25 over the stems of a list of texts."""

    def __init__(self, texts: Sequence[str]):
        self.tf: list[Counter] = []
        self.length: list[int] = []
        self.df: Counter = Counter()
        for text in texts:
            words = [stem(w) for w in _raw_words(text)]
            tf = Counter(words)
            self.tf.append(tf)
            self.length.append(len(words))
            self.df.update(tf.keys())
        self.avg = (sum(self.length) / len(self.length)) if self.length else 0.0

    def search(self, query: str) -> list[tuple[int, float]]:
        """(doc, score), best first."""
        terms = list(dict.fromkeys(stem(w) for w in _raw_words(query)))
        n = len(self.tf)
        scored: list[tuple[int, float]] = []
        for doc, tf in enumerate(self.tf):
            score = 0.0
            for term in terms:
                f = tf.get(term)
                if not f:
                    continue
                df = self.df.get(term, 0)
                idf = math.log(1 + (n - df + 0.5) / (df + 0.5))
                score += idf * f * (BM25_K1 + 1) / (f + BM25_K1 * (1 - BM25_B + BM25_B * self.length[doc] / (self.avg or 1)))
            if score > 0:
                scored.append((doc, score))
        scored.sort(key=lambda pair: -pair[1])
        return scored

    def anchor(self, query: str) -> tuple[list[str], list[str]]:
        """The query's informative stems: (those the corpus knows, those it has never seen)."""
        informative = list(dict.fromkeys(stem(w) for w in _raw_words(query) if _informative(w)))
        return [t for t in informative if t in self.df], [t for t in informative if t not in self.df]

    def has_all(self, doc: int, terms: Sequence[str]) -> bool:
        return all(t in self.tf[doc] for t in terms)


@dataclass
class Candidate:
    doc: int
    score: float  # RRF, 0..1: ordering only
    relevance: Optional[float]  # cosine, None when the vector search did not return it
    lexical_rank: int  # -1 when BM25 did not score it
    covers: bool


@dataclass
class Hit:
    doc: int
    score: float
    relevance: Optional[float]
    matched_by: str  # "meaning" | "words"


def fuse(bm25: Bm25, query: str, vector_hits: Sequence[tuple[int, float]]) -> list[Candidate]:
    """Fuse the vector ranking (doc, cosine; best first) with BM25 into candidates by fused score."""
    lexical = bm25.search(query)
    lex_rank = {doc: rank for rank, (doc, _s) in enumerate(lexical)}
    vec_rank = {doc: rank for rank, (doc, _c) in enumerate(vector_hits)}
    cosine = dict(vector_hits)
    terms, absent = bm25.anchor(query)
    anchored = bool(terms) and not absent
    out: list[Candidate] = []
    for doc in set(vec_rank) | set(lex_rank):
        score = 0.0
        if doc in vec_rank:
            score += RRF_ALPHA / (RRF_K + vec_rank[doc])
        if doc in lex_rank:
            score += (1 - RRF_ALPHA) / (RRF_K + lex_rank[doc])
        out.append(
            Candidate(
                doc=doc,
                score=score * RRF_K,  # 1.0 = rank 0 in both lists
                relevance=cosine.get(doc),
                lexical_rank=lex_rank.get(doc, -1),
                covers=anchored and bm25.has_all(doc, terms),
            )
        )
    out.sort(key=lambda c: -c.score)
    return out


def gate(candidates: Sequence[Candidate], threshold: Optional[float], top_k: int) -> list[Hit]:
    """First top_k candidates (fused order) that pass EITHER half: cosine >= threshold, or
    BM25 rank < top_k and every informative query word present."""
    kept: list[Hit] = []
    for c in candidates:
        if len(kept) >= top_k:
            break
        meaning = threshold is None or (c.relevance or 0.0) >= threshold
        words = c.covers and 0 <= c.lexical_rank < top_k
        if meaning or words:
            kept.append(Hit(c.doc, c.score, c.relevance, "meaning" if meaning else "words"))
    return kept


def vector_hits(vectors: np.ndarray, query_vec: np.ndarray, limit: int) -> list[tuple[int, float]]:
    """Top *limit* (row, cosine) by dot product (rows and query are unit length)."""
    if vectors.shape[0] == 0:
        return []
    sims = vectors @ query_vec
    limit = min(limit, sims.shape[0])
    top = np.argpartition(-sims, limit - 1)[:limit]
    top = top[np.argsort(-sims[top])]
    return [(int(i), float(sims[i])) for i in top]
