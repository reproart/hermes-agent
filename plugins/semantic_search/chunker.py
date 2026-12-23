"""Heading-aware chunking of notes (the ideas of rebox's chunker, simplified: no table splitting).

What is SEARCHED and what is RETURNED are different sizes: chunks stay small (~800 characters) so a
mean-pooled embedding stays sharp, while a reader wants the whole section around a hit. So every
chunk records its section and search expands a hit back into its section (see hybrid.py).

- Sections come from markdown ATX headings (``#`` .. ``######``), ignoring ``#`` inside code fences;
  the label is the heading path ("Install › On Linux"). Text without headings is one section.
- Blocks (paragraphs, code fences) are packed up to CHUNK_TARGET characters; a block over CHUNK_MAX is
  cut at sentence (or line) boundaries into balanced pieces rather than greedy max-sized ones.
- ``text`` is a chunk's own content (a section is rebuilt by joining them); ``embed_text`` adds the
  file name, the heading path and a short overlap with the previous chunk, for retrieval only.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

CHUNK_TARGET = 800
CHUNK_MAX = 1200
OVERLAP = 150

_HEADING = re.compile(r"^(#{1,6})[ \t]+(.+?)[ \t#]*$")
_FENCE = re.compile(r"^\s*(```|~~~)")
_SENTENCE_END = re.compile(r"(?<=[.!?…。！？])\s+|\n+")


@dataclass
class Chunk:
    text: str
    embed_text: str
    section: str
    section_index: int


def split_sections(markdown: str) -> list[tuple[str, str]]:
    """(heading path, body) pairs; empty bodies are dropped."""
    sections: list[tuple[str, str]] = []
    stack: list[tuple[int, str]] = []
    current: list[str] = []
    path = ""
    fence: str | None = None

    def flush() -> None:
        body = "\n".join(current).strip()
        if body:
            sections.append((path, body))
        current.clear()

    for line in markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        marker = _FENCE.match(line)
        if marker:
            if fence is None:
                fence = marker.group(1)
            elif marker.group(1) == fence:
                fence = None
            current.append(line)
            continue
        heading = None if fence else _HEADING.match(line)
        if heading:
            flush()
            level = len(heading.group(1))
            while stack and stack[-1][0] >= level:
                stack.pop()
            stack.append((level, heading.group(2).strip()))
            path = " › ".join(title for _level, title in stack)
            continue
        current.append(line)
    flush()
    return sections


def _split_blocks(body: str) -> list[tuple[str, bool]]:
    """Paragraphs separated by blank lines; a code fence is one block even with blank lines inside."""
    blocks: list[tuple[str, bool]] = []
    buf: list[str] = []
    fence: str | None = None

    def push(code: bool = False) -> None:
        text = "\n".join(buf).strip()
        if text:
            blocks.append((text, code))
        buf.clear()

    for line in body.split("\n"):
        marker = _FENCE.match(line)
        if marker and fence is None:
            push()
            fence = marker.group(1)
            buf.append(line)
            continue
        if fence is not None:
            buf.append(line)
            if marker and marker.group(1) == fence:
                fence = None
                push(True)
            continue
        if not line.strip():
            push()
        else:
            buf.append(line)
    push(fence is not None)
    return blocks


def _longest(target: int) -> int:
    """A block up to this long is not cut."""
    return target * CHUNK_MAX // CHUNK_TARGET


def _split_units(text: str, code: bool, target: int) -> list[str]:
    units = text.split("\n") if code else [u for u in _SENTENCE_END.split(text) if u and u.strip()]
    out: list[str] = []
    for unit in units:
        if len(unit) <= _longest(target):
            out.append(unit)
        else:
            out.extend(unit[i : i + target] for i in range(0, len(unit), target))
    return out


def _split_balanced(text: str, code: bool, target: int) -> list[str]:
    units = _split_units(text, code, target)
    sep = "\n" if code else " "
    total = sum(len(u) + 1 for u in units)
    pieces = max(1, math.ceil(total / target))
    budget = math.ceil(total / pieces)
    out: list[str] = []
    cur = ""
    for unit in units:
        if cur and len(cur) + len(unit) + 1 > budget and len(out) < pieces - 1:
            out.append(cur)
            cur = unit
        else:
            cur = f"{cur}{sep}{unit}" if cur else unit
    if cur:
        out.append(cur)
    return out


def _overlap_tail(text: str) -> str:
    if len(text) <= OVERLAP:
        return text
    tail = text[-OVERLAP:]
    match = re.search(r"\s", tail)
    return (tail[match.end() :] if match else tail).strip()


def chunk_document(markdown: str, filename: str = "", target: int = CHUNK_TARGET) -> list[Chunk]:
    chunks: list[Chunk] = []
    for section_index, (path, body) in enumerate(split_sections(markdown)):
        texts: list[str] = []
        cur = ""
        for text, code in _split_blocks(body):
            oversized = len(text) > (_longest(target) * 5 // 4 if code else _longest(target))
            for part in _split_balanced(text, code, target) if oversized else [text]:
                if cur and len(cur) + len(part) + 2 > target:
                    texts.append(cur)
                    cur = part
                else:
                    cur = f"{cur}\n\n{part}" if cur else part
        if cur:
            texts.append(cur)
        label = " › ".join(p for p in (filename, path) if p)
        for i, text in enumerate(texts):
            overlap = f"{_overlap_tail(texts[i - 1])}\n" if i > 0 else ""
            chunks.append(
                Chunk(
                    text=text,
                    embed_text=(f"{label}\n" if label else "") + overlap + text,
                    section=path,
                    section_index=section_index,
                )
            )
    return chunks
