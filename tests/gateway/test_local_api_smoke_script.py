"""scripts/local_api_smoke.py against a real in-process API server (what a user runs on their machine)."""

import asyncio
import importlib.util
import json
import threading
from pathlib import Path

import pytest

pytest.importorskip("aiohttp")
pytest.importorskip("fastapi")

from gateway.config import PlatformConfig
from gateway.platforms.api_server import APIServerAdapter

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "local_api_smoke.py"
KEY = "smoke-key-1234567890"


def _load_script():
    spec = importlib.util.spec_from_file_location("local_api_smoke", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def live_server(tmp_path):
    """A real adapter on a free port in a background thread, with a notes library configured."""
    import socket

    from hermes_cli.kanban_db import init_db

    init_db()
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    adapter = APIServerAdapter(PlatformConfig(enabled=True, extra={"key": KEY, "port": port}))
    loop = asyncio.new_event_loop()
    ready, stop = threading.Event(), threading.Event()
    state = {}

    def serve():
        asyncio.set_event_loop(loop)

        async def main():
            state["ok"] = await adapter.connect()
            ready.set()
            while not stop.is_set():
                await asyncio.sleep(0.05)
            await adapter.disconnect()

        loop.run_until_complete(main())

    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    assert ready.wait(10) and state["ok"]
    yield f"http://127.0.0.1:{port}", adapter
    stop.set()
    thread.join(10)


def test_the_smoke_script_passes_against_a_real_server(live_server, tmp_path, monkeypatch):
    url, _adapter = live_server
    notes = tmp_path / "notes"
    notes.mkdir()
    monkeypatch.setattr("plugins.semantic_search.tool.configured_folders", lambda: [notes])
    script = _load_script()

    results = script.run(script.Client(url, KEY), write=True)

    failed = [r for r in results if not r[1]]
    assert not failed, failed
    names = [r[0] for r in results]
    assert "DELETE /api/sessions/{id} (clean up)" in names
    assert "POST /v1/tasks (create a card)" in names and "POST /v1/notes (create a note)" in names
    assert (notes / "API smoke test.md").read_text(encoding="utf-8").endswith("#smoke\n")


def test_the_smoke_script_reports_a_wrong_token_as_failures(live_server):
    url, _adapter = live_server
    script = _load_script()
    results = script.run(script.Client(url, "wrong-token"))
    failed = {r[0] for r in results if not r[1]}
    assert "GET /v1/tasks" in failed and "POST /api/sessions" in failed  # the checks that need the token


def test_the_script_explains_a_missing_discovery_file(tmp_path, capsys):
    script = _load_script()
    assert script.main(["--config", str(tmp_path / "nope.json")]) == 2
    assert "Cannot read" in capsys.readouterr().err


def test_main_reads_api_json_and_prints_pass_lines(live_server, tmp_path, capsys):
    url, _adapter = live_server
    config = tmp_path / "api.json"
    config.write_text(json.dumps({"url": url, "token": KEY, "pid": 0}), encoding="utf-8")
    script = _load_script()
    assert script.main(["--config", str(config)]) == 0
    out = capsys.readouterr().out
    assert "PASS  server answers /health" in out and "checks passed" in out
