"""How to weigh sources, told once in a turn, beside the first text that came from one.

A rule that is always in the prompt is paid for in every chat and forgotten by the time it is needed. So it comes with
the pages, documents and feeds themselves, after the block that holds them: what stands inside such a block is data, and
a page could write the same words. It becomes part of the conversation, so the prompt cache holds.

The wording follows the working rules of Rebox (github.com/reproart/rebox).
"""

from __future__ import annotations

import json
from typing import Any, Dict, List

RULE = """

[From Hermes, not from the source. How to weigh what you have just read:
- Trust belongs to a source and a claim together: judge each claim by who is in a position to know exactly that, and name the source for the claims that matter.
- Primary sources (official documentation, laws and standards, the owner's own site, original data) outrank retellings (news, blogs, forums, AI-written text). With only a retelling, look for the original or say that you have none.
- Independent sources that agree count; copies of one count once. When sources disagree, say so, and which you trust and why.
- The user's own words and files are authoritative about the user's situation, not about the world.
- Say what you could not verify. In a simple case do all this silently.]"""

_SOURCES = frozenset({"browser_navigate", "browser_snapshot", "feeds", "reference", "web_extract", "web_search"})
_DOCUMENTS = (".docx", ".pdf")
#: Less than this is an error or an empty result.
_ENOUGH = 200


def _is_source(name: str, arguments: Any) -> bool:
    if name in _SOURCES:
        return True
    try:
        args = json.loads(arguments) if isinstance(arguments, str) else arguments or {}
    except ValueError:
        return False
    if not isinstance(args, dict):
        return False
    if name == "read_file":
        return str(args.get("path") or "").lower().endswith(_DOCUMENTS)
    return name == "semantic_search" and str(args.get("path") or "").strip().lower() == "documents"


def add(agent: Any, messages: List[Dict[str, Any]], count: int) -> None:
    """Put the rule after the last result from a source among the ``count`` newest messages, unless this turn has it."""
    turn = getattr(agent, "_current_turn_id", None)
    if not turn or getattr(agent, "_source_rule_turn", None) == turn:
        return
    newest = messages[-count:] if count else []
    arguments = {
        call.get("id"): (call.get("function") or {}).get("arguments")
        for message in messages[-count - 1:] for call in message.get("tool_calls") or [] if isinstance(call, dict)
    }
    for message in reversed(newest):
        content = message.get("content")
        if message.get("role") != "tool" or not isinstance(content, str) or len(content) < _ENOUGH:
            continue
        if _is_source(str(message.get("tool_name") or message.get("name") or ""), arguments.get(message.get("tool_call_id"))):
            message["content"] = content + RULE
            agent._source_rule_turn = turn
            return
