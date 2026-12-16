"""DeepSeek web search + page fetch — plugin form.

Subclasses :class:`agent.web_search_provider.WebSearchProvider` and uses
DeepSeek's two standalone JSON APIs (https://api-docs.deepseek.com/guides/search):

- ``POST /v1/tools/search`` — ``{"query", "count", "need_content"}`` →
  ``{"results": [{"title", "url", "snippet", "summary", ...}]}``
- ``POST /v1/tools/fetch``  — ``{"url"}`` → ``{"title", "content"}`` (Markdown)

Both are billed per *successful* request (not per token), so this provider is
only used when selected explicitly — it is deliberately kept out of the
automatic "whichever key is present" fallback (``is_available()`` also
requires the selection), even though the key (``DEEPSEEK_API_KEY``) is the
same one the DeepSeek model provider uses.

Config::

    web:
      search_backend: "deepseek"
      extract_backend: "deepseek"
      backend: "deepseek"          # shared fallback for both

Env::

    DEEPSEEK_API_KEY=...           # https://platform.deepseek.com/api_keys

The endpoint host is fixed on purpose: ``DEEPSEEK_BASE_URL`` points at the chat
API (and may be a proxy that does not implement the tools endpoints).
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional

from agent.web_search_provider import WebSearchProvider

logger = logging.getLogger(__name__)

_BASE_URL = "https://api.deepseek.com"
_MAX_COUNT = 50  # documented upper bound of the Search API's `count`


def _api_key() -> str:
    return os.getenv("DEEPSEEK_API_KEY", "").strip()


def _explicitly_selected() -> bool:
    """True when the user picked DeepSeek in ``web.*backend`` config."""
    from agent.web_search_registry import _read_config_key

    return any(
        (_read_config_key("web", key) or "").lower() == "deepseek"
        for key in ("backend", "search_backend", "extract_backend")
    )


def _error_message(response: Any) -> str:
    """Best-effort human text from an OpenAI-style error body."""
    try:
        err = response.json().get("error") or {}
        text = err.get("message")
    except Exception:  # noqa: BLE001 — body may not be JSON
        text = None
    return text or f"HTTP {response.status_code}"


def _deepseek_post(endpoint: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """POST to a DeepSeek tools endpoint and return the parsed JSON.

    Raises ``ValueError`` (with a user-facing message) for a missing key and
    for any non-200 answer; the callers turn that into an error response.
    """
    import httpx

    key = _api_key()
    if not key:
        raise ValueError(
            "DEEPSEEK_API_KEY environment variable not set. "
            "Get a key at https://platform.deepseek.com/api_keys"
        )

    response = httpx.post(
        f"{_BASE_URL}/v1/tools/{endpoint}",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        json=payload,
        timeout=60,
    )
    if response.status_code != 200:
        message = _error_message(response)
        if response.status_code == 402:
            message = f"{message} (DeepSeek account balance is insufficient)"
        elif response.status_code == 429:
            message = f"{message} (rate limited, try again shortly)"
        raise ValueError(f"DeepSeek {endpoint} failed [{response.status_code}]: {message}")
    return response.json()


def _normalize_search_results(response: Dict[str, Any]) -> Dict[str, Any]:
    """Map the Search API response to ``{success, data: {web: [...]}}``.

    ``summary`` (600-800 chars, written for a model) is the description when
    present; the short UI ``snippet`` is the fallback.
    """
    web: List[Dict[str, Any]] = []
    for i, item in enumerate(response.get("results") or []):
        web.append(
            {
                "title": item.get("title") or "",
                "url": item.get("url") or "",
                "description": item.get("summary") or item.get("snippet") or "",
                "position": i + 1,
            }
        )
    return {"success": True, "data": {"web": web}}


def _fetched_document(url: str, page: Dict[str, Any]) -> Dict[str, Any]:
    title = page.get("title") or ""
    content = page.get("content") or ""
    return {
        "url": url,
        "title": title,
        "content": content,
        "raw_content": content,
        "metadata": {"sourceURL": url, "title": title},
    }


class DeepSeekWebSearchProvider(WebSearchProvider):
    """DeepSeek Search API + Fetch API."""

    @property
    def name(self) -> str:
        return "deepseek"

    @property
    def display_name(self) -> str:
        return "DeepSeek"

    def is_available(self) -> bool:
        # Paid per request, and the key is the same one the chat provider
        # uses: having DEEPSEEK_API_KEY must not by itself switch web search
        # on (the registry falls back to "the only available provider").
        # Selecting it in config (or `hermes tools`) is what opts in.
        return bool(_api_key()) and _explicitly_selected()

    def supports_search(self) -> bool:
        return True

    def supports_extract(self) -> bool:
        return True

    def search(self, query: str, limit: int = 5) -> Dict[str, Any]:
        try:
            from tools.interrupt import is_interrupted

            if is_interrupted():
                return {"success": False, "error": "Interrupted"}

            count = max(1, min(int(limit), _MAX_COUNT))
            logger.info("DeepSeek search: '%s' (count=%d)", query, count)
            raw = _deepseek_post(
                "search", {"query": query, "count": count, "need_content": False}
            )
            return _normalize_search_results(raw)
        except ValueError as exc:
            return {"success": False, "error": str(exc)}
        except Exception as exc:  # noqa: BLE001 — including httpx errors
            logger.warning("DeepSeek search error: %s", exc)
            return {"success": False, "error": f"DeepSeek search failed: {exc}"}

    def extract(self, urls: List[str], **kwargs: Any) -> List[Dict[str, Any]]:
        """Fetch each URL (the API takes one page per request).

        Per-URL failures become items with an ``error`` field instead of
        failing the whole call, matching the other providers.
        """
        from tools.interrupt import is_interrupted

        documents: List[Dict[str, Any]] = []
        for url in urls:
            if is_interrupted():
                documents.append({"url": url, "title": "", "content": "", "error": "Interrupted"})
                continue
            try:
                logger.info("DeepSeek fetch: %s", url)
                page = _deepseek_post("fetch", {"url": url})
                documents.append(_fetched_document(url, page))
            except ValueError as exc:
                documents.append({"url": url, "title": "", "content": "", "error": str(exc)})
            except Exception as exc:  # noqa: BLE001
                logger.warning("DeepSeek fetch error for %s: %s", url, exc)
                documents.append(
                    {"url": url, "title": "", "content": "", "error": f"DeepSeek fetch failed: {exc}"}
                )
        return documents

    def get_setup_schema(self) -> Dict[str, Any]:
        return {
            "name": "DeepSeek",
            "badge": "paid",
            "tag": "Search + fetch via DeepSeek's own APIs ($0.75 per 1,000 successful requests).",
            "env_vars": [
                {
                    "key": "DEEPSEEK_API_KEY",
                    "prompt": "DeepSeek API key",
                    "url": "https://platform.deepseek.com/api_keys",
                },
            ],
        }
