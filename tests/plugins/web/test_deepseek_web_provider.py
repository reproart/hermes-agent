"""DeepSeek web provider: request shapes, normalisation, errors, opt-in gating.

HTTP is stubbed at ``httpx.post`` (the one network seam); everything else is
the real provider + registry.
"""
from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Dict

import pytest

from plugins.web.deepseek import provider as ds
from plugins.web.deepseek.provider import DeepSeekWebSearchProvider


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DEEPSEEK_API_KEY", raising=False)


class _Resp:
    def __init__(self, status: int = 200, body: Any = None) -> None:
        self.status_code = status
        self._body = body if body is not None else {}

    def json(self) -> Any:
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


@pytest.fixture
def post(monkeypatch: pytest.MonkeyPatch):
    """Stub httpx.post; returns the list of (url, kwargs) calls and a setter."""
    import httpx

    calls: list = []
    state: Dict[str, Any] = {"queue": []}

    def fake_post(url: str, **kwargs: Any) -> _Resp:
        calls.append((url, kwargs))
        queue = state["queue"]
        return queue.pop(0) if len(queue) > 1 else queue[0]

    monkeypatch.setattr(httpx, "post", fake_post)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-test")
    return SimpleNamespace(calls=calls, reply=lambda *r: state.__setitem__("queue", list(r)))


def test_search_sends_the_documented_request_and_normalises_results(post) -> None:
    post.reply(
        _Resp(
            body={
                "results": [
                    {"title": "A", "url": "https://a.example", "snippet": "short", "summary": "long summary"},
                    {"title": "B", "url": "https://b.example", "snippet": "only snippet", "summary": ""},
                ]
            }
        )
    )

    out = DeepSeekWebSearchProvider().search("deepseek v4", limit=7)

    url, kwargs = post.calls[0]
    assert url == "https://api.deepseek.com/v1/tools/search"
    assert kwargs["headers"]["Authorization"] == "Bearer sk-test"
    assert kwargs["json"] == {"query": "deepseek v4", "count": 7, "need_content": False}
    assert out == {
        "success": True,
        "data": {
            "web": [
                # The model-oriented summary wins; the UI snippet is the fallback.
                {"title": "A", "url": "https://a.example", "description": "long summary", "position": 1},
                {"title": "B", "url": "https://b.example", "description": "only snippet", "position": 2},
            ]
        },
    }


@pytest.mark.parametrize("limit,expected", [(0, 1), (-5, 1), (3, 3), (999, 50)])
def test_search_count_stays_within_the_documented_range(post, limit: int, expected: int) -> None:
    post.reply(_Resp(body={"results": []}))

    out = DeepSeekWebSearchProvider().search("q", limit=limit)

    assert post.calls[0][1]["json"]["count"] == expected
    assert out == {"success": True, "data": {"web": []}}  # no matches is not an error


def test_search_errors_are_reported_not_raised(post, monkeypatch: pytest.MonkeyPatch) -> None:
    post.reply(_Resp(402, {"error": {"message": "Insufficient Balance"}}))
    out = DeepSeekWebSearchProvider().search("q")
    assert out["success"] is False
    assert "Insufficient Balance" in out["error"] and "balance" in out["error"]

    post.reply(_Resp(429, {"error": {"message": "too fast"}}))
    assert "too fast" in DeepSeekWebSearchProvider().search("q")["error"]

    post.reply(_Resp(500, ValueError("not json")))
    assert "500" in DeepSeekWebSearchProvider().search("q")["error"]

    monkeypatch.delenv("DEEPSEEK_API_KEY")
    missing = DeepSeekWebSearchProvider().search("q")
    assert missing["success"] is False and "DEEPSEEK_API_KEY" in missing["error"]


def test_extract_fetches_each_url_and_keeps_going_after_a_failure(post) -> None:
    post.reply(
        _Resp(body={"title": "T1", "content": "# T1\n\nbody"}),
        _Resp(404, {"error": {"message": "no usable content"}}),
    )

    docs = DeepSeekWebSearchProvider().extract(["https://ok.example", "https://gone.example"])

    assert [c[0] for c in post.calls] == ["https://api.deepseek.com/v1/tools/fetch"] * 2
    assert [c[1]["json"] for c in post.calls] == [{"url": "https://ok.example"}, {"url": "https://gone.example"}]
    assert docs[0] == {
        "url": "https://ok.example",
        "title": "T1",
        "content": "# T1\n\nbody",
        "raw_content": "# T1\n\nbody",
        "metadata": {"sourceURL": "https://ok.example", "title": "T1"},
    }
    assert docs[1]["url"] == "https://gone.example"
    assert "no usable content" in docs[1]["error"] and docs[1]["content"] == ""


def test_capabilities_and_setup_schema_reuse_the_existing_key() -> None:
    p = DeepSeekWebSearchProvider()

    assert (p.name, p.supports_search(), p.supports_extract()) == ("deepseek", True, True)
    schema = p.get_setup_schema()
    # The chat provider's key is reused; no new env var is introduced.
    assert [v["key"] for v in schema["env_vars"]] == ["DEEPSEEK_API_KEY"]
    assert schema["badge"] == "paid"


def _select(monkeypatch: pytest.MonkeyPatch, **web: str) -> None:
    import agent.web_search_registry as reg

    monkeypatch.setattr(reg, "_read_config_key", lambda *path: web.get(path[-1]))


def test_a_deepseek_key_alone_does_not_switch_web_search_on(monkeypatch: pytest.MonkeyPatch) -> None:
    """Billing is per request, so only an explicit selection opts in."""
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-test")
    _select(monkeypatch)  # nothing configured
    assert DeepSeekWebSearchProvider().is_available() is False

    _select(monkeypatch, backend="tavily")
    assert DeepSeekWebSearchProvider().is_available() is False


@pytest.mark.parametrize("key", ["backend", "search_backend", "extract_backend"])
def test_selecting_deepseek_in_config_opts_in(monkeypatch: pytest.MonkeyPatch, key: str) -> None:
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-test")
    _select(monkeypatch, **{key: "DeepSeek"})
    assert DeepSeekWebSearchProvider().is_available() is True

    monkeypatch.delenv("DEEPSEEK_API_KEY")
    assert DeepSeekWebSearchProvider().is_available() is False  # selected but no key


def test_registry_resolves_deepseek_when_configured_and_never_by_accident(monkeypatch: pytest.MonkeyPatch) -> None:
    from agent.web_search_registry import _resolve
    from hermes_cli.plugins import _ensure_plugins_discovered

    _ensure_plugins_discovered()
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-test")
    for other in ("TAVILY_API_KEY", "EXA_API_KEY", "PARALLEL_API_KEY", "FIRECRAWL_API_KEY", "SEARXNG_URL",
                  "BRAVE_SEARCH_API_KEY", "XAI_API_KEY"):
        monkeypatch.delenv(other, raising=False)

    # Explicit config selects it for both capabilities.
    assert _resolve("deepseek", capability="search").name == "deepseek"
    assert _resolve("deepseek", capability="extract").name == "deepseek"

    # No selection: the key by itself never makes it the fallback.
    _select(monkeypatch)
    for capability in ("search", "extract"):
        resolved = _resolve(None, capability=capability)
        assert resolved is None or resolved.name != "deepseek"
