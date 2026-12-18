"""One-shot model commands for the desktop note editor (spelling, style, structure, auto-format).

The prompts live here, not in the client: the built-in commands cannot be altered by a request, and
the rules that keep the text's meaning (language, #tags, links, numbers, code, tables) sit in one
system prompt that also covers user-written commands. The client checks the answer afterwards
(tags / links / numbers / code / length) and shows a diff before anything is applied.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Optional

MAX_TEXT_CHARS = 30_000
MAX_INSTRUCTION_CHARS = 2_000

SYSTEM_PROMPT = (
    "You edit notes written in Markdown. You receive a note (or a part of one) and an instruction. "
    "Return ONLY the edited text, with no preface, no explanation and no code fence around it.\n"
    "Rules that always apply:\n"
    "- Keep the meaning. Do not translate, shorten, summarize, expand or rephrase beyond the instruction.\n"
    "- Keep the language of the text, including mixed languages.\n"
    "- Keep every #tag, link, URL, number, date, name, code block, inline code and table exactly as written.\n"
    "- Do not add facts, comments or notes of your own.\n"
    "- If the text needs no change, return it unchanged."
)

COMMANDS: Dict[str, str] = {
    "check_spelling": "Fix spelling, typos and punctuation. Change nothing else: keep wording, line breaks and structure.",
    "improve_style": (
        "Improve the style: make the wording clearer and smoother and remove repetition, while keeping "
        "the author's voice, the meaning and the length roughly the same."
    ),
    "structure": (
        "Structure the text with Markdown: split it into paragraphs, add headings where the topic changes "
        "and turn enumerations into lists. Keep the wording as it is."
    ),
    "autoformat": (
        "Auto-format the text: fix spelling and punctuation, split run-on text into paragraphs, and add "
        "Markdown headings and lists only where they are clearly called for. Keep the wording, the order "
        "and the length essentially as they are."
    ),
}


class NoteAiError(ValueError):
    """Invalid request (the message is meant for the user)."""


def build_messages(text: str, command: Optional[str], instruction: Optional[str]) -> list:
    if not text or not text.strip():
        raise NoteAiError("There is no text to process.")
    if len(text) > MAX_TEXT_CHARS:
        raise NoteAiError(f"The text is too long for one request (max {MAX_TEXT_CHARS} characters).")
    if command:
        if command not in COMMANDS:
            raise NoteAiError(f'Unknown command "{command}".')
        task = COMMANDS[command]
    else:
        task = (instruction or "").strip()
        if not task:
            raise NoteAiError("An instruction is required.")
        if len(task) > MAX_INSTRUCTION_CHARS:
            raise NoteAiError(f"The instruction is too long (max {MAX_INSTRUCTION_CHARS} characters).")
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": f"Instruction: {task}\n\nText:\n<<<\n{text}\n>>>"},
    ]


_WRAPPER = re.compile(r"^\s*```(?:markdown|md|text)?\s*\n(.*)\n```\s*$", re.DOTALL)
_DELIMITERS = re.compile(r"^\s*<<<\s*\n?(.*?)\n?\s*>>>\s*$", re.DOTALL)


def clean_output(text: str, original: str) -> str:
    """Strip wrappers a model adds despite the instructions (a fence around everything, the
    ``<<< >>>`` delimiters). A fence is only removed when the original did not start with one."""
    out = text.strip("\n")
    if not original.lstrip().startswith("```"):
        match = _WRAPPER.match(out)
        if match:
            out = match.group(1)
    match = _DELIMITERS.match(out)
    if match:
        out = match.group(1)
    # keep the original's trailing newline habit
    if original.endswith("\n") and not out.endswith("\n"):
        out += "\n"
    return out


def run(text: str, command: Optional[str] = None, instruction: Optional[str] = None) -> Dict[str, Any]:
    """Run one command over *text* with the user's model; returns ``{text, model, truncated}``."""
    from agent.auxiliary_client import _read_main_model, call_llm, extract_content_or_reasoning

    messages = build_messages(text, command, instruction)
    response = call_llm(task="notes", messages=messages, temperature=0.2, timeout=180)
    out = extract_content_or_reasoning(response)
    choice = response.choices[0]
    model = str(getattr(response, "model", "") or "") or _read_main_model()
    return {
        "text": clean_output(out, text),
        "model": model,
        "truncated": str(getattr(choice, "finish_reason", "") or "") == "length",
    }
