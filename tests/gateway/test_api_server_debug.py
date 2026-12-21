"""Local API: the developer endpoint (last requests sent to the model)."""

import json

import pytest

pytest.importorskip("aiohttp")

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from gateway.config import PlatformConfig
from gateway.platforms.api_debug import register_debug_routes, summarize
from gateway.platforms.api_server import APIServerAdapter
from plugins import debug_requests as store

KEY = "test-key-1234567890"
AUTH = {"Authorization": f"Bearer {KEY}"}


def _client():
    adapter = APIServerAdapter(PlatformConfig(enabled=True, extra={"key": KEY}))
    app = web.Application()
    app["api_server_adapter"] = adapter
    register_debug_routes(app, adapter)
    return TestClient(TestServer(app))


def _request(session="s1", extra_message=None):
    messages = [
        {"role": "system", "content": "You are Hermes. " * 20},
        {"role": "user", "content": "Hello"},
    ]
    if extra_message:
        messages.append(extra_message)
    tools = [
        {"type": "function", "function": {"name": "terminal", "description": "run", "parameters": {}}},
        {"type": "function", "function": {"name": "read_file", "description": "read", "parameters": {}}},
    ]
    return dict(
        session_id=session, platform="api_server", model="m-1", provider="p", api_mode="chat_completions",
        api_call_count=1, approx_input_tokens=1234, request_char_count=5678,
        request={"method": "POST", "body": {"model": "m-1", "messages": messages, "tools": tools, "temperature": 0.2}},
    )


@pytest.fixture
def on(monkeypatch):
    monkeypatch.setattr(store, "_active", True)
    store.clear()
    yield
    store.clear()


@pytest.mark.asyncio
async def test_off_by_default_and_needs_the_key(monkeypatch):
    monkeypatch.setattr(store, "_active", False)
    async with _client() as cli:
        assert (await cli.get("/v1/debug/last-request")).status == 401
        off = await cli.get("/v1/debug/last-request", headers=AUTH)
        assert off.status == 404 and (await off.json())["error"]["code"] == "debug_off"
        assert (await cli.delete("/v1/debug/requests", headers=AUTH)).status == 404


@pytest.mark.asyncio
async def test_full_view_shows_messages_tools_parameters_and_the_sizes(on):
    store.record(**_request())
    async with _client() as cli:
        body = await (await cli.get("/v1/debug/last-request", headers=AUTH)).json()
    assert body["enabled"] is True and body["kept"] == 1
    item = body["requests"][0]
    assert [m["role"] for m in item["messages"]] == ["system", "user"]
    assert [t["function"]["name"] for t in item["tools"]] == ["terminal", "read_file"]
    assert item["parameters"] == {"model": "m-1", "temperature": 0.2}
    summary = item["summary"]
    assert summary["messages"] == {"count": 2, "by_role": {"system": 1, "user": 1}}
    assert summary["system_prompt_chars"] == len("You are Hermes. " * 20)
    assert summary["tools"]["count"] == 2 and summary["tools"]["names"] == ["terminal", "read_file"]
    assert summary["approx_input_tokens"] == 1234 and item["model"] == "m-1" and item["session_id"] == "s1"


@pytest.mark.asyncio
async def test_summary_view_is_small_and_n_picks_how_many_newest_first(on):
    for n in range(3):
        store.record(**_request(session=f"s{n}"))
    async with _client() as cli:
        body = await (await cli.get("/v1/debug/last-request?n=2&view=summary", headers=AUTH)).json()
        assert [r["session_id"] for r in body["requests"]] == ["s2", "s1"]
        assert "messages" not in body["requests"][0] and "tools" not in body["requests"][0]
        assert (await cli.get("/v1/debug/last-request?n=x", headers=AUTH)).status == 400
        assert (await cli.get("/v1/debug/last-request?view=raw", headers=AUTH)).status == 400


@pytest.mark.asyncio
async def test_secrets_and_images_never_leave(on):
    secret = "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789"
    image = {"role": "user", "content": [
        {"type": "text", "text": f"my key is {secret}"},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64," + "A" * 5000}},
    ]}
    store.record(**_request(extra_message=image))
    async with _client() as cli:
        text = await (await cli.get("/v1/debug/last-request", headers=AUTH)).text()
    assert secret not in text and "A" * 300 not in text and "image omitted" in text


@pytest.mark.asyncio
async def test_clear_forgets_everything(on):
    store.record(**_request())
    async with _client() as cli:
        assert (await (await cli.delete("/v1/debug/requests", headers=AUTH)).json()) == {"cleared": 1}
        assert (await (await cli.get("/v1/debug/last-request", headers=AUTH)).json())["requests"] == []


def test_summarize_handles_responses_api_shapes():
    entry = {"request": {"body": {"input": [{"role": "user", "content": "hi"}], "instructions": "be brief", "tools": [{"name": "t", "type": "function"}]}}}
    s = summarize(entry)
    assert s["messages"]["count"] == 1 and s["system_prompt_chars"] == len("be brief") and s["tools"]["names"] == ["t"]
