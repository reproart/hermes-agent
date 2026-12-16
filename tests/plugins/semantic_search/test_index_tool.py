import json
import os
from pathlib import Path

import pytest

from plugins.semantic_search import index as index_mod
from plugins.semantic_search import tool as tool_mod
from plugins.semantic_search.model import get_model


@pytest.fixture
def notes(tmp_path):
    root = tmp_path / "notes"
    (root / "sub").mkdir(parents=True)
    (root / "food.md").write_text("# Food\n## Borscht\nCook beet soup recipe.\n## Pancake\nPancake recipe.\n", encoding="utf-8")
    (root / "sub" / "car.md").write_text("# Car\n## Oil\nChange oil and filter in the engine.\n", encoding="utf-8")
    (root / "sub" / "space.txt").write_text("Galaxy telescope orbit star.", encoding="utf-8")
    return root


def test_scan_skips_hidden_symlinked_oversized_and_non_note_files(tmp_path, monkeypatch):
    root = tmp_path / "n"
    (root / ".hidden").mkdir(parents=True)
    (root / ".hidden" / "a.md").write_text("x")
    (root / "real").mkdir()
    (root / "real" / "ok.md").write_text("x")
    (root / "real" / "image.png").write_bytes(b"x")
    (root / ".dot.md").write_text("x")
    try:
        os.symlink(root / "real", root / "link")
    except OSError:
        pass
    monkeypatch.setattr(index_mod, "MAX_FILE_BYTES", 10)
    (root / "big.md").write_text("x" * 50)
    scanned = index_mod.scan(root)
    assert set(scanned.files) == {"real/ok.md"}
    assert scanned.skipped_large == 1


def test_scan_caps_depth_and_file_count(tmp_path, monkeypatch):
    deep = tmp_path / "n"
    path = deep
    for i in range(index_mod.MAX_DEPTH + 2):
        path = path / f"d{i}"
    path.mkdir(parents=True)
    (path / "too_deep.md").write_text("x")
    (deep / "top.md").write_text("x")
    assert set(index_mod.scan(deep).files) == {"top.md"}
    monkeypatch.setattr(index_mod, "MAX_FILES", 2)
    for i in range(5):
        (deep / f"f{i}.md").write_text("x")
    result = index_mod.scan(deep)
    assert result.truncated and len(result.files) == 2


def test_sync_is_incremental(installed_tiny_model, notes):
    model = get_model()
    first = index_mod.Index.load(notes).sync(model)
    assert first.updated_files == 3 and len(first.files) == 3 and first.chunks

    again = index_mod.Index.load(notes).sync(model)
    assert again.updated_files == 0
    assert len(again.chunks) == len(first.chunks)
    assert again.vectors.shape == first.vectors.shape

    changed = notes / "sub" / "space.txt"
    changed.write_text("Galaxy telescope orbit star. Another star.", encoding="utf-8")
    os.utime(changed, ns=(1, 1))  # make the mtime differ whatever the clock resolution
    third = index_mod.Index.load(notes).sync(model)
    assert third.updated_files == 1

    (notes / "food.md").unlink()
    fourth = index_mod.Index.load(notes).sync(model)
    assert set(fourth.files) == {"sub/car.md", "sub/space.txt"}
    assert all(c["file"] != "food.md" for c in fourth.chunks)
    assert fourth.vectors.shape[0] == len(fourth.chunks)
    for rel, info in fourth.files.items():  # slices still point at the right file
        assert {c["file"] for c in fourth.chunks[info["start"]:info["start"] + info["count"]]} == {rel}


def test_corrupt_or_foreign_index_is_rebuilt_not_trusted(installed_tiny_model, notes):
    model = get_model()
    index_mod.Index.load(notes).sync(model)
    (index_mod.index_dir(notes) / "chunks.json").write_text("[]", encoding="utf-8")  # no longer matches vectors
    rebuilt = index_mod.Index.load(notes)
    assert not rebuilt.chunks
    assert rebuilt.sync(model).updated_files == 3


def test_search_finds_by_meaning_expands_sections_and_rejects_unrelated(installed_tiny_model, notes):
    model = get_model()
    index = index_mod.Index.load(notes).sync(model)
    results = index.search(model, "soup recipe")
    assert results and results[0]["file"] == "food.md" and results[0]["section"] == "Food › Borscht"
    assert Path(results[0]["path"]) == notes / "food.md"
    assert index.search(model, "engine oil")[0]["file"] == "car.md"
    assert index.search(model, "☃ ☃") == []  # nothing the model knows -> zero vector, no words either
    assert index.search(model, "   ") == []


def test_tool_is_gated_on_the_model_being_installed(tmp_path, monkeypatch):
    from plugins.semantic_search import model as model_mod

    monkeypatch.setattr(model_mod, "configured_model_dir", lambda: tmp_path / "nothing-here")
    assert tool_mod.check_semantic_search() is False


def test_tool_end_to_end(installed_tiny_model, notes, monkeypatch):
    assert tool_mod.check_semantic_search() is True
    monkeypatch.setenv("TERMINAL_CWD", str(notes))
    out = json.loads(tool_mod.handle_semantic_search({"query": "engine oil filter"}))  # default folder = cwd
    assert out["results"][0]["file"] == "car.md" and out["index"]["files"] == 3
    out = json.loads(tool_mod.handle_semantic_search({"query": "star", "path": "sub", "limit": 1}))
    assert len(out["results"]) <= 1
    assert "error" in json.loads(tool_mod.handle_semantic_search({"query": ""}))
    assert "error" in json.loads(tool_mod.handle_semantic_search({"query": "x", "path": str(notes / "nope")}))
    assert "error" in json.loads(tool_mod.handle_semantic_search({"query": "x", "path": str(notes / "food.md")}))


def test_tool_reports_empty_folders_and_nothing_relevant(installed_tiny_model, tmp_path):
    empty = tmp_path / "empty"
    empty.mkdir()
    out = json.loads(tool_mod.handle_semantic_search({"query": "soup", "path": str(empty)}))
    assert out["results"] == [] and "No note files" in out["note"]


def test_default_folder_ignores_sentinels(monkeypatch, tmp_path):
    for sentinel in ("", ".", "auto", "cwd"):
        monkeypatch.setenv("TERMINAL_CWD", sentinel)
        assert tool_mod.default_folder() == Path.cwd()
    monkeypatch.setenv("TERMINAL_CWD", str(tmp_path))
    assert tool_mod.default_folder() == tmp_path


def test_clear_removes_one_or_all_indexes(installed_tiny_model, notes):
    index_mod.Index.load(notes).sync(get_model())
    assert index_mod.clear(notes) == 1
    assert index_mod.clear(notes) == 0
    index_mod.Index.load(notes).sync(get_model())
    assert index_mod.clear() == 1


def test_plugin_registers_a_gated_tool_and_cli():
    import plugins.semantic_search as plugin

    class Ctx:
        def __init__(self):
            self.tools, self.cli = [], []

        def register_tool(self, **kw):
            self.tools.append(kw)

        def register_cli_command(self, **kw):
            self.cli.append(kw)

    ctx = Ctx()
    plugin.register(ctx)
    assert [t["name"] for t in ctx.tools] == ["semantic_search"] and ctx.tools[0]["check_fn"]
    assert ctx.cli[0]["name"] == "semantic"
