"""Local API: task endpoints, the loopback Host guard and the discovery file."""

import json
import os
import stat

import pytest

pytest.importorskip("aiohttp")
pytest.importorskip("fastapi")

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from gateway.config import PlatformConfig
from gateway.platforms.api_server import APIServerAdapter, loopback_host_middleware
from gateway.platforms.api_tasks import register_task_routes

KEY = "test-key-1234567890"
AUTH = {"Authorization": f"Bearer {KEY}"}


def _adapter(host="127.0.0.1"):
    return APIServerAdapter(PlatformConfig(enabled=True, extra={"key": KEY, "host": host}))


def _app(adapter):
    app = web.Application(middlewares=[loopback_host_middleware])
    app["api_server_adapter"] = adapter
    register_task_routes(app, adapter)
    app.router.add_get("/health", adapter._handle_health)
    return app


@pytest.fixture
def board():
    from hermes_cli import kanban_db

    kanban_db.create_board("embs", name="Embs")
    return "embs"


async def _client(adapter=None):
    return TestClient(TestServer(_app(adapter or _adapter())))


@pytest.mark.asyncio
async def test_tasks_require_the_key():
    async with await _client() as cli:
        assert (await cli.get("/v1/tasks")).status == 401
        assert (await cli.get("/v1/tasks", headers={"Authorization": "Bearer wrong"})).status == 401


@pytest.mark.asyncio
async def test_create_list_filter_and_owner(board):
    async with await _client() as cli:
        mine = await cli.post("/v1/tasks", json={"board": board, "title": "Order a bank card"}, headers=AUTH)
        assert mine.status == 201
        mine_task = (await mine.json())["task"]
        assert mine_task["owner"] == "me" and mine_task["assignee"] is None and mine_task["board"] == board

        theirs = await cli.post(
            "/v1/tasks", json={"board": board, "title": "Summarise the inbox", "owner": "agent", "priority": 3}, headers=AUTH
        )
        agent_task = (await theirs.json())["task"]
        assert agent_task["owner"] == "agent" and agent_task["assignee"] == board and agent_task["priority"] == 3

        listed = await (await cli.get(f"/v1/tasks?board={board}", headers=AUTH)).json()
        assert listed["count"] == 2 and {t["title"] for t in listed["tasks"]} == {"Order a bank card", "Summarise the inbox"}

        only_agent = await (await cli.get(f"/v1/tasks?board={board}&owner=agent", headers=AUTH)).json()
        assert [t["id"] for t in only_agent["tasks"]] == [agent_task["id"]]
        assert (await cli.get(f"/v1/tasks?board={board}&owner=bot", headers=AUTH)).status == 400
        assert (await cli.get(f"/v1/tasks?board={board}&limit=1", headers=AUTH)).status == 200


@pytest.mark.asyncio
async def test_validation_and_missing_board(board):
    async with await _client() as cli:
        assert (await cli.post("/v1/tasks", json={"board": board, "title": "  "}, headers=AUTH)).status == 400
        assert (await cli.post("/v1/tasks", data="not json", headers=AUTH)).status == 400
        missing = await cli.post("/v1/tasks", json={"board": "nope", "title": "x"}, headers=AUTH)
        assert missing.status == 404 and (await missing.json())["error"]["code"] == "not_found"


@pytest.mark.asyncio
async def test_idempotency_key_prevents_duplicates(board):
    async with await _client() as cli:
        body = {"board": board, "title": "From an email", "idempotency_key": "mail-42"}
        first = (await (await cli.post("/v1/tasks", json=body, headers=AUTH)).json())["task"]
        second = (await (await cli.post("/v1/tasks", json=body, headers=AUTH)).json())["task"]
        assert first["id"] == second["id"]


