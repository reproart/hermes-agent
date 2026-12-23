"""One short question to the chosen model, through the whole path: the key, the model, the network.

For the first setup in the desktop app: a mistake shows there with its reason, not in the first chat.
"""

from __future__ import annotations

from typing import Dict


class NoModel(ValueError):
    """No model has been chosen yet."""


def say_hello(language: str = "English") -> Dict[str, str]:
    """``{answer, model, provider}`` from the main model itself; never from another one in its place."""
    from agent.auxiliary_client import _read_main_model, _read_main_provider, call_llm, extract_content_or_reasoning

    provider, model = _read_main_provider(), _read_main_model()
    if not provider or not model:
        raise NoModel("No model is chosen yet.")
    language = " ".join(language.split())[:40] or "English"
    messages = [{"role": "user", "content": f"Say hello in one short sentence. Answer in this language: {language}."}]
    response = call_llm(task="setup_check", provider=provider, model=model, messages=messages, timeout=60, allow_fallback=False)
    return {"answer": extract_content_or_reasoning(response).strip()[:300], "model": model, "provider": provider}
