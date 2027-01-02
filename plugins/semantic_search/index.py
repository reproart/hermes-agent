"""Incremental per-folder index of note files.

The index of a folder lives in ``<HERMES_HOME>/semantic/<id>/`` (profile-aware; ``id`` is a hash of
the folder's real path): ``meta.json`` (per-file mtime/size + chunk slices), ``chunks.json`` and
``vectors.npy`` (float32, N x dim, unit rows). A search first *syncs*: it stats the folder, and only
files whose mtime/size changed are re-chunked and re-embedded, deleted ones are dropped. A warm sync
of a few hundred notes is a directory walk.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

import numpy as np

from plugins.note_authorship.tags import parse_filter, passes, tags_of

from . import hybrid
from .chunker import chunk_document
from .model import MODEL_ID, PotionModel

logger = logging.getLogger(__name__)

INDEX_VERSION = 4  # 2: chunks say who wrote them, 3: files know their #tags, 4: not those of linked notes
NOTE_SUFFIXES = frozenset({".md", ".markdown", ".mdx", ".txt", ".text"})
MAX_DEPTH = 6
MAX_FILES = 5000
MAX_FILE_BYTES = 2 * 1024 * 1024


def semantic_root() -> Path:
    from hermes_constants import get_hermes_home

    return get_hermes_home() / "semantic"


def index_dir(folder: Path) -> Path:
    key = hashlib.sha1(str(folder.resolve()).encode("utf-8")).hexdigest()[:12]
    return semantic_root() / key


@dataclass
class ScanResult:
    files: dict[str, tuple[int, int]] = field(default_factory=dict)  # rel path -> (mtime_ns, size)
    truncated: bool = False  # more than MAX_FILES note files
    skipped_large: int = 0


def _not_the_users(folder: Path) -> Optional[str]:
    """The model's diary when it lies among these notes. It has a search of its own (plugins/diary): here the model
    would take its opinions for the user's, and the user would run into what is not written for them."""
    try:
        from plugins.diary.store import folder as diary_folder

        diary = diary_folder()
        if diary is None:
            return None
        inside = diary.resolve().relative_to(folder.resolve())
        return None if inside == Path(".") else str(folder / inside)
    except (ImportError, OSError, ValueError):
        return None


def scan(folder: Path) -> ScanResult:
    """Note files under *folder* (hidden and symlinked directories are skipped, and so is the model's diary)."""
    result = ScanResult()
    root = str(folder)
    diary = _not_the_users(folder)
    for current, dirs, names in os.walk(root, followlinks=False):
        depth = 0 if current == root else os.path.relpath(current, root).count(os.sep) + 1
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and depth < MAX_DEPTH and not os.path.islink(os.path.join(current, d)) and os.path.join(current, d) != diary)
        for name in sorted(names):
            if name.startswith(".") or os.path.splitext(name)[1].lower() not in NOTE_SUFFIXES:
                continue
            path = os.path.join(current, name)
            try:
                st = os.stat(path)
            except OSError:
                continue
            if st.st_size > MAX_FILE_BYTES:
                result.skipped_large += 1
                continue
            if len(result.files) >= MAX_FILES:
                result.truncated = True
                return result
            result.files[os.path.relpath(path, root).replace(os.sep, "/")] = (st.st_mtime_ns, st.st_size)
    return result


def _read_text(path: Path) -> str:
    """The text of a note, without the block at its end that says who wrote what."""
    from plugins.note_authorship.markup import split

    return split(path.read_bytes().decode("utf-8", errors="replace")).text.replace("\r\n", "\n")


class _Writers:
    """Who wrote the pieces of a note, for the results: a model must not take its own words for the user's."""

    def __init__(self, path: Path):
        from plugins.note_authorship import markup, signing

        note = signing.load(path)
        self.lines: list[tuple[str, list[str]]] = []
        if note is not None and note.block and note.authors is not None:
            per_line = markup.line_authors(note.text, note.authors)
            names = [[markup.name_of(who) if who else "the user" for who in line] for line in per_line]
            self.lines = [(" ".join(line.split()), who) for line, who in zip(note.text.splitlines(), names) if who]

    def of(self, piece: str) -> list[str]:
        wanted = [" ".join(line.split()) for line in piece.split("\n") if line.strip()]
        found = [who for line, names in self.lines if any(line in w or w in line for w in wanted) for who in names]
        return list(dict.fromkeys(found)) or ["the user"]


