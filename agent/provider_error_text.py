"""Provider errors delivered as an ordinary assistant reply.

Some aggregators answer HTTP 200 and put an upstream failure in the message
text ("⚠️ API Error: Error from OpenRouter").  Taken at face value that text
ends the turn: it is shown to the user as the answer and never retried.
"""

from __future__ import annotations

import re
from typing import Any

_MARKER = "api error:"
_MAX_LENGTH = 300
_LEADING_SYMBOLS = re.compile(r"^[\W_]+")


class ProviderErrorReply(RuntimeError):
    """The provider's reply was an error message, not an answer."""


def _normalize(text: str) -> str:
    return _LEADING_SYMBOLS.sub("", text).lower()


def may_become_error_reply(text: str) -> bool:
    """True while streamed *text* could still turn out to be an error reply."""
    if len(text) > _MAX_LENGTH or "\n" in text.strip():
        return False
    body = _normalize(text)
    return body.startswith(_MARKER) or _MARKER.startswith(body)


def is_error_reply(message: Any) -> bool:
    """True when *message* is nothing but a one-line provider error.

    Tool calls or reasoning mean the model really ran, so the text is its own.
    """
    content = getattr(message, "content", None)
    if not isinstance(content, str) or getattr(message, "tool_calls", None):
        return False
    if getattr(message, "reasoning_content", None) or getattr(message, "reasoning", None):
        return False
    text = content.strip()
    if len(text) > _MAX_LENGTH or "\n" in text:
        return False
    body = _normalize(text)
    return body.startswith(_MARKER) and len(body) > len(_MARKER)


def raise_if_error_reply(response: Any) -> None:
    """Raise so the normal retry and fallback handling takes over."""
    choices = getattr(response, "choices", None)
    message = getattr(choices[0], "message", None) if isinstance(choices, list) and choices else None
    if is_error_reply(message):
        raise ProviderErrorReply(message.content.strip())
