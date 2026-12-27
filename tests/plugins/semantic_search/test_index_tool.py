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
    assert [t["name"] for t in ctx.tools] == ["semantic_search", "search_notes", "read_note"]
    assert all(t["check_fn"] for t in ctx.tools)
    # the shared-notes protocol's tools are a toolset of their own, off unless asked for in config.yaml
    assert {t["toolset"] for t in ctx.tools[1:]} == {"notes"}
    assert ctx.cli[0]["name"] == "semantic"


# -- the user's notes library (semantic_search.folders) -----------------------------------------

@pytest.fixture
def library(tmp_path, installed_tiny_model, monkeypatch):
    """Two library folders and a project folder that is NOT part of the library."""
    first, second, project = tmp_path / "ia" / "Work", tmp_path / "ia" / "Home", tmp_path / "project"
    for folder in (first, second, project):
        folder.mkdir(parents=True)
    (first / "car.md").write_text("# Car\n## Oil\nChange oil and filter in the engine.\n", encoding="utf-8")
    (second / "food.md").write_text("# Food\n## Borscht\nCook beet soup recipe.\n", encoding="utf-8")
    (project / "code.md").write_text("# Code\nGalaxy telescope orbit star.\n", encoding="utf-8")
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [first, second])
    return first, second, project


def test_target_folders_prefers_cwd_inside_the_library_else_the_whole_library(library, monkeypatch):
    first, second, project = library

    monkeypatch.setenv("TERMINAL_CWD", str(first))
    assert tool_mod.target_folders(None) == [first]  # a direction chat: its own notes folder

    monkeypatch.setenv("TERMINAL_CWD", str(project))
    assert tool_mod.target_folders(None) == [first, second]  # an ordinary chat: the library
    assert tool_mod.target_folders("library") == [first, second]
    assert tool_mod.target_folders(str(project)) == [project]  # an explicit path always wins


def test_without_a_library_the_working_directory_is_searched(installed_tiny_model, tmp_path, monkeypatch):
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [])
    monkeypatch.setenv("TERMINAL_CWD", str(tmp_path))
    assert tool_mod.target_folders(None) == [tmp_path]
    with pytest.raises(tool_mod.NoNotesFolder, match="library"):
        tool_mod.target_folders("library")  # nothing configured: ask for a path instead of guessing


def test_the_home_directory_is_never_searched_implicitly(installed_tiny_model, tmp_path, monkeypatch):
    """A chat started in the home directory used to index thousands of unrelated files and return
    plausible-looking noise. Without a library or a notes folder it now says what to do."""
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [])
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: tmp_path))
    monkeypatch.setenv("TERMINAL_CWD", str(tmp_path))

    out = json.loads(tool_mod.handle_semantic_search({"query": "politics"}))
    assert "error" in out and "path" in out["error"] and "Notes" in out["error"]

    # an explicit path is still honoured
    (tmp_path / "n").mkdir()
    (tmp_path / "n" / "a.md").write_text("# Food\nCook beet soup recipe.\n", encoding="utf-8")
    ok = json.loads(tool_mod.handle_semantic_search({"query": "soup recipe", "path": str(tmp_path / "n")}))
    assert ok["results"][0]["file"] == "a.md"


def test_a_truncated_index_is_reported_to_the_model(installed_tiny_model, tmp_path, monkeypatch):
    from plugins.semantic_search import index as index_mod

    monkeypatch.setattr(index_mod, "MAX_FILES", 2)
    for n in range(4):
        (tmp_path / f"f{n}.md").write_text("# Food\nCook beet soup recipe.\n", encoding="utf-8")

    out = json.loads(tool_mod.handle_semantic_search({"query": "soup recipe", "path": str(tmp_path)}))
    assert "incomplete" in out["warning"]


def test_library_search_merges_folders_and_reports_unavailable_ones(library, monkeypatch):
    first, second, project = library
    monkeypatch.setenv("TERMINAL_CWD", str(project))

    out = json.loads(tool_mod.handle_semantic_search({"query": "soup recipe"}))
    assert out["results"][0]["file"] == "food.md" and out["results"][0]["path"] == str(second / "food.md")
    assert out["index"]["folders"] == 2 and out["index"]["files"] == 2

    out = json.loads(tool_mod.handle_semantic_search({"query": "engine oil"}))
    assert out["results"][0]["file"] == "car.md"
    assert all(r["file"] != "code.md" for r in out["results"])  # the project folder is not in the library

    gone = second.parent / "Missing"
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [first, gone])
    out = json.loads(tool_mod.handle_semantic_search({"query": "engine oil"}))
    assert out["results"][0]["file"] == "car.md" and out["skipped"] == [str(gone)]


def test_the_tool_does_not_expose_the_ordering_score(installed_tiny_model, notes):
    out = json.loads(tool_mod.handle_semantic_search({"query": "soup recipe", "path": str(notes)}))
    assert out["results"] and all("score" not in r and "relevance" in r for r in out["results"])


def test_status_flags_indexes_outside_the_library_and_shows_sizes(installed_tiny_model, notes, tmp_path, monkeypatch, capsys):
    from types import SimpleNamespace

    from plugins.semantic_search import cli, sessions

    other = tmp_path / "elsewhere"
    other.mkdir()
    (other / "a.md").write_text("# A\nCook beet soup recipe.\n", encoding="utf-8")
    model = get_model()
    index_mod.Index.load(notes).sync(model)
    index_mod.Index.load(other).sync(model)
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [notes])

    assert cli.semantic_command(SimpleNamespace(semantic_command="status")) == 0
    lines = capsys.readouterr().out.splitlines()
    mine = next(line for line in lines if str(notes) in line and line.startswith("index:"))
    stray = next(line for line in lines if str(other) in line and line.startswith("index:"))
    assert "not in the library" not in mine and "MB" in mine
    assert "not in the library" in stray
    assert any(line.startswith("hint:") for line in lines)
