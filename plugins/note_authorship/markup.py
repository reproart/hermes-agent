"""Markdown Annotations (https://github.com/iainc/Markdown-Annotations): authorship kept at the end of a text file.

    ---
    Annotations: 0,95 SHA-256 1132bf5e376a605f5beed4b204456114
    @Anna: 0,20 33,4
    &deepseek-flash: 20,13 37,8
    ...

iA Writer writes and shows the same block. Ranges count characters as people see them (grapheme clusters); ``@`` is a
person, ``&`` an AI, ``*`` quoted material. The hash tells whether the text was changed by a program that does not know
the block, in which case the ranges mean nothing any more. ``apps/desktop/electron/note-authorship.cjs`` does the same.
"""

from __future__ import annotations

import difflib
import hashlib
import re
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

HASH_LENGTH = 32
_BLOCK = re.compile(
    r"(?:\A|(?<=\n))---[ \t]*\r?\n"
    r"(?P<head>[^\r\n]*?):[ \t]*(?P<covers>\d+(?:,\d+)?)[ \t]+SHA-256[ \t]+(?P<hash>[0-9a-fA-F]{20,64})[ \t]*\r?\n"
    r"(?P<lines>(?:(?!\.\.\.)[^\r\n]*\r?\n)*)\.\.\.\s*\Z"
)
_AUTHOR = re.compile(r"^(?P<key>[@&*](?:\\.|[^:\\])*):(?P<ranges>[ \t\d,]*)$")
# Scripts and punctuation where one code point is one character. Anything else takes the slow, exact way.
_SIMPLE = re.compile("[\t\n\x20-\x7e\xa0-\xac\xae-\u02ff\u0370-\u0482\u048a-\u0590\u2010-\u2027\u2030-\u205e\u20a0-\u20bf\u2116]*\\Z")
_WORDS = re.compile(r"\w+|\s|[^\w\s]")
#: A changed passage with more pairs of words than this counts as new altogether.
_MAX_PAIRS = 4_000_000
_MOVED_FROM = 20

Authors = List[Optional[str]]  # one per character: "&deepseek-flash", "@Anna", None for the user


@dataclass
class Note:
    text: str
    #: None when the block does not belong to this text.
    authors: Optional[Authors]
    #: The block as it was found, "" when there was none.
    block: str = ""


def characters(text: str) -> Sequence[str]:
    if _SIMPLE.match(text):
        return text
    from wcwidth import iter_graphemes

    return list(iter_graphemes(text))


def split(raw: str) -> Note:
    """The text of a note without its block, and who wrote each character."""
    match = _BLOCK.search(raw)
    if not match:
        return Note(raw, [None] * len(characters(raw)))
    text, block = raw[: match.start()], raw[match.start():]
    chars = characters(text)
    at, length = _range(match["covers"])
    covered = "".join(chars[at:at + length]).encode("utf-8")
    # The empty line before the block belongs to the block.
    text = re.sub(r"(\r?\n)(?:[ \t]*\r?\n)+\Z", r"\1", text)
    if at + length > len(chars) or not hashlib.sha256(covered).hexdigest().startswith(match["hash"].lower()):
        return Note(text, None, block)
    authors: Authors = [None] * len(chars)
    for line in match["lines"].splitlines():
        found = _AUTHOR.match(line.strip())
        for part in found["ranges"].split() if found else ():
            start, count = _range(part)
            authors[start:start + count] = [found["key"].strip()] * len(authors[start:start + count])
    return Note(text, authors[: len(characters(text))], block)


def _range(text: str) -> Tuple[int, int]:
    start, _, length = text.partition(",")
    return int(start), int(length or 1)


