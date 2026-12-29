"""The shared-notes protocol (``notes-protocol/1.1``): ``search_notes`` and ``read_note`` over the notes library, with
the system block that comes with them, exactly as a "notes" adapter is trained with them (gb10-repo,
native/train/notes: protocol.py and PROTOCOL.md). The same tools in Hermes and Rebox, so one adapter serves both.

They search the same index as ``semantic_search`` (chunks, potion-multilingual-128M + BM25, the cosine gate) and
answer in the protocol's shape: per hit the note's id (its path inside the library, NFC), title, folder, date, tags,
section, at most 1,200 characters of text, who wrote it and how it matched. Off unless ``semantic_search.notes_protocol``
is true in config.yaml: a model trained on the protocol should see these tools, others keep ``semantic_search``.
Keep TOOLS and SYSTEM identical to gb10's protocol.py.
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from datetime import datetime
from pathlib import Path
from typing import Optional

VERSION = "notes-protocol/1.1"
SEARCH = "search_notes"
READ = "read_note"
DEFAULT_LIMIT = 6
MAX_LIMIT = 20
RESULT_CHARS = 1200
READ_CHARS = 30_000
EXACT_AROUND = 300

SYSTEM = (
    "## Shared notes\n"
    "You and the user keep a shared library of notes: Markdown files in folders, written by both of you. It holds "
    "what the user knows, decided and plans: projects, people, places, purchases, settings, ideas. Look in it before "
    "answering anything about the user or their affairs, even when they do not mention notes; answer general "
    f"knowledge from what you know. {SEARCH} finds notes by meaning and words (query), by an exact piece of text "
    "(exact: a name, a number, a code) and by #tags (tags; alone, it lists the newest notes with them); "
    f"{READ} reads one note whole. Search again with other words, in the other language, or by a tag when the "
    "first search misses. A note may be out of date or someone's opinion (written_by says who wrote it). Say which "
    "note an answer comes from; when the notes do not have it, say so instead of guessing.\n\n"
    # 1.1: how to search
    "How to search: a few key words work better than the whole question. The notes may be written in another "
    "language than the question: search in that language too. For a name, a model, a number or a code, also try "
    "exact. A hit shows only the matching part of a note: when the right note is found but that part does not hold "
    f"the answer, read the note with {READ} before deciding. Say the notes do not have something only after another "
    'wording or language and a read of the most likely note. A question about "my", "our", "I noted", or about '
    "settings, limits and plans, is about the user's notes, not about you or this chat."
)

SEARCH_SCHEMA = {
    "name": SEARCH,
    "description": (
        "Search the shared notes library. query: by meaning and words, in any language. exact: notes "
        "containing this text (case does not matter). tags: only notes with these #tags and without those "
        "written -#tag; with neither query nor exact, the newest notes with them. Returns for each hit the "
        "note's id, title, folder, date, tags, the section and its text, who wrote it and how it matched; "
        f"read the whole note with {READ}."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "What to look for, as a question or phrase."},
            "exact": {"type": "string", "description": "A piece of text the note must contain."},
            "tags": {
                "type": "array",
                "items": {"type": "string"},
                "description": 'Only notes with these #tags, and without those written -#tag, e.g. ["#trip", "-#done"].',
            },
            "limit": {"type": "integer", "description": f"Maximum results (default {DEFAULT_LIMIT}, at most {MAX_LIMIT})."},
        },
        "required": [],
    },
}

READ_SCHEMA = {
    "name": READ,
    "description": f"Read one note whole, by the id from {SEARCH}.",
    "parameters": {
        "type": "object",
        "properties": {"id": {"type": "string", "description": f"The note id from a {SEARCH} result."}},
        "required": ["id"],
    },
}

_HEADING = re.compile(r"^#{1,6}[ \t]+(.+?)[ \t#]*$")


def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def _fold(text: str) -> str:
    return _nfc(text).lower().replace("ё", "е")


def _limit(value: object) -> int:
    try:
        return max(1, min(int(value or DEFAULT_LIMIT), MAX_LIMIT))
    except (TypeError, ValueError):
        return DEFAULT_LIMIT


def enabled() -> bool:
    try:
        from hermes_cli.config import load_config

        return bool((load_config().get("semantic_search") or {}).get("notes_protocol"))
    except Exception:  # noqa: BLE001 — a broken config must not break the tool list
        return False


def check_notes_protocol() -> bool:
    """On when asked for in config.yaml, with a notes library configured and the embedding model installed."""
    from .tool import check_semantic_search, configured_folders

    try:
        return enabled() and bool(configured_folders()) and check_semantic_search()
    except Exception:  # noqa: BLE001
        return False


class _Library:
    """The configured notes folders as one library: a note's id is its path inside its folder, prefixed with the
    folder's name when there are several."""

    def __init__(self, folders: list[Path]):
        self.folders = [f for f in folders if f.is_dir()]
        self.several = len(self.folders) > 1

    def id_of(self, folder: Path, rel: str) -> str:
        return _nfc(f"{folder.name}/{rel}" if self.several else rel)

    def notes(self):
        """(folder, rel, mtime_ns) of every note file."""
        from .index import scan

        for folder in self.folders:
            for rel, (changed, _size) in scan(folder).files.items():
                yield folder, rel, changed

    def locate(self, note_id: str) -> Optional[tuple]:
        """(folder, rel) of an id, or of a title / file name that names exactly one note."""
        want = _nfc(str(note_id or "").strip().strip("/"))
        if not want:
            return None
        same = []
        for folder, rel, _changed in self.notes():
            nid = self.id_of(folder, rel)
            if nid == want:
                return folder, rel
            name = rel.rsplit("/", 1)[-1]
            if _fold(name) == _fold(want) or _fold(os.path.splitext(name)[0]) == _fold(want):
                same.append((folder, rel))
        return same[0] if len(same) == 1 else None


