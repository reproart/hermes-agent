"""Local API: notes library endpoints (list/search, read, create, append) and their confinement."""

import os
from pathlib import Path

import pytest

pytest.importorskip("aiohttp")

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer

from gateway.config import PlatformConfig
from gateway.platforms.api_notes import register_note_routes, safe_title, unique_path
from gateway.platforms.api_server import APIServerAdapter

KEY = "test-key-1234567890"
AUTH = {"Authorization": f"Bearer {KEY}"}


@pytest.fixture
def library(tmp_path, monkeypatch):
    first = tmp_path / "ia" / "Work"
    second = tmp_path / "ia" / "Home"
    first.mkdir(parents=True)
    second.mkdir(parents=True)
    (first / "plan.md").write_text("# Plan\nCook beet soup recipe.\n", encoding="utf-8")
    (second / "car.txt").write_text("Change oil and filter in the engine.\n", encoding="utf-8")
    (tmp_path / "secret.md").write_text("outside the library", encoding="utf-8")
    monkeypatch.setattr("plugins.semantic_search.tool.configured_folders", lambda: [first, second])
    return first, second


def _client():
    adapter = APIServerAdapter(PlatformConfig(enabled=True, extra={"key": KEY}))
    app = web.Application()
    app["api_server_adapter"] = adapter
    register_note_routes(app, adapter)
    return TestClient(TestServer(app))


@pytest.mark.asyncio
async def test_requires_the_key_and_a_library(monkeypatch):
    monkeypatch.setattr("plugins.semantic_search.tool.configured_folders", lambda: [])
    async with _client() as cli:
        assert (await cli.get("/v1/notes")).status == 401
        missing = await cli.get("/v1/notes", headers=AUTH)
        assert missing.status == 404 and (await missing.json())["error"]["code"] == "no_library"


def test_title_and_name_helpers(tmp_path):
    assert safe_title('  a/b\\c:d*e?"f<g>h|i  ') == "a b c d e f g h i"
    assert safe_title("x" * 200) == "x" * 80
    assert safe_title("...") == ""
    (tmp_path / "Note.md").write_text("x")
    (tmp_path / "Note 2.md").write_text("x")
    assert unique_path(tmp_path, "Note", ".md").name == "Note 3.md"


@pytest.mark.asyncio
async def test_create_never_overwrites_and_sanitises(library):
    first, _ = library
    async with _client() as cli:
        body = {"title": "plan", "text": "second plan"}
        made = await cli.post("/v1/notes", json=body, headers=AUTH)
        assert made.status == 201
        note = (await made.json())["note"]
        assert note["name"] == "plan 2.md" and (first / "plan.md").read_text(encoding="utf-8").startswith("# Plan")
        assert (first / "plan 2.md").read_text(encoding="utf-8") == "second plan\n"

        titled = (await (await cli.post("/v1/notes", json={"title": "../../etc/x", "text": "t"}, headers=AUTH)).json())["note"]
        assert "/" not in titled["name"] and Path(titled["absolute_path"]).parent == first

        auto = (await (await cli.post("/v1/notes", json={"text": "First line becomes the name\nbody"}, headers=AUTH)).json())["note"]
        assert auto["name"] == "First line becomes the name.md"

        tagged = (await (await cli.post("/v1/notes", json={"title": "Tagged", "text": "body", "tags": ["ai", "#embs"], "ext": "txt"}, headers=AUTH)).json())["note"]
        assert tagged["name"] == "Tagged.txt"
        assert (first / "Tagged.txt").read_text(encoding="utf-8") == "body\n\n#ai #embs\n"


@pytest.mark.asyncio
async def test_create_in_a_subfolder_a_chosen_root_and_with_validation(library):
    first, second = library
    async with _client() as cli:
        sub = (await (await cli.post("/v1/notes", json={"title": "Idea", "text": "x", "folder": "Inbox/Mail"}, headers=AUTH)).json())["note"]
        assert Path(sub["absolute_path"]) == first / "Inbox" / "Mail" / "Idea.md"

        other = (await (await cli.post("/v1/notes", json={"title": "Home note", "text": "x", "root": "Home"}, headers=AUTH)).json())["note"]
        assert Path(other["absolute_path"]).parent == second

        assert (await cli.post("/v1/notes", json={"text": "  "}, headers=AUTH)).status == 400
        assert (await cli.post("/v1/notes", json={"text": "x", "ext": "exe"}, headers=AUTH)).status == 400
        assert (await cli.post("/v1/notes", json={"text": "x", "root": "Nowhere"}, headers=AUTH)).status == 404
        for bad in ("../escape", ".hidden", "a/../../escape"):
            assert (await cli.post("/v1/notes", json={"text": "x", "folder": bad}, headers=AUTH)).status == 403, bad
        assert (await cli.post("/v1/notes", data="nope", headers=AUTH)).status == 400


