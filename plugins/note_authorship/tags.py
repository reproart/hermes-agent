"""``#tags`` in notes. The same rules as in the app's notes list (apps/desktop/electron/notes-files.cjs)."""

from __future__ import annotations

import re
from typing import Iterable, List, Set, Tuple

_FENCE = re.compile(r"^[ \t]*(```|~~~)")
_CODE = re.compile(r"`[^`\n]*`")
# a link to the note "Plans #work" does not give its tag to the note it stands in
_NOTE_LINK = re.compile(r"\[\[[^\[\]\n]*\]\]")
_TAG = re.compile(r"(?:^|[\s(\[{\"'«„—-])#(\w[\w\-/]*)")


def tags_of(text: str) -> Set[str]:
    """Lowercased, without the ``#``. Code, names in ``[[links]]`` and numbers (``#12``) are not tags."""
    found: Set[str] = set()
    fenced = False
    for line in text.splitlines():
        if _FENCE.match(line):
            fenced = not fenced
        elif not fenced:
            found.update(tag.rstrip("-/").lower() for tag in _TAG.findall(_NOTE_LINK.sub(" ", _CODE.sub(" ", line))))
    return {tag for tag in found if tag and not tag.isdigit()}


def parse_filter(wanted: object) -> Tuple[List[str], List[str]]:
    """``["#open", "-#done"]`` as ``(["open"], ["done"])``: tags a note must have, and must not have."""
    items: Iterable[str] = wanted.split() if isinstance(wanted, str) else wanted if isinstance(wanted, list) else []
    have: List[str] = []
    lack: List[str] = []
    for item in items:
        text = str(item).strip().lower()
        name = text.lstrip("-#").strip()
        if name:
            (lack if text.startswith("-") else have).append(name)
    return have, lack


def passes(tags: Iterable[str], have: List[str], lack: List[str]) -> bool:
    own = set(tags)
    return own.issuperset(have) and own.isdisjoint(lack)