def _result(lib: _Library, folder: Path, rel: str, changed_ns: int, tags, section: str, text: str, written_by, matched_by,
            relevance=None) -> dict:
    if len(text) > RESULT_CHARS:
        text = text[:RESULT_CHARS].rstrip() + " …"
    nid = lib.id_of(folder, rel)
    name = nid.rsplit("/", 1)[-1]
    out = {
        "id": nid,
        "title": os.path.splitext(name)[0],
        "folder": nid.rpartition("/")[0],
        "date": datetime.fromtimestamp(changed_ns / 1e9).strftime("%Y-%m-%d"),
        "tags": sorted(tags),
        "section": section,
        "text": text,
        "written_by": list(written_by) or ["the user"],
        "matched_by": matched_by,
    }
    if relevance is not None:
        out["relevance"] = round(float(relevance), 3)
    return out


def _query(lib: _Library, query: str, tags, limit: int, only: Optional[set] = None) -> list:
    """The hybrid search of the index, a hit expanded to its section only when that fits RESULT_CHARS."""
    from plugins.note_authorship.tags import parse_filter, passes

    from . import hybrid
    from .index import Index
    from .model import get_model

    model = get_model()
    have, lack = parse_filter(tags)
    hits = []
    per_folder = []
    for folder in lib.folders:
        hits = []
        index = Index.load(folder.resolve()).sync(model)
        if not index.chunks:
            continue
        allowed = {r for r, info in index.files.items() if passes(info.get("tags", []), have, lack)} if have or lack else None
        if only is not None:
            mine = {r for r in index.files if lib.id_of(folder, r) in only}
            allowed = mine if allowed is None else allowed & mine
        wanted = len(index.chunks) if allowed is not None else limit * hybrid.CANDIDATE_FACTOR
        candidates = hybrid.fuse(index._lexical(), query, hybrid.vector_hits(index.vectors, model.encode(query), wanted))
        if allowed is not None:
            candidates = [c for c in candidates if index.chunks[c.doc]["file"] in allowed]
        seen = set()
        for hit in hybrid.gate(candidates, hybrid.DEFAULT_COSINE_THRESHOLD, limit * 2):
            chunk = index.chunks[hit.doc]
            key = (chunk["file"], chunk["section_index"])
            if key in seen:
                continue
            seen.add(key)
            info = index.files[chunk["file"]]
            siblings = [c for c in index.chunks[info["start"]:info["start"] + info["count"]]
                        if c["section_index"] == chunk["section_index"]]
            whole = "\n\n".join(c["text"] for c in siblings)
            text, by = (whole, [n for c in siblings for n in c["by"]]) if len(whole) <= RESULT_CHARS else (chunk["text"], chunk["by"])
            hits.append((hit.relevance or 0.0, hit.score, _result(
                lib, folder, chunk["file"], info["mtime_ns"], info.get("tags", []), chunk["section"], text,
                dict.fromkeys(by), hit.matched_by, hit.relevance)))
            if len(hits) >= limit:
                break
        per_folder.append(hits)
    if len(per_folder) == 1:  # one library: the gate's order, as gb10's library.py
        return [h[2] for h in per_folder[0][:limit]]
    merged = sorted((h for hits in per_folder for h in hits), key=lambda h: (h[0], h[1]), reverse=True)
    return [h[2] for h in merged[:limit]]


