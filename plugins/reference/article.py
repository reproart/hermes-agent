"""An article as text, cut at its headings: a long one is not read from the beginning but at the right place."""

from __future__ import annotations

import re
from html.parser import HTMLParser
from typing import Any, Dict, List, Tuple

from plugins.semantic_search.hybrid import _informative, _raw_words, stem

READ_CHARS = 8000
PIECE = 300

_SKIP = frozenset({"footer", "header", "nav", "noscript", "script", "style", "svg", "template", "title"})
_HEADINGS = frozenset({"h1", "h2", "h3", "h4"})
_BLOCKS = frozenset({
    "article", "blockquote", "br", "dd", "details", "div", "dl", "dt", "figcaption", "figure", "h5", "h6", "hr", "li", "ol", "p",
    "pre", "section", "summary", "table", "tbody", "thead", "tr", "ul",
})
_VOID = frozenset({"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"})


class _Reader(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.sections: List[Tuple[str, str]] = []
        self.heading = ""
        self.buffer: List[str] = []
        self.skipping: List[str] = []
        self.in_heading: List[str] = []
        self.heading_text: List[str] = []

    def flush(self) -> None:
        lines = (re.sub(r"[ \t\xa0]+", " ", line).strip(" ") for line in "".join(self.buffer).split("\n"))
        text = "\n".join(line for line in lines if line.strip(" |"))
        if self.heading or text:
            self.sections.append((self.heading, text))
        self.buffer = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Any]]) -> None:
        about = dict(attrs)
        if self.skipping:
            if tag not in _VOID:
                self.skipping.append(tag)
            return
        # Footnote marks and "edit" links stand in the middle of sentences.
        if tag in _SKIP or (tag in ("sup", "span") and re.search(r"\b(reference|mw-editsection|mwe-math-mathml-a11y)\b", about.get("class") or "")):
            self.skipping.append(tag)
        elif tag in _HEADINGS:
            self.flush()
            self.in_heading, self.heading_text = [tag], []
        elif tag == "img":
            # Formulas are pictures, with their source as the description.
            if "math" in (about.get("class") or "") and about.get("alt"):
                self.buffer.append(f" {about['alt']} ")
        elif tag in ("td", "th"):
            self.buffer.append(" | ")
        elif tag in _BLOCKS:
            self.buffer.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if self.skipping:
            if tag in self.skipping:
                while self.skipping.pop() != tag:
                    pass
        elif self.in_heading and tag in _HEADINGS:
            self.heading, self.in_heading = " ".join("".join(self.heading_text).split()), []
        elif tag in _BLOCKS:
            self.buffer.append("\n")

    def handle_data(self, data: str) -> None:
        if not self.skipping:
            (self.heading_text if self.in_heading else self.buffer).append(data if self.in_heading else re.sub(r"\s+", " ", data))


Sections = List[Tuple[str, str]]


def parse(html: str) -> Sections:
    reader = _Reader()
    reader.feed(html)
    reader.close()
    reader.flush()
    return reader.sections


def words_of(query: str) -> List[str]:
    return list(dict.fromkeys(word for word in _raw_words(query) if _informative(word)))[:6]


def about(title: str, words: List[str]) -> int:
    """How much the title says that the article is about the words: "Байт" for "сколько бит в байте"."""
    wanted = {stem(word) for word in words}
    # "Python (язык программирования)": what is in brackets only tells it from others.
    named = {stem(word) for word in _raw_words(re.sub(r"\s*\([^)]*\)", "", title)) if _informative(word)}
    return 2 * len(named) if named and named <= wanted else 0


def _count(text: str, stems: Dict[str, None]) -> Dict[str, int]:
    count = dict.fromkeys(stems, 0)
    for word in _raw_words(text):
        if (s := stem(word)) in count:
            count[s] += 1
    return count


def _weight(section: Tuple[str, str], stems: Dict[str, None]) -> int:
    heading, body = _count(section[0], stems), _count(section[1], stems)
    # At most three for a word, so that a long section does not win by its length.
    return sum(min(body[s], 3) + (3 if heading[s] else 0) + (4 if body[s] or heading[s] else 0) for s in stems)


def best_piece(sections: Sections, title: str, words: List[str]) -> Tuple[str, str, int]:
    """``(text around the words, heading of its section, how many of the words the article has)``."""
    stems = dict.fromkeys(stem(word) for word in words)
    whole = _count(title + "\n" + "\n".join(f"{h}\n{t}" for h, t in sections), stems)
    filled = [section for section in sections if section[1]]
    if not filled:
        return "", "", sum(map(bool, whole.values()))
    heading, text = max(filled, key=lambda section: _weight(section, stems))
    flat = " ".join(text.split())
    at = [m.start() for m in re.finditer(r"\w+", flat) if stem(m.group().lower().replace("ё", "е")) in stems]
    start = max(at, key=lambda pos: sum(pos <= other < pos + PIECE for other in at), default=0)
    start = max(0, min(start - 60, len(flat) - PIECE))
    start = flat.find(" ", start) + 1 if start else 0
    piece = flat[start:start + PIECE]
    return f"{'…' if start else ''}{piece}{'…' if start + PIECE < len(flat) else ''}", heading, sum(map(bool, whole.values()))


def show(sections: Sections, section: str = "", query: str = "") -> Dict[str, Any]:
    """The text to read: the named section, else those that fit the query, else the beginning."""
    chosen: List[int] = []
    if section.strip():
        wanted = section.strip().lower()
        chosen = [i for i, (heading, _text) in enumerate(sections) if wanted in heading.lower()]
        if chosen:
            chosen = list(range(chosen[0], min(chosen[0] + 4, len(sections)))) if len(chosen) == 1 else chosen
    if not chosen and query.strip():
        stems = dict.fromkeys(stem(word) for word in words_of(query))
        weights = {i: weight for i, one in enumerate(sections) if (weight := _weight(one, stems))}
        best = max(weights.values(), default=0)
        chosen = [i for i in sorted(weights, key=lambda i: -weights[i]) if weights[i] * 2 >= best]
    chosen = chosen or list(range(len(sections)))
    shown: List[int] = []
    used = 0
    for i in chosen:
        size = len(sections[i][0]) + len(sections[i][1])
        if shown and used + size > READ_CHARS:
            break
        shown.append(i)
        used += size
    text = "\n\n".join(f"## {sections[i][0]}\n{sections[i][1]}" if sections[i][0] else sections[i][1] for i in shown)
    complete = len(shown) == len(sections) and len(text) <= READ_CHARS
    return {
        **({} if complete else {"sections": [heading for heading, _text in sections if heading][:80]}),
        "text": text[:READ_CHARS] + ("…" if len(text) > READ_CHARS else ""),
        **({} if complete else {"note": "Only a part is shown. Name one of `sections` as section to read another."}),
    }
