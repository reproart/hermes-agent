"""Web search and the text of a page, for the user to choose from. After the search panel of Rebox (github.com/reproart/rebox).

The search is the one the agent has (Settings -> web search). A page is read here, without a service or a key; the page reader of
the settings is asked only for a page whose text is drawn by scripts.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Dict, List

logger = logging.getLogger(__name__)

RESULTS = 8
EXCERPT = 3000
#: Less is a menu, a cookie notice or a page drawn by scripts.
_ENOUGH = 200


class LookupFailed(RuntimeError):
    """``code`` lets the app say it in the user's language."""

    def __init__(self, text: str, code: str = "failed"):
        super().__init__(text)
        self.code = code


def _line(value: Any) -> str:
    return " ".join(str(value or "").split())


def search(query: str) -> List[Dict[str, str]]:
    from tools.web_tools import check_web_api_key, web_search_tool

    if not query.strip():
        return []
    answer = json.loads(web_search_tool(_line(query), RESULTS))
    if answer.get("error") or answer.get("success") is False:
        if not check_web_api_key():
            raise LookupFailed("Web search is not set up.", "setup")
        raise LookupFailed(_line(answer.get("error"))[:300] or "The search failed.")
    found = [
        {"title": _line(hit.get("title")), "url": str(hit.get("url") or ""), "text": _line(hit.get("description"))[:400]}
        for hit in (answer.get("data") or {}).get("web") or []
    ]
    # A link the user is to click and send: nothing but the web.
    return list({hit["url"]: hit for hit in found if hit["url"].lower().startswith(("http://", "https://"))}.values())


def _own_reader(url: str) -> str:
    from plugins.feeds.article import extract_article
    from plugins.feeds.fetch import FetchError, decode_body, fetch

    try:
        page = fetch(url, accept="text/html,application/xhtml+xml,text/plain;q=0.8", max_bytes=5 * 1024 * 1024)
    except (FetchError, ValueError) as exc:
        logger.debug("Could not read %s: %s", url, exc)
        return ""
    kind = page.content_type.lower()
    if kind.startswith("text/plain"):
        return decode_body(page.body, page.content_type).strip()
    if kind and "html" not in kind and "xml" not in kind:
        return ""
    return extract_article(decode_body(page.body, page.content_type), page.final_url or url)


def _service_reader(url: str) -> str:
    from tools.web_tools import web_extract_tool

    try:
        # Without the model that shortens pages: the user picked this page and its own words.
        answer = json.loads(asyncio.run(web_extract_tool([url], use_llm_processing=False)))
    except Exception as exc:  # noqa: BLE001 — a second try only; the snippet is still there
        logger.debug("The page reader failed for %s: %s", url, exc)
        return ""
    results = answer.get("results") or [{}]
    return "" if results[0].get("error") else str(results[0].get("content") or "").strip()


def excerpt(text: str, limit: int = EXCERPT) -> Dict[str, Any]:
    """The beginning, cut between paragraphs, or between words in a long one."""
    text = text.strip()
    if len(text) <= limit:
        return {"text": text, "more": False}
    cut = text.rfind("\n\n", limit // 2, limit)
    if cut < 0:
        cut = max(text.rfind(" ", limit // 2, limit), text.rfind("\n", limit // 2, limit))
    return {"text": text[:cut if cut > 0 else limit].rstrip(), "more": True}


def read(url: str) -> Dict[str, Any]:
    """``{"text", "more"}``; an empty text when the page has none that can be read."""
    if not url.lower().startswith(("http://", "https://")):
        raise LookupFailed("Not a web address.")
    text = _own_reader(url)
    if len(text) < _ENOUGH:
        text = max(text, _service_reader(url), key=len)
    return excerpt(text if len(text) >= _ENOUGH else "")
