"""The graph of a notes folder: ``[[links]]``, the notes linking back, and notes close in meaning.

Links are read from the text itself, so they stay right whoever edits the files (iA Writer, Obsidian,
the agent). A link names a note by file name, by path, or by its title (its first heading or line):
notes saved by the app have transliterated file names, while people write the title. Links need no
model; ``similar`` does.
"""

from __future__ import annotations

import os
import posixpath
import re
import threading
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional
from urllib.parse import unquote

import numpy as np

from . import hybrid
from .index import NOTE_SUFFIXES, Index, _read_text, scan
from .model import PotionModel

MAX_LINKS = 50
MAX_SIMILAR = 5
CONTEXT_CHARS = 160
TITLE_CHARS = 120

# Two notes are similar when they are closer than is usual around each of them; the rare words they share
# count as well. How close two notes are says little by itself: some are close to everything (diaries, notes
# of two lines), and notes in one language are closer to each other than to those in another. (Until 2027-01
# a pair was compared with the average note of the library. In a library of two languages that took nearly
# every note of the smaller one for similar.) Same rule and numbers as rebox's note-likeness.ts.
SIMILAR_COSINE = 0.3
SIMILAR_GAIN = 0.1
# What is usual for a note: its cosine to the neighbours at these places (the nearest may share its subject).
USUAL = slice(5, 20)
# In a handful of notes nothing is usual yet; there only a clear absolute match counts.
FEW_NOTES = 12
SIMILAR_COSINE_FEW = 0.45
MAX_CANDIDATES = 60

_WIKI = re.compile(r"(!?)\[\[([^\[\]|\n]+)(?:\|[^\[\]\n]*)?\]\]")
_MARKDOWN = re.compile(r"(?<!!)\[[^\]\n]*\]\((?:<([^>\n]+)>|([^)\s]+))[^)\n]*\)")
_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*:", re.IGNORECASE)
_FENCE = re.compile(r"^\s*(```|~~~)")
_INLINE_CODE = re.compile(r"`[^`\n]*`")
_HEADING = re.compile(r"^#{1,6}\s+(\S.*?)[\s#]*$")


@dataclass(frozen=True)
class Link:
    target: str
    kind: str  # "wiki" | "embed" | "path"
    context: str  # the line it is in


@dataclass
class Note:
    title: str
    links: list[Link]


def _key(name: str) -> str:
    """How names are compared: macOS stores file names decomposed (й = и + mark), people type them composed."""
    return " ".join(unicodedata.normalize("NFC", name).casefold().replace("ё", "е").split())


def _without_suffix(name: str) -> str:
    stem, suffix = os.path.splitext(name)
    return stem if suffix.lower() in NOTE_SUFFIXES else name