def _exact(lib: _Library, needle: str, tags, limit: int) -> list:
    from plugins.note_authorship.tags import parse_filter, passes, tags_of

    from .index import _read_text, _Writers

    have, lack = parse_filter(tags)
    want = _fold(needle.strip())
    found = []
    for folder, rel, changed in lib.notes():
        text = _nfc(_read_text(folder / rel))
        own = tags_of(text)
        if (have or lack) and not passes(own, have, lack):
            continue
        hay = _fold(text)
        at = hay.find(want)
        if at < 0 and want not in _fold(rel.rsplit("/", 1)[-1]):
            continue
        found.append((changed, folder, rel, text, own, max(at, 0), hay.count(want)))
    found.sort(key=lambda f: -f[0])
    out = []
    for changed, folder, rel, text, own, at, count in found[:limit]:
        lo, hi = max(0, at - EXACT_AROUND), min(len(text), at + len(want) + EXACT_AROUND)
        piece = ("… " if lo else "") + text[lo:hi].strip() + (" …" if hi < len(text) else "")
        section = ""
        for line in text[:at].split("\n"):
            m = _HEADING.match(line)
            if m:
                section = m.group(1).strip()
        r = _result(lib, folder, rel, changed, own, section, piece, _Writers(folder / rel).of(piece), "exact")
        r["matches"] = count
        out.append(r)
    return out


def _by_tags(lib: _Library, tags, limit: int) -> list:
    from plugins.note_authorship.tags import parse_filter, passes, tags_of

    from .index import _read_text, _Writers

    have, lack = parse_filter(tags)
    found = []
    for folder, rel, changed in lib.notes():
        text = _nfc(_read_text(folder / rel))
        own = tags_of(text)
        if passes(own, have, lack):
            found.append((changed, folder, rel, text, own))
    found.sort(key=lambda f: -f[0])
    return [_result(lib, folder, rel, changed, own, "", text, _Writers(folder / rel).of(text[:RESULT_CHARS]), "tags")
            for changed, folder, rel, text, own in found[:limit]]


def handle_search_notes(args: dict, **_kw) -> str:
    from .tool import configured_folders

    args = args if isinstance(args, dict) else {}
    lib = _Library(configured_folders())
    query, exact = str(args.get("query") or ""), str(args.get("exact") or "")
    tags, limit = args.get("tags"), _limit(args.get("limit"))
    if isinstance(tags, str):
        tags = tags.split()
    if not lib.folders:
        return json.dumps({"error": "No notes library is set."}, ensure_ascii=False)
    try:
        if exact and query:
            only = {r["id"] for r in _exact(lib, exact, tags, MAX_LIMIT * 5)}
            results = _query(lib, query, tags, limit, only=only)
        elif exact:
            results = _exact(lib, exact, tags, limit)
        elif query:
            results = _query(lib, query, tags, limit)
        elif tags:
            results = _by_tags(lib, tags, limit)
        else:
            return json.dumps({"error": "Give query, exact or tags."}, ensure_ascii=False)
    except Exception as exc:  # noqa: BLE001 — the model gets the reason, the turn goes on
        return json.dumps({"error": f"The notes could not be searched: {exc}"}, ensure_ascii=False)
    out: dict = {"results": results}
    if not results:
        out["note"] = "Nothing found. Try other words, the other language, exact text or a tag."
    return json.dumps(out, ensure_ascii=False)


def handle_read_note(args: dict, **_kw) -> str:
    from plugins.note_authorship.tags import tags_of

    from .index import _read_text, _Writers
    from .tool import configured_folders

    args = args if isinstance(args, dict) else {}
    lib = _Library(configured_folders())
    place = lib.locate(str(args.get("id") or ""))
    if place is None:
        return json.dumps({"error": f"No note {args.get('id')!r}: use an id from {SEARCH}."}, ensure_ascii=False)
    folder, rel = place
    path = folder / rel
    text = _nfc(_read_text(path))
    out = {
        "id": lib.id_of(folder, rel),
        "title": os.path.splitext(rel.rsplit("/", 1)[-1])[0],
        "folder": lib.id_of(folder, rel).rpartition("/")[0],
        "date": datetime.fromtimestamp(path.stat().st_mtime).strftime("%Y-%m-%d"),
        "tags": sorted(tags_of(text)),
        "written_by": _Writers(path).of(text),
        "text": text[:READ_CHARS],
    }
    if len(text) > READ_CHARS:
        out["note"] = "Cut: the note is longer."
    return json.dumps(out, ensure_ascii=False)
