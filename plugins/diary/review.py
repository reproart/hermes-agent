"""A second look at a conclusion by the same model without the conversation it came from.

Whoever has made a mistake tends to say "I knew it all along". So the model's judgement of an earlier expectation goes
once more to the model, alone, with nothing but what was written then and now; what it doubts goes back to the first,
which decides. The form of the report comes from the second pass of Rebox (github.com/reproart/rebox). (Another family of models can be asked instead: ``auxiliary.diary`` in config.yaml.)
"""

from __future__ import annotations

import logging
from typing import Optional

logger = logging.getLogger(__name__)

_TASK = """You are a fresh reviewer and check one conclusion. You see all there is, but not how the author came to it; nobody will answer questions.

Someone wrote down in advance what they expected, or what they could not explain. Now they judge what became of it. Look for what the author would like to overlook:
- Does what happened really decide it, or is the earlier text being read more kindly now than it was written?
- Can the source be trusted this far? Something seen oneself, something told by a person and something read are not the same, and each can be wrong. Doubt in proportion: do not reject a plain fact for lack of proof.
- If there is an explanation, does it explain, or does it only say the same again in other words?

Do not rewrite the text. Reply with a short report, in the language of the texts:
1. Checked: each claim that matters, then "confirmed", "wrong" or "unverified", with the words in the texts that show it. What the texts do not show is unverified, however likely it sounds.
2. Corrections: what must change. Only what you have evidence for; "none" is a good answer.
3. Missing: what was written then and is passed over now."""


def second_look(earlier: str, verdict: str, happened: str, source: str) -> Optional[str]:
    """The doubts, or None when nobody could be asked."""
    from agent.auxiliary_client import call_llm, extract_content_or_reasoning

    case = f"Written then:\n{earlier}\n\nVerdict now: {verdict}\n\nWhat happened and what the author thinks:\n{happened}\n\nHow the author knows: {source}"
    try:
        messages = [{"role": "system", "content": _TASK}, {"role": "user", "content": case}]
        return extract_content_or_reasoning(call_llm(task="diary", messages=messages, timeout=120)).strip() or None
    except Exception:  # noqa: BLE001 — without a second look the entry is still worth keeping
        logger.warning("No second look at a diary entry", exc_info=True)
        return None
