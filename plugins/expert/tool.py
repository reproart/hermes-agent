"""The ``ask_expert`` tool."""

from __future__ import annotations

import logging
import threading
import time
from typing import Any, Dict

from tools.registry import tool_error, tool_result

from . import calls

logger = logging.getLogger(__name__)

TIMEOUT = 300
DEFAULT_PER_DAY = 20

EXPERT_SCHEMA = {
    "name": "ask_expert",
    "description": (
        "Ask the expert, a stronger model of the user's choice, for advice or a check. It has knowledge, not fresh data. "
        "Use it when you are unsure, when a mistake would be costly (a conclusion, calculation or code that is not "
        "trivial), when the task is beyond you, and always when the user asks for it. Not for what you can answer "
        "reliably yourself. It does NOT see this conversation, your tools or files: put everything it needs into the "
        "call. Leave out personal details it does not need. It can be wrong too: weigh its answer, and tell the user "
        f"what it said when that affects yours. At most {calls.PER_ANSWER} questions for one answer."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "question": {"type": "string", "description": "The question, or what to check. Must make sense on its own."},
            "context": {
                "type": "string",
                "description": "All the expert needs: data, code, text, your draft answer and what you are unsure about.",
            },
        },
        "required": ["question"],
    },
}

SYSTEM = """You are an expert consultant. Another AI assistant asks you for help with a question from its work with a user. You do not see their conversation: only the question and the context in this message.
Answer precisely and to the point: the answer first, then the reasoning that matters. If you check a draft, say what is right and what is wrong and how to fix it. Say clearly what you are not sure about and what information is missing. Answer in the language of the question."""


def settings() -> Dict[str, Any]:
    from hermes_cli.config import load_config

    raw = load_config().get("expert")
    raw = raw if isinstance(raw, dict) else {}
    try:
        per_day = max(0, int(raw.get("calls_per_day", DEFAULT_PER_DAY)))
    except (TypeError, ValueError):
        per_day = DEFAULT_PER_DAY
    return {
        "provider": str(raw.get("provider") or "").strip(),
        "model": str(raw.get("model") or "").strip(),
        "calls_per_day": per_day,
        "ask_first": raw.get("ask_first") is True,
    }


def check_expert() -> bool:
    try:
        current = settings()
        return bool(current["provider"] and current["model"])
    except Exception:  # noqa: BLE001 — availability checks must never raise
        return False


def new_answer(session_id: str = "", **_kwargs: Any) -> None:
    """``pre_llm_call`` hook, once for each message of the user."""
    calls.new_answer(str(session_id or ""))


def _ask(provider: str, model: str, message: str) -> str:
    """The expert's words. Never another model's: a stand-in would be the same head asked twice."""
    from agent.auxiliary_client import call_llm, extract_content_or_reasoning
    from tools.interrupt import is_interrupted

    done: Dict[str, Any] = {}

    def run() -> None:
        try:
            messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": message}]
            done["answer"] = extract_content_or_reasoning(
                call_llm(task="expert", provider=provider, model=model, messages=messages, timeout=TIMEOUT, allow_fallback=False)
            )
        except Exception as exc:  # noqa: BLE001 — handed to the caller below
            done["error"] = exc

    # In a thread of its own, so that Stop does not have to wait for a model that thinks for minutes.
    from hermes_constants import get_hermes_home, reset_hermes_home_override, set_hermes_home_override

    home = str(get_hermes_home())

    def run_at_home() -> None:
        token = set_hermes_home_override(home)
        try:
            run()
        finally:
            reset_hermes_home_override(token)

    thread = threading.Thread(target=run_at_home, name="ask-expert", daemon=True)
    thread.start()
    while thread.is_alive():
        if is_interrupted():
            raise InterruptedError("Stopped by the user.")
        time.sleep(0.1)
    if "error" in done:
        raise done["error"]
    return str(done.get("answer") or "").strip()


def handle_expert(args: Dict[str, Any], **kw: Any) -> str:
    from agent.redact import redact_sensitive_text

    question, context = (str((args or {}).get(key) or "").strip() for key in ("question", "context"))
    if not question:
        return tool_error("question is required")
    current = settings()
    name = f"{current['provider']} · {current['model']}"
    # Another provider gets this text: keys and passwords that slipped in stay here.
    question, context = redact_sensitive_text(question, force=True), redact_sensitive_text(context, force=True)
    message = f"{question}\n\n<context>\n{context}\n</context>" if context else question
    if current["ask_first"]:
        from agent.i18n import t
        from tools.approval import confirm_with_user

        agreed = confirm_with_user(f"{question}\n\n{context}".strip(), t("expert.confirm", expert=name))
        if agreed != "accept":
            return tool_error(
                "The question was not sent: the user declined it or could not be asked. Do not send it again; go on without the expert."
            )
    try:
        mark = calls.take(str(kw.get("session_id") or ""), current["calls_per_day"])
    except calls.TooMany as exc:
        return tool_error(str(exc))
    try:
        answer = _ask(current["provider"], current["model"], message)
    except Exception as exc:  # noqa: BLE001 — the agent must learn that nobody answered
        logger.warning("The expert did not answer: %s", exc)
        calls.give_back(mark)
        return tool_error(f"The expert ({name}) did not answer: {str(exc)[:300]}. Tell the user if it matters, and do not present your own view as the expert's.")
    if not answer:
        calls.give_back(mark)
        return tool_error(f"The expert ({name}) returned an empty answer.")
    return tool_result({"expert": name, "answer": answer})
