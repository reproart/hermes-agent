"""The ``reference`` tool."""

from __future__ import annotations

import logging
from typing import Any, Dict

from tools.registry import tool_error, tool_result

from . import books

logger = logging.getLogger(__name__)

REFERENCE_SCHEMA = {
    "name": "reference",
    "description": (
        "Reference works the user keeps on this computer: encyclopedias, documentation, medical and other libraries. They "
        "work without the internet, and nothing is sent anywhere. Use them for facts that do not change from week to week "
        "and to check an answer: an article you can quote is worth more than what you remember. search: finds articles by "
        "WORDS, not by meaning: give 1 to 4 keywords in the language of the book (English for an English book, also when "
        "the user writes in another language); if nothing fits, try synonyms or the likely title. read: the article, or the "
        "part that fits query or section. Name the book and the article your answer comes from. A book is a snapshot: "
        "nothing after its date is in it, so for what changes give the date."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["search", "read"], "description": "Default: search."},
            "query": {"type": "string", "description": "search: keywords. read: what you look for in the article (optional)."},
            "book": {"type": "string", "description": "Id of a book. search: only in this one (default: all). read: required."},
            "path": {"type": "string", "description": "read: the article's path from search."},
            "section": {"type": "string", "description": "read: a heading of the article."},
        },
        "required": [],
    },
}


def with_titles() -> Dict[str, Any]:
    """The description with the books there are: a model that knows their language and subject asks better."""
    listed = [
        f"{book['id']} ({', '.join(filter(None, [book.get('title'), book.get('language'), book.get('date')]))})"
        for book in books.known_books()[:20]
    ]
    return {"description": f"{REFERENCE_SCHEMA['description']} Books: {'; '.join(listed)}."} if listed else {}


def check_reference() -> bool:
    try:
        return any(file.is_file() for file in books.files())
    except Exception:  # noqa: BLE001 — availability checks must never raise
        return False


def handle_reference(args: Dict[str, Any], **_kw: Any) -> str:
    args = args or {}
    given = {key: str(args.get(key) or "").strip() for key in ("action", "query", "book", "path", "section")}
    try:
        if given["action"] == "read" or (not given["action"] and given["path"]):
            if not given["book"] or not given["path"]:
                return tool_error("read needs book and path, as search gives them.")
            return tool_result(books.read(given["book"], given["path"], given["section"], given["query"]))
        if given["action"] not in ("", "search"):
            return tool_error("action must be search or read.")
        if not given["query"]:
            return tool_error("search needs query: 1 to 4 keywords.")
        found = books.search(given["query"], given["book"])
    except books.BookError as exc:
        return tool_error(str(exc))
    if not found:
        return tool_result({"found": [], "note": "Nothing found. Try other keywords, synonyms, or the language of the book."})
    return tool_result({"found": found, "note": "Pieces only. Read the article before you rely on it."})