def join(text: str, authors: Authors) -> str:
    """The file: the text and, when anybody but the user wrote in it, the block."""
    ranges: Dict[str, List[str]] = {}
    at = 0
    while at < len(authors):
        end = at + 1
        while end < len(authors) and authors[end] == authors[at]:
            end += 1
        if authors[at]:
            ranges.setdefault(authors[at], []).append(f"{at},{end - at}" if end - at > 1 else str(at))
        at = end
    if not ranges:
        return text
    eol = "\r\n" if "\r\n" in text else "\n"
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:HASH_LENGTH]
    lines = [f"Annotations: 0,{len(authors)} SHA-256 {digest}", *(f"{who}: {' '.join(where)}" for who, where in ranges.items())]
    gap = eol if text.endswith("\n") else eol * 2
    # Two spaces: a line break in programs that show the block as text.
    return text + gap + "---" + eol + "".join(f"{line}  {eol}" for line in lines) + "..." + eol


def ai(name: str) -> str:
    """The key for a model's name."""
    return "&" + re.sub(r"([:<>\\])", r"\\\1", " ".join(name.split()))


def name_of(author: str) -> str:
    return re.sub(r"\\(.)", r"\1", author[1:]).strip()


def rewrite(text: str, authors: Authors, new: str, who: Optional[str]) -> Authors:
    """Authors of ``new``, which ``who`` made out of ``text``: what stayed, or only moved, keeps its author."""
    old_lines, new_lines = text.splitlines(keepends=True), new.splitlines(keepends=True)
    old_at, new_at = _starts(old_lines), _starts(new_lines)
    out: Authors = [who] * new_at[-1]
    gone: Dict[str, int] = {}
    fresh: List[int] = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, old_lines, new_lines, autojunk=False).get_opcodes():
        if op == "equal":
            out[new_at[j1]:new_at[j2]] = authors[old_at[i1]:old_at[i2]]
            continue
        gone.update({old_lines[i].strip(): i for i in range(i1, i2)})
        fresh += range(j1, j2)
        if op == "replace":
            before, after = characters("".join(old_lines[i1:i2])), characters("".join(new_lines[j1:j2]))
            kept = _kept_words(before, after)
            for start, source, count in kept:
                out[new_at[j1] + start:new_at[j1] + start + count] = authors[old_at[i1] + source:old_at[i1] + source + count]
    for j in fresh:
        line = new_lines[j].strip()
        if len(line) >= _MOVED_FROM and line in gone:
            source = old_lines[gone[line]]
            count = len(characters(line))
            here = new_at[j] + len(characters(new_lines[j][: new_lines[j].index(line)]))
            there = old_at[gone[line]] + len(characters(source[: source.index(line)]))
            out[here:here + count] = authors[there:there + count]
    return out


def _starts(lines: List[str]) -> List[int]:
    out = [0]
    for line in lines:
        out.append(out[-1] + len(characters(line)))
    return out


def _kept_words(before: Sequence[str], after: Sequence[str]) -> List[Tuple[int, int, int]]:
    """``(place in after, place in before, length)`` of what stayed, by whole words."""
    old, new = ([m.group() for m in _WORDS.finditer("".join(part))] for part in (before, after))
    if len(old) * len(new) > _MAX_PAIRS:
        return []
    old_at, new_at = _starts(old), _starts(new)
    if (old_at[-1], new_at[-1]) != (len(before), len(after)):
        return []  # a character of several code points that the word pattern takes apart
    matcher = difflib.SequenceMatcher(None, old, new, autojunk=False)
    return [
        (new_at[j], old_at[i], new_at[j + n] - new_at[j])
        for i, j, n in matcher.get_matching_blocks()
        # A lone space or comma that happens to be the same is not somebody's text.
        if n and any(any(c.isalnum() for c in word) for word in new[j:j + n])
    ]


def line_authors(text: str, authors: Authors) -> List[List[Optional[str]]]:
    """Who wrote in each line, None for the user; an empty list for an empty line."""
    out = []
    at = 0
    for line in text.splitlines(keepends=True):
        chars = characters(line)
        out.append(list(dict.fromkeys(who for char, who in zip(chars, authors[at:]) if not char.isspace())))
        at += len(chars)
    return out