@dataclass
class Index:
    folder: Path
    files: dict[str, dict] = field(default_factory=dict)  # rel -> {mtime_ns, size, start, count}
    chunks: list[dict] = field(default_factory=list)  # file, section, section_index, text
    vectors: np.ndarray = field(default_factory=lambda: np.zeros((0, 256), dtype=np.float32))
    scan_info: ScanResult = field(default_factory=ScanResult)
    updated_files: int = 0
    _bm25: Optional[hybrid.Bm25] = None

    # -- persistence --------------------------------------------------------------------------

    @classmethod
    def load(cls, folder: Path) -> "Index":
        index = cls(folder=folder)
        directory = index_dir(folder)
        try:
            meta = json.loads((directory / "meta.json").read_text(encoding="utf-8"))
            if meta.get("version") != INDEX_VERSION or meta.get("model") != MODEL_ID:
                return index
            chunks = json.loads((directory / "chunks.json").read_text(encoding="utf-8"))
            vectors = np.load(directory / "vectors.npy")
            if vectors.dtype != np.float32 or vectors.ndim != 2 or vectors.shape[0] != len(chunks):
                return index
            index.files, index.chunks, index.vectors = meta["files"], chunks, vectors
        except (OSError, ValueError, KeyError):
            return cls(folder=folder)
        return index

    def save(self) -> None:
        directory = index_dir(self.folder)
        directory.mkdir(parents=True, exist_ok=True)
        meta = {"version": INDEX_VERSION, "model": MODEL_ID, "folder": str(self.folder), "files": self.files}
        # vectors first, meta last: a crash in between leaves a mismatch load() rejects.
        tmp = directory / "vectors.tmp.npy"
        np.save(tmp, self.vectors)
        os.replace(tmp, directory / "vectors.npy")
        (directory / "chunks.json").write_text(json.dumps(self.chunks, ensure_ascii=False), encoding="utf-8")
        (directory / "meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")

    # -- sync ---------------------------------------------------------------------------------

    def sync(self, model: PotionModel, progress: Optional[Callable[[str], None]] = None) -> "Index":
        """Bring the index in line with the folder; returns self. Saves only when something changed."""
        self.scan_info = scan(self.folder)
        current = self.scan_info.files
        stale = {rel for rel in self.files if rel not in current}
        changed = [
            rel for rel, (mtime, size) in current.items()
            if rel not in self.files or self.files[rel]["mtime_ns"] != mtime or self.files[rel]["size"] != size
        ]
        self.updated_files = len(changed) + len(stale)
        if not self.updated_files:
            return self

        redo = stale | set(changed)
        kept_chunks: list[dict] = []
        kept_vectors: list[np.ndarray] = []
        new_files: dict[str, dict] = {}
        for rel, info in self.files.items():
            if rel in redo:
                continue
            start, count = info["start"], info["count"]
            new_files[rel] = {**info, "start": len(kept_chunks)}
            kept_chunks.extend(self.chunks[start:start + count])
            kept_vectors.append(self.vectors[start:start + count])

        for number, rel in enumerate(changed, 1):
            if progress:
                progress(f"[{number}/{len(changed)}] {rel}")
            mtime, size = current[rel]
            try:
                text = _read_text(self.folder / rel)
            except OSError as exc:
                logger.debug("semantic-search: cannot read %s: %s", rel, exc)
                continue
            pieces = chunk_document(text, os.path.basename(rel))
            writers = _Writers(self.folder / rel)
            vectors = (
                np.stack([model.encode(piece.embed_text) for piece in pieces]).astype(np.float32)
                if pieces else np.zeros((0, model.dim), dtype=np.float32)
            )
            new_files[rel] = {"mtime_ns": mtime, "size": size, "start": len(kept_chunks), "count": len(pieces), "tags": sorted(tags_of(text))}
            kept_chunks.extend(
                {"file": rel, "section": p.section, "section_index": p.section_index, "text": p.text, "by": writers.of(p.text)}
                for p in pieces
            )
            kept_vectors.append(vectors)

        self.files = new_files
        self.chunks = kept_chunks
        self.vectors = (
            np.concatenate(kept_vectors, axis=0) if kept_vectors else np.zeros((0, model.dim), dtype=np.float32)
        )
        self._bm25 = None
        self.save()
        return self

    # -- search -------------------------------------------------------------------------------

    def _lexical(self) -> hybrid.Bm25:
        if self._bm25 is None:
            self._bm25 = hybrid.Bm25([f"{c['file']} {c['section']} {c['text']}" for c in self.chunks])
        return self._bm25

    def _expand(self, doc: int) -> tuple[str, list[str]]:
        """Text and writers of the whole section of chunk *doc* when it fits the budget (overlap between pieces is not
        stored, so the pieces concatenate to the section)."""
        chunk = self.chunks[doc]
        info = self.files.get(chunk["file"])
        if not info:
            return chunk["text"], chunk["by"]
        siblings = [
            c for c in self.chunks[info["start"]:info["start"] + info["count"]]
            if c["section_index"] == chunk["section_index"]
        ]
        whole = "\n\n".join(c["text"] for c in siblings)
        if len(whole) > hybrid.SECTION_BUDGET:
            return chunk["text"], chunk["by"]
        return whole, list(dict.fromkeys(name for c in siblings for name in c["by"]))

    def search(
        self,
        model: PotionModel,
        query: str,
        limit: int = hybrid.DEFAULT_TOP_K,
        threshold: float = hybrid.DEFAULT_COSINE_THRESHOLD,
        tags: object = None,
    ) -> list[dict]:
        """``tags``: only notes with these (``#open``) and without those (``-#open``)."""
        if not self.chunks or not query.strip():
            return []
        limit = max(1, min(limit, 20))
        have, lack = parse_filter(tags)
        # With a filter every chunk is a candidate: the best ones may all be in notes that are left out.
        wanted = len(self.chunks) if have or lack else limit * hybrid.CANDIDATE_FACTOR
        candidates = hybrid.fuse(self._lexical(), query, hybrid.vector_hits(self.vectors, model.encode(query), wanted))
        if have or lack:
            allowed = {rel for rel, info in self.files.items() if passes(info["tags"], have, lack)}
            candidates = [c for c in candidates if self.chunks[c.doc]["file"] in allowed]
        results: list[dict] = []
        seen: set[tuple[str, int]] = set()
        for hit in hybrid.gate(candidates, threshold, limit * 2):
            chunk = self.chunks[hit.doc]
            key = (chunk["file"], chunk["section_index"])
            if key in seen:  # several pieces of one section collapse into one result
                continue
            seen.add(key)
            text, writers = self._expand(hit.doc)
            results.append(
                {
                    "file": os.path.basename(chunk["file"]),
                    "path": str(self.folder / chunk["file"]),
                    "section": chunk["section"],
                    "text": text,
                    "written_by": writers,
                    "score": round(hit.score, 4),
                    "relevance": None if hit.relevance is None else round(hit.relevance, 4),
                    "matched_by": hit.matched_by,
                }
            )
            if len(results) >= limit:
                break
        return results

    def stats(self) -> dict:
        return {
            "folder": str(self.folder),
            "files": len(self.files),
            "chunks": len(self.chunks),
            "updated_files": self.updated_files,
            "truncated": self.scan_info.truncated,
            "skipped_large_files": self.scan_info.skipped_large,
        }


def clear(folder: Optional[Path] = None) -> int:
    """Delete the index of *folder* (or every index); returns how many were removed."""
    if folder is not None:
        directory = index_dir(folder)
        if directory.is_dir():
            shutil.rmtree(directory)
            return 1
        return 0
    root = semantic_root()
    count = 0
    if root.is_dir():
        for child in root.iterdir():
            if child.is_dir():
                shutil.rmtree(child)
                count += 1
    return count