def _context(line: str, start: int, end: int) -> str:
    text = line.strip()
    if len(text) <= CONTEXT_CHARS:
        return text
    pad = max(0, (CONTEXT_CHARS - (end - start)) // 2)
    left, right = max(0, start - pad), min(len(line), end + pad)
    return f"{'…' if left else ''}{line[left:right].strip()}{'…' if right < len(line) else ''}"


def parse_note(text: str) -> Note:
    """Title and links of a note; code is ignored."""
    links: list[Link] = []
    heading = first = ""
    fence: Optional[str] = None
    for raw in text.split("\n"):
        marker = _FENCE.match(raw)
        if marker:
            fence = marker.group(1) if fence is None else (None if marker.group(1) == fence else fence)
            continue
        if fence is not None or not raw.strip():
            continue
        if not heading:
            match = _HEADING.match(raw.strip())
            if match:
                heading = match.group(1)
        first = first or raw.strip()
        line = _INLINE_CODE.sub(lambda m: " " * len(m.group()), raw)
        for match in _WIKI.finditer(line):
            target = match.group(2).strip()
            if target and not target.startswith("#"):  # [[#section]] stays inside the note
                links.append(Link(target, "embed" if match.group(1) else "wiki", _context(raw, *match.span())))
        for match in _MARKDOWN.finditer(line):
            target = unquote((match.group(1) or match.group(2)).split("#")[0])
            if target and not _SCHEME.match(target) and os.path.splitext(target)[1].lower() in NOTE_SUFFIXES:
                links.append(Link(target, "path", _context(raw, *match.span())))
    title = re.sub(r"[*_`~]|^>\s*|^[-+]\s+", "", heading or first).strip()
    return Note(title=title[:TITLE_CHARS], links=links)


_parsed: dict[str, tuple[tuple[int, int], Note]] = {}  # absolute path -> ((mtime, size), note)
_parsed_lock = threading.Lock()


@dataclass
class Graph:
    folder: Path
    notes: dict[str, Note] = field(default_factory=dict)  # rel path -> note
    _paths: dict[str, list[str]] = field(default_factory=dict)
    _stems: dict[str, list[str]] = field(default_factory=dict)
    _titles: dict[str, list[str]] = field(default_factory=dict)

    @classmethod
    def load(cls, folder: Path) -> "Graph":
        """Read the folder; only files changed since the last call in this process are parsed again."""
        graph = cls(folder=folder)
        for rel, stamp in scan(folder).files.items():
            path = str(folder / rel)
            with _parsed_lock:
                hit = _parsed.get(path)
            if hit and hit[0] == stamp:
                note = hit[1]
            else:
                try:
                    note = parse_note(_read_text(folder / rel))
                except OSError:
                    continue
                with _parsed_lock:
                    _parsed[path] = (stamp, note)
            graph.notes[rel] = note
            bare = _without_suffix(rel)
            for key in {_key(rel), _key(bare)}:
                graph._paths.setdefault(key, []).append(rel)
            graph._stems.setdefault(_key(posixpath.basename(bare)), []).append(rel)
            if note.title:
                graph._titles.setdefault(_key(note.title), []).append(rel)
        return graph

    def resolve(self, target: str, source: str = "") -> Optional[str]:
        """The note *target* names, seen from the note *source*. Of several, the nearest one."""
        here = posixpath.dirname(source)
        whole = target.strip().replace("\\", "/")
        # A "#" may be part of the name (C#) or start a section: try the name first.
        for name in dict.fromkeys((whole, whole.split("#")[0].strip())):
            if not name:
                continue
            bare = _without_suffix(name)
            found = (
                self._paths.get(_key(posixpath.normpath(posixpath.join(here, name))))
                or self._paths.get(_key(name.lstrip("/")))
                or self._stems.get(_key(bare))
                or ("/" in bare and [
                    rel for key, rels in self._paths.items() if key.endswith("/" + _key(bare.lstrip("/"))) for rel in rels
                ])
                or self._titles.get(_key(name))
            )
            if found:
                return min(found, key=lambda rel: (posixpath.dirname(rel) != here, rel.count("/"), rel))
        return None

    def _target(self, link: Link, source: str) -> Optional[str]:
        if link.kind != "path":
            return self.resolve(link.target, source)
        path = posixpath.normpath(posixpath.join(posixpath.dirname(source), link.target))
        found = self._paths.get(_key(path))
        return found[0] if found else None

    def describe(self, rel: str) -> dict:
        return {"file": posixpath.basename(rel), "title": self.notes[rel].title, "path": str(self.folder / rel)}

    def outgoing(self, rel: str) -> tuple[dict[str, str], list[str]]:
        """(linked note -> the name used in the text, names no note has yet)."""
        found: dict[str, str] = {}
        missing: dict[str, str] = {}
        for link in self.notes[rel].links:
            target = self._target(link, rel)
            if target and target != rel:
                found.setdefault(target, link.target)
            elif target is None and link.kind == "wiki":
                missing.setdefault(_key(link.target), link.target)
        return found, list(missing.values())

    def incoming(self, rel: str) -> dict[str, str]:
        """linking note -> the line with the link."""
        found: dict[str, str] = {}
        for source, note in self.notes.items():
            if source == rel:
                continue
            for link in note.links:
                if self._target(link, source) == rel:
                    found[source] = link.context
                    break
        return found


_word_ids: dict[str, int] = {}
_words: dict[str, tuple[tuple, np.ndarray, np.ndarray]] = {}  # absolute path -> (stamp, word ids, how many of each)


def _words_of(index: Index, rel: str) -> tuple[np.ndarray, np.ndarray]:
    """The words of a note that say something; counted again only when the file changed."""
    info = index.files[rel]
    path, stamp = str(index.folder / rel), (info["mtime_ns"], info["size"])
    with _parsed_lock:
        hit = _words.get(path)
        if hit is None or hit[0] != stamp:
            pieces = index.chunks[info["start"]:info["start"] + info["count"]]
            name = _without_suffix(posixpath.basename(rel))
            counts = hybrid.informative_stems("\n".join([name, *(piece["text"] for piece in pieces)]))
            ids = [_word_ids.setdefault(word, len(_word_ids)) for word in counts]
            hit = (stamp, np.array(ids, dtype=np.int64), np.array(list(counts.values()), dtype=np.float64))
            _words[path] = hit
        return hit[1], hit[2]


def _shared_words(index: Index, names: list[str], own: int, others: np.ndarray) -> np.ndarray:
    """Cosine of the words of the note *own* to those of *others*; rare words weigh more."""
    words = [_words_of(index, name) for name in names]
    in_notes = np.bincount(np.concatenate([ids for ids, _ in words]), minlength=len(_word_ids))

    def weights(note: int) -> tuple[np.ndarray, np.ndarray]:
        ids, counts = words[note]
        weight = (1 + np.log(counts)) * np.log(len(names) / in_notes[ids])
        return ids, weight / max(float(np.linalg.norm(weight)), 1e-9)

    mine = np.zeros(len(in_notes))
    ids, weight = weights(own)
    mine[ids] = weight
    return np.array([float(mine[ids] @ weight) for ids, weight in map(weights, others)])


def similar_notes(index: Index, rel: str) -> list[tuple[str, float]]:
    """(note, cosine), closest first: notes about the same thing as *rel*, or nothing."""
    names = [name for name, info in index.files.items() if info["count"]]
    if rel not in names or len(names) < 2:
        return []
    rows = np.stack([
        index.vectors[index.files[n]["start"]:index.files[n]["start"] + index.files[n]["count"]].mean(axis=0)
        for n in names
    ])
    unit = rows / np.maximum(np.linalg.norm(rows, axis=1, keepdims=True), 1e-9)
    own = names.index(rel)
    few = len(names) < FEW_NOTES
    cosine = unit @ unit[own]
    order = np.argsort(-cosine)
    close = order[(order != own) & (cosine[order] >= (SIMILAR_COSINE_FEW if few else SIMILAR_COSINE))]
    if not few and len(close):
        close = close[:MAX_CANDIDATES]
        asked = np.append(close, own)
        around = unit[asked] @ unit.T
        around[np.arange(len(asked)), asked] = -np.inf  # a note is no neighbour of its own
        usual = -np.sort(-around, axis=1)[:, :-1][:, USUAL].mean(axis=1)
        gain = cosine[close] - (usual[:-1] + usual[-1]) / 2 + _shared_words(index, names, own, close)
        ranked = np.argsort(-gain)
        close = close[ranked[gain[ranked] >= SIMILAR_GAIN]]
    return [(names[i], float(cosine[i])) for i in close]


def related(folder: Path, rel: str, graph: Graph, model: Optional[PotionModel] = None) -> dict:
    """Everything one step away from a note. ``similar`` is None without the model."""
    links_to, missing = graph.outgoing(rel)
    linked_from = graph.incoming(rel)
    out: dict = {
        "note": graph.describe(rel),
        "links_to": [{**graph.describe(r), "link": name} for r, name in list(links_to.items())[:MAX_LINKS]],
        "linked_from": [{**graph.describe(r), "text": text} for r, text in list(linked_from.items())[:MAX_LINKS]],
        "missing": missing[:MAX_LINKS],
        "similar": None,
    }
    omitted = max(0, len(links_to) - MAX_LINKS) + max(0, len(linked_from) - MAX_LINKS)
    if omitted:
        out["omitted"] = omitted
    if model is not None:
        close = similar_notes(Index.load(folder).sync(model), rel)
        # Already linked notes are known; similarity is for the links nobody has written.
        fresh = [(r, c) for r, c in close if r in graph.notes and r not in links_to and r not in linked_from]
        out["similar"] = [{**graph.describe(r), "relevance": round(c, 2)} for r, c in fresh[:MAX_SIMILAR]]
    return out


def find_note(folder: Path, graph: Graph, note: str) -> Optional[str]:
    """*note* (an absolute path, a path in the folder, a file name or a title) as a path in the graph."""
    path = Path(note).expanduser()
    if not path.is_absolute():
        return graph.resolve(note)
    for candidate, root in ((path, folder), (path.resolve(), folder.resolve())):
        try:
            found = graph._paths.get(_key(candidate.relative_to(root).as_posix()))
        except ValueError:
            continue
        if found:
            return found[0]
    return None