@pytest.mark.asyncio
async def test_comment_complete_and_read_back(board):
    async with await _client() as cli:
        task = (await (await cli.post("/v1/tasks", json={"board": board, "title": "Pay the invoice"}, headers=AUTH)).json())["task"]
        url = f"/v1/tasks/{task['id']}"

        assert (await cli.post(f"{url}/comments?board={board}", json={"text": "Paid by card", "author": "script"}, headers=AUTH)).status == 201
        assert (await cli.post(f"{url}/comments?board={board}", json={"text": " "}, headers=AUTH)).status == 400

        done = await cli.patch(f"{url}?board={board}", json={"status": "done"}, headers=AUTH)
        assert done.status == 200 and (await done.json())["task"]["status"] == "done"

        detail = await (await cli.get(f"{url}?board={board}", headers=AUTH)).json()
        assert detail["task"]["status"] == "done"
        assert [c["body"] for c in detail["comments"]] == ["Paid by card"] and detail["comments"][0]["author"] == "script"

        done_only = await (await cli.get(f"/v1/tasks?board={board}&status=done", headers=AUTH)).json()
        assert [t["id"] for t in done_only["tasks"]] == [task["id"]]  # finished cards stay listed


@pytest.mark.asyncio
async def test_patch_owner_priority_and_errors(board):
    async with await _client() as cli:
        task = (await (await cli.post("/v1/tasks", json={"board": board, "title": "Triage"}, headers=AUTH)).json())["task"]
        url = f"/v1/tasks/{task['id']}?board={board}"

        handed = (await (await cli.patch(url, json={"owner": "agent", "priority": 5}, headers=AUTH)).json())["task"]
        assert handed["owner"] == "agent" and handed["priority"] == 5
        back = (await (await cli.patch(url, json={"owner": "me"}, headers=AUTH)).json())["task"]
        assert back["owner"] == "me"

        assert (await cli.patch(url, json={}, headers=AUTH)).status == 400
        assert (await cli.patch(url, json={"owner": "robot"}, headers=AUTH)).status == 400
        assert (await cli.get(f"/v1/tasks/t_nope?board={board}", headers=AUTH)).status == 404


@pytest.mark.asyncio
async def test_due_date(board):
    async with await _client() as cli:
        made = await cli.post("/v1/tasks", json={"board": board, "title": "Tax", "due_date": "2027-01-05"}, headers=AUTH)
        task = (await made.json())["task"]
        assert task["due_date"] == "2027-01-05"
        url = f"/v1/tasks/{task['id']}?board={board}"
        assert (await cli.patch(url, json={"due_date": "soon"}, headers=AUTH)).status == 400
        cleared = await cli.patch(url, json={"due_date": None}, headers=AUTH)
        assert (await cleared.json())["task"]["due_date"] is None


@pytest.mark.asyncio
async def test_boards_list(board):
    async with await _client() as cli:
        boards = await (await cli.get("/v1/boards", headers=AUTH)).json()
        slugs = [b.get("slug") for b in (boards["boards"] if isinstance(boards, dict) else boards)]
        assert board in slugs


# -- loopback Host guard ------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_a_rebound_hostname_is_refused_on_a_loopback_bind():
    async with await _client() as cli:
        assert (await cli.get("/health")).status == 200
        for host in ("127.0.0.1:8642", "localhost:8642", "localhost", "[::1]:8642"):
            assert (await cli.get("/health", headers={"Host": host})).status == 200, host
        rebound = await cli.get("/health", headers={"Host": "evil.example.com:8642"})
        assert rebound.status == 403 and (await rebound.json())["error"]["code"] == "host_not_allowed"


@pytest.mark.asyncio
async def test_a_network_bind_is_not_subject_to_the_host_guard():
    async with await _client(_adapter(host="0.0.0.0")) as cli:
        assert (await cli.get("/health", headers={"Host": "hermes.internal:8642"})).status == 200


# -- discovery file -------------------------------------------------------------------------------

def test_discovery_file_is_private_and_removed_only_by_its_owner():
    adapter = _adapter()
    adapter._write_discovery_file()
    path = adapter.discovery_file_path()

    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["url"] == "http://127.0.0.1:8642" and data["token"] == KEY and data["pid"] == os.getpid()
    if os.name == "posix":
        assert stat.S_IMODE(path.stat().st_mode) == 0o600

    # a file left by another process is not ours to delete
    path.write_text(json.dumps({**data, "pid": os.getpid() + 99999}), encoding="utf-8")
    adapter._remove_discovery_file()
    assert path.exists()

    path.write_text(json.dumps(data), encoding="utf-8")
    adapter._remove_discovery_file()
    assert not path.exists()
