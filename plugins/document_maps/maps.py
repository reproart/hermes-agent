"""Where the maps are, and which document each belongs to.

The last line of a map names its document and a fingerprint of the content it was made from:

    [Contract.pdf](file:///Users/me/Contract.pdf) #map 3f9a2c1b5d7e

It is written by the program. So a map is recognised after it was renamed or moved, or its document was, and is known to
be out of date once the document has changed. ``#map`` also shows all maps in the app's notes list.
"""

from __future__ import annotations

import hashlib
import os
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import unquote, urlparse
from urllib.request import url2pathname

_LINK = re.compile(r"^\[[^\]\n]*\]\((file://[^)\s]+)\) #map ([0-9a-f]{12})[ \t]*$", re.M)


@dataclass
class Map:
    path: Path
    text: str
    stale: bool


@lru_cache(maxsize=64)
def _fingerprint(path: str, _changed: int, _size: int) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        while block := file.read(1 << 20):
            digest.update(block)
    return digest.hexdigest()[:12]


def fingerprint(document: Path) -> str:
    stat = document.stat()
    return _fingerprint(str(document), stat.st_mtime_ns, stat.st_size)


def link(document: Path) -> str:
    name = re.sub(r"[\[\]\n]", " ", document.name)
    return f"[{name}]({document.as_uri()}) #map {fingerprint(document)}"


@lru_cache(maxsize=4096)
def _link_in(path: str, _changed: int, _size: int) -> Optional[Tuple[str, str]]:
    found = _LINK.findall(Path(path).read_bytes().decode("utf-8", errors="replace"))
    return (url2pathname(unquote(urlparse(found[-1][0]).path)) if os.name == "nt" else unquote(urlparse(found[-1][0]).path), found[-1][1]) if found else None


def libraries() -> List[Path]:
    """The notes folders of this profile."""
    from plugins.semantic_search.tool import configured_folders

    return [folder for folder in configured_folders() if folder.is_dir()]


def find(document: Path) -> Optional[Map]:
    """The map of a document: of just this content if there is one, else one made from an earlier version."""
    from plugins.semantic_search.index import _read_text, scan

    now, best = fingerprint(document), None
    for folder in libraries():
        for name, (changed, size) in scan(folder).files.items():
            try:
                about = _link_in(str(folder / name), changed, size)
            except OSError:
                continue
            if about and about[1] == now:
                return Map(folder / name, _read_text(folder / name), False)
            if about and Path(about[0]) == document:
                best = folder / name
    return Map(best, _read_text(best), True) if best else None


def new_path(document: Path) -> Optional[Path]:
    """Where a map of this document goes: beside it when it lies among the notes, else at the top of the library."""
    from agent.i18n import t

    folders = libraries()
    if not folders:
        return None
    home = next((document.parent for folder in folders if folder.resolve() in document.resolve().parents), folders[0])
    title = re.sub(r"[\\/:*?\"<>|\x00-\x1f]+", " ", t("document_map.title", document=document.stem)).strip(" .")[:120]
    return next(path for n in range(1, 1000) if not (path := home / f"{title}{f' {n}' if n > 1 else ''}.md").exists())


def tie(path: Path, document: Path, who: str) -> None:
    """Write the last line of a map, or renew its fingerprint. The rest of the file and its authors stay as they are."""
    from plugins.note_authorship import markup, signing

    before = signing.load(path)
    if before is None:
        return
    line, found = link(document), list(_LINK.finditer(before.text))
    if found:
        text = before.text[: found[-1].start()] + line + before.text[found[-1].end():]
    else:
        text = f"{before.text.rstrip()}\n\n{line}\n"
    if text == before.text:
        return
    stat = path.stat()
    path.write_bytes(text.encode("utf-8"))
    signing.sign(path, before, markup.ai(who))
    # The file tools remember the time of their write and would take this for a change by somebody else.
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))


def covered(ranges: List[Tuple[int, int]]) -> int:
    """How many lines the ranges hold together."""
    total = end = 0
    for first, last in sorted(ranges):
        total += max(0, last - max(first, end + 1) + 1)
        end = max(end, last)
    return total
