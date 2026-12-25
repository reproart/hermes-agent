"""The ``reference`` tool."""

from __future__ import annotations

import json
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
        "part that fits query or section. [picture N] in it is a picture you have not seen, its caption is beside it. "
        "picture: look at one, with your question in query; only when the answer depends on it (a circuit, a diagram, a map). Name the book and the article your answer comes from. A book is a snapshot: "
        "nothing after its date is in it, so for what changes give the date."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["search", "read", "picture"], "description": "Default: search."},
            "query": {"type": "string", "description": "search: keywords. read: what you look for in the article (optional). picture: what you want to know from it."},
            "book": {"type": "string", "description": "Id of a book. search: only in this one (default: all). read, picture: required."},
            "path": {"type": "string", "description": "read, picture: the article's path from search."},
            "picture": {"type": "integer", "description": "picture: the N of [picture N]."},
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


def _look(shown: Dict[str, Any], question: str) -> Any:
    """What is in the picture: seen by the chat's own model if it can, else described by the one set for pictures."""
    from model_tools import _run_async
    from tools import vision_tools

    shown["to_show"] = f"MEDIA:{shown.pop('file')}"
    note = "To show it to the user, put the to_show line by itself in your answer, if this chat can show files."
    if not vision_tools.check_vision_requirements():
        return tool_result({**shown, "note": f"There is no model that sees pictures, so what is in it is unknown: do not guess. {note}"})
    asked = f"{question or 'What does it show?'}\n\nIt is from the article \"{shown['title']}\". Beside it: {shown.get('beside') or '(nothing)'}"
    seen = _run_async(vision_tools._handle_vision_analyze({"image_url": shown["to_show"].removeprefix("MEDIA:"), "question": asked}))
    if isinstance(seen, dict):
        told = json.dumps({**shown, "note": note}, ensure_ascii=False)
        parts = [{**part, "text": f"{told}\n\n{part['text']}"} if part.get("type") == "text" else part for part in seen["content"]]
        return {**seen, "content": parts, "text_summary": f"{told}\n\n{seen.get('text_summary', '')}"}
    try:
        answer = json.loads(seen)
    except ValueError:
        answer = {"analysis": seen}
    if answer.get("error") or not answer.get("analysis"):
        return tool_result({**shown, "note": f"The picture could not be looked at ({str(answer.get('error') or 'no answer')[:200]}): do not guess what is in it. {note}"})
    return tool_result({
        **shown, "described": answer["analysis"],
        "note": f"Described by another model, which can misread small print: say so where a value matters. {note}",
    })


def handle_reference(args: Dict[str, Any], **_kw: Any) -> Any:
    args = args or {}
    given = {key: str(args.get(key) or "").strip() for key in ("action", "query", "book", "path", "section")}
    try:
        if given["action"] == "read" or (not given["action"] and given["path"]):
            if not given["book"] or not given["path"]:
                return tool_error("read needs book and path, as search gives them.")
            return tool_result(books.read(given["book"], given["path"], given["section"], given["query"]))
        if given["action"] == "picture":
            number = str(args.get("picture") or "").strip()
            if not given["book"] or not given["path"] or not number.isdigit():
                return tool_error("picture needs book, path and picture, the N of [picture N].")
            return _look(books.picture(given["book"], given["path"], int(number)), given["query"])
        if given["action"] not in ("", "search"):
            return tool_error("action must be search, read or picture.")
        if not given["query"]:
            return tool_error("search needs query: 1 to 4 keywords.")
        found = books.search(given["query"], given["book"])
    except books.BookError as exc:
        return tool_error(str(exc))
    if not found:
        return tool_result({"found": [], "note": "Nothing found. Try other keywords, synonyms, or the language of the book."})
    return tool_result({"found": found, "note": "Pieces only. Read the article before you rely on it."})
