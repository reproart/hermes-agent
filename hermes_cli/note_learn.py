"""Questions a note would give for training a "notes" adapter, for the user to approve (the desktop's learn button).

The user marks a note to learn from: the desktop tags it ``#learn`` and, on request, asks the model here for the
questions the user might ask about it, each with its answer copied from the note (the key). The user keeps, edits or
drops them; the desktop saves the kept ones beside the note, in ``.learn/<file name>.json``, where the training
pipeline (gb10-repo, native/train/notes) reads them instead of writing its own. Nothing here writes anything.

The writer prompt and the checks follow gb10's questions.py, so an approved question passes the same rules there:
the key occurs in the note word for word (case, ё/е and Unicode form ignored), is at most 8 words and 80 characters,
and is not inside the question.
"""

from __future__ import annotations

import json
import re
import unicodedata
from typing import Any, Dict, List, Optional

MAX_TEXT_CHARS = 12_000
MAX_QUESTIONS = 6
KEY_WORDS = 8
KEY_CHARS = 80
LANG_NAMES = {"ru": "Russian", "en": "English"}

WRITER = (
    "You write test questions for a personal assistant that answers from the user's own notes. You get one note. "
    "Write at most {count} questions the user might ask the assistant whose answer is a specific fact stated in this "
    "text: a number, a date, a name, a model, a price, a place, a setting, a decision.\n"
    "Rules:\n"
    "- The question must not contain its answer.\n"
    "- It must make sense on its own, asked out of the blue by someone who does not see the note: name the subject "
    '(say "the Zigbee gateway in the kitchen", not "this device"; "the solar inverter", not "it").\n'
    '- About half "explicit": they mention the notes ("what did I note about ...", "что у меня записано про ...", '
    '"в заметках про ..."). The others "implicit": a natural question about the user\'s affairs that does not mention '
    'notes ("какой ... у нас ...", "when do I ...", "what did we decide about ...").\n'
    "- Spread them over the note: different facts, not one fact asked twice.\n"
    "- key: the answer copied character for character from the text, as short as it can be (one to six words).\n"
    "- Write the questions in {lang}. The key stays as the text has it.\n"
    "- When the text holds no such fact (it is general knowledge, a pasted article with nothing of the user's, or "
    "too vague), return [].\n"
    'Reply with JSON only: [{{"question": "...", "key": "...", "style": "explicit"}}, '
    '{{"question": "...", "key": "...", "style": "implicit"}}]'
)


class NoteLearnError(ValueError):
    """Invalid request (the message is meant for the user)."""


def fold(text: str) -> str:
    return unicodedata.normalize("NFC", text).lower().replace("ё", "е")


def lang_of(text: str) -> str:
    cyr = len(re.findall(r"[а-яёА-ЯЁ]", text))
    lat = len(re.findall(r"[a-zA-Z]", text))
    return "ru" if cyr >= lat else "en"


def build_messages(text: str, title: str = "", folder: str = "", count: int = MAX_QUESTIONS) -> list:
    if not text or not text.strip():
        raise NoteLearnError("The note is empty.")
    body = text[:MAX_TEXT_CHARS]
    prompt = f"Note: {title or '(untitled)'}\nFolder: {folder or '(top)'}\n\n<<<\n{body}\n>>>"
    return [
        {"role": "system", "content": WRITER.format(count=max(1, min(count, MAX_QUESTIONS)), lang=LANG_NAMES[lang_of(text)])},
        {"role": "user", "content": prompt},
    ]


def parse(content: str) -> List[dict]:
    match = re.search(r"\[.*\]", content or "", re.S)
    if not match:
        return []
    try:
        items = json.loads(match.group())
    except json.JSONDecodeError:
        return []
    return [i for i in items if isinstance(i, dict)] if isinstance(items, list) else []


def clean_key(key: object) -> str:
    return str(key or "").strip().strip("«»\"'`")


def check(question: str, key: str, text: str) -> Optional[str]:
    """Why a question cannot be used, or None. The same rules as gb10's questions.py."""
    question, key = question.strip(), clean_key(key)
    if not question or not key:
        return "empty"
    if len(key) > KEY_CHARS or len(key.split()) > KEY_WORDS:
        return "key too long"
    if fold(key) not in fold(text):
        return "key not in the note"
    if fold(key) in fold(question):
        return "the question holds its answer"
    if not re.search(r"\w", key):
        return "key without letters or digits"
    return None


def review(items: List[dict], text: str) -> Dict[str, Any]:
    """The usable questions of *items* and the reasons the others were dropped."""
    kept: List[dict] = []
    dropped: Dict[str, int] = {}
    seen = set()
    for item in items:
        question, key = str(item.get("question") or "").strip(), clean_key(item.get("key"))
        why = check(question, key, text)
        if why is None and fold(question) in seen:
            why = "asked twice"
        if why:
            dropped[why] = dropped.get(why, 0) + 1
            continue
        seen.add(fold(question))
        style = item.get("style") if item.get("style") in ("explicit", "implicit") else "implicit"
        kept.append({"question": question, "key": key, "style": style})
    return {"questions": kept, "dropped": dropped}


def propose(text: str, title: str = "", folder: str = "", count: int = MAX_QUESTIONS) -> Dict[str, Any]:
    """Ask the user's model for questions about one note; returns ``{questions, dropped, model, truncated}``."""
    from agent.auxiliary_client import _read_main_model, call_llm, extract_content_or_reasoning

    messages = build_messages(text, title, folder, count)
    response = call_llm(task="notes", messages=messages, temperature=0.5, timeout=180)
    out = extract_content_or_reasoning(response)
    result = review(parse(out)[: MAX_QUESTIONS + 2], text)
    result["model"] = str(getattr(response, "model", "") or "") or _read_main_model()
    result["truncated"] = len(text) > MAX_TEXT_CHARS
    return result