@pytest.mark.asyncio
async def test_read_is_confined_to_the_library(library, tmp_path):
    first, _ = library
    async with _client() as cli:
        ok = (await (await cli.get("/v1/notes/read?path=plan.md", headers=AUTH)).json())["note"]
        assert ok["text"].startswith("# Plan") and ok["path"] == "plan.md"
        by_abs = await cli.get(f"/v1/notes/read?path={first / 'plan.md'}", headers=AUTH)
        assert by_abs.status == 200

        assert (await cli.get("/v1/notes/read?path=../../secret.md", headers=AUTH)).status == 403
        assert (await cli.get(f"/v1/notes/read?path={tmp_path / 'secret.md'}", headers=AUTH)).status == 403
        assert (await cli.get("/v1/notes/read?path=missing.md", headers=AUTH)).status == 404
        assert (await cli.get("/v1/notes/read?path=plan.pdf", headers=AUTH)).status == 400
        assert (await cli.get("/v1/notes/read", headers=AUTH)).status == 400

        (first / ".hidden.md").write_text("x")
        assert (await cli.get("/v1/notes/read?path=.hidden.md", headers=AUTH)).status == 403


@pytest.mark.asyncio
async def test_a_symlink_out_of_the_library_is_refused(library, tmp_path):
    first, _ = library
    try:
        os.symlink(tmp_path / "secret.md", first / "link.md")
    except OSError:
        pytest.skip("symlinks unavailable")
    async with _client() as cli:
        assert (await cli.get("/v1/notes/read?path=link.md", headers=AUTH)).status == 403
        assert (await cli.post("/v1/notes/append", json={"path": "link.md", "text": "x"}, headers=AUTH)).status == 403
    assert (tmp_path / "secret.md").read_text() == "outside the library"


@pytest.mark.asyncio
async def test_a_signed_note_is_read_and_continued_as_text(library):
    from plugins.note_authorship import markup

    plan = library[0] / "plan.md"
    text = "mine\nhis\n"
    plan.write_text(markup.join(text, [None] * 5 + ["&m"] * 4), encoding="utf-8")
    async with _client() as cli:
        assert (await cli.post("/v1/notes/append", json={"path": "plan.md", "text": "more"}, headers=AUTH)).status == 200
        read = await (await cli.get("/v1/notes/read", params={"path": "plan.md"}, headers=AUTH)).json()
    assert read["note"]["text"] == "mine\nhis\n\nmore\n"
    note = markup.split(plan.read_text(encoding="utf-8"))
    assert note.authors == [None] * 5 + ["&m"] * 4 + [None] * 6


@pytest.mark.asyncio
async def test_append_adds_text_without_touching_the_rest(library):
    first, _ = library
    async with _client() as cli:
        done = await cli.post("/v1/notes/append", json={"path": "plan.md", "text": "- one more thing"}, headers=AUTH)
        assert done.status == 200
        assert (first / "plan.md").read_text(encoding="utf-8") == "# Plan\nCook beet soup recipe.\n\n- one more thing\n"
        assert (await cli.post("/v1/notes/append", json={"path": "plan.md", "text": " "}, headers=AUTH)).status == 400
        assert (await cli.post("/v1/notes/append", json={"path": "nope.md", "text": "x"}, headers=AUTH)).status == 404


@pytest.mark.asyncio
async def test_list_newest_first_and_search_by_name_without_the_model(library, monkeypatch):
    first, _ = library
    from plugins.semantic_search import model

    monkeypatch.setattr(model, "configured_model_dir", lambda: first / "no-model-here")
    os.utime(first / "plan.md", ns=(1, 1))
    (first / "new.md").write_text("fresh", encoding="utf-8")
    async with _client() as cli:
        recent = await (await cli.get("/v1/notes", headers=AUTH)).json()
        assert recent["mode"] == "recent" and [n["path"] for n in recent["notes"]] == ["new.md", "plan.md"]

        by_name = await (await cli.get("/v1/notes?q=plan", headers=AUTH)).json()
        assert by_name["mode"] == "name" and [n["path"] for n in by_name["notes"]] == ["plan.md"]
        assert (await cli.get("/v1/notes?limit=x", headers=AUTH)).status == 400


@pytest.mark.asyncio
async def test_search_by_meaning_when_the_model_is_installed(library, tmp_path, monkeypatch):
    from plugins.semantic_search import model
    from tests.plugins.semantic_search.conftest import build_tiny_model

    model_dir = tmp_path / "model"
    build_tiny_model(model_dir)
    monkeypatch.setattr(model, "configured_model_dir", lambda: model_dir)
    model.unload_model()
    try:
        async with _client() as cli:
            found = await (await cli.get("/v1/notes?q=soup%20recipe", headers=AUTH)).json()
        assert found["mode"] == "semantic" and found["notes"][0]["name"] == "plan.md"
        assert found["notes"][0]["relevance"] > 0.35 and found["notes"][0]["text"]
    finally:
        model.unload_model()
