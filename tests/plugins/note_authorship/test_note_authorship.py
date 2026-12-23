"""Who wrote what in the notes: the format, what an edit does to it, and the file tools around it."""

import json
import subprocess
from pathlib import Path

import pytest

from plugins.note_authorship import markup, signing
from plugins.note_authorship.markup import characters, join, rewrite, split

CASES = json.loads((Path(__file__).parent / "cases.json").read_text(encoding="utf-8"))


def mark(text, parts):
    authors = [None] * len(characters(text))
    for who, part in parts:
        start = len(characters(text[: text.index(part)]))
        authors[start:start + len(characters(part))] = [who] * len(characters(part))
    return authors


def runs(text, authors):
    out = []
    for char, who in zip(characters(text), authors):
        if who and out and out[-1][0] == who and out[-1][2]:
            out[-1][1] += char
        elif who:
            out.append([who, char, True])
        elif out:
            out[-1][2] = False
    return [[who, part] for who, part, _ in out]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["about"])
def test_an_edit_gives_its_author_only_what_is_new(case):
    authors = rewrite(case["old"], mark(case["old"], case["authors"]), case["new"], case["who"])
    file = join(case["new"], authors)
    note = split(file)
    assert (note.text, note.authors) == (case["new"], authors)
    if case["expect"] == "none":
        assert not any(part.strip() for _who, part in runs(case["new"], authors)) or file == case["new"]
    else:
        assert runs(case["new"], authors) == case["expect"]


def test_the_block_iA_describes():
    text = "This text was written by a human. This was written by an AI.\n"
    file = join(text, mark(text, [("@Human", "This text was written by a human."), ("&AI", "This was written by an AI.")]))
    block = file[len(text):].split("\n")
    assert block[:2] == ["", "---"] and block[-2:] == ["...", ""]
    assert block[2].startswith("Annotations: 0,61 SHA-256 ") and block[3:5] == ["@Human: 0,33  ", "&AI: 34,26  "]


def test_a_text_that_only_looks_like_it_is_left_alone():
    for text in ("---\ntitle: x\n---\ntext\n", "a\n\n---\nAnnotations: none\n...\n", ""):
        assert split(text).text == text and split(text).block == ""


def test_long_notes_do_not_take_long():
    import time

    text = "".join(f"Строка номер {n} про разное.\n" for n in range(20000))
    started = time.time()
    file = join(text + "конец\n", rewrite(text, [None] * len(text), text + "конец\n", "&m"))
    assert split(file).authors[-2] == "&m" and time.time() - started < 10


# -- the file tools -------------------------------------------------------------------


@pytest.fixture
def notes(tmp_path, monkeypatch):
    home = tmp_path / "user"
    root = home / ".hermes"
    folder = home / "Notes"
    (folder / "Diary").mkdir(parents=True)
    root.mkdir()
    monkeypatch.setattr(Path, "home", lambda: home)
    monkeypatch.setenv("HERMES_HOME", str(root))
    monkeypatch.setenv("TERMINAL_ENV", "local")
    (root / "config.yaml").write_text(
        json.dumps({"model": {"default": "deepseek-flash"}, "semantic_search": {"folders": [str(folder)]}, "diary": {"enabled": True, "folder": str(folder / "Diary")}}), encoding="utf-8"
    )
    (folder / "План.md").write_text("# План\n\nШторы: лён.\n", encoding="utf-8")
    return folder


def tool(name, **args):
    """Through the same door as the model's calls."""
    import model_tools
    from hermes_cli.plugins import discover_plugins

    discover_plugins()
    return json.loads(model_tools.handle_function_call(name, args, task_id="t", session_id="s"))


def test_a_patch_is_signed_and_the_reader_is_told(notes):
    path = notes / "План.md"
    out = tool("patch", path=str(path), old_string="Шторы: лён.\n", new_string="Шторы: лён.\n\nКарниз: дуб.\n")
    assert "deepseek-flash" in out["signed"]
    assert runs(split(path.read_text("utf-8")).text, split(path.read_text("utf-8")).authors) == [["&deepseek-flash", "\nКарниз: дуб.\n"]]

    read = tool("read_file", path=str(path))
    assert "SHA-256" not in read["content"] and read["total_lines"] == 5
    assert read["authors"] == "deepseek-flash: lines 5 (whole or in part). Everything else: the user."
    again = tool("patch", path=str(path), old_string="дуб", new_string="сосна")
    assert "_warning" not in again and "error" not in again


def test_writing_the_whole_note_again_keeps_the_users_words(notes):
    path = notes / "План.md"
    tool("read_file", path=str(path))
    tool("write_file", path=str(path), content="# План\n\nШторы: лён, серый.\n")
    note = split(path.read_text("utf-8"))
    assert runs(note.text, note.authors) == [["&deepseek-flash", ", серый.\n"]]


def test_a_new_note_is_the_models_and_unsigned_ones_are_the_users(notes):
    tool("write_file", path=str(notes / "Новая.md"), content="Мысль.\n")
    assert signing.describe(signing.load(notes / "Новая.md")).startswith("deepseek-flash: lines 1 ")
    assert tool("read_file", path=str(notes / "План.md"))["authors"] == "Written by the user."


def test_changed_in_a_program_that_does_not_know_the_block(notes):
    path = notes / "План.md"
    tool("patch", path=str(path), old_string="лён.\n", new_string="лён.\nКарниз из дуба.\n")
    path.write_text(path.read_text("utf-8").replace("# План", "# Большой план"), encoding="utf-8")
    note = signing.load(path)
    assert [part for _who, part in runs(note.text, note.authors)] == ["Карниз из дуба.\n"]


def test_other_files_and_the_diary_are_not_signed(notes, tmp_path):
    for path in (notes / "Diary" / "x.md", tmp_path / "elsewhere.md", notes / "code.py"):
        tool("write_file", path=str(path), content="x = 1\n")
        assert path.read_text("utf-8") == "x = 1\n"


def test_search_says_whose_words_it_found(notes, installed_tiny_model, tiny_model):
    from plugins.semantic_search.index import Index

    (notes / "cook.md").write_text("# Mine\n\nborscht and beet\n\n# Notes\n\nrecipe\n", encoding="utf-8")
    tool("patch", path=str(notes / "cook.md"), old_string="recipe\n", new_string="recipe\n\n# Idea\n\ncook a pancake\n")
    found = {hit["section"]: hit for hit in Index.load(notes).sync(tiny_model).search(tiny_model, "soup", 10)}
    assert (found["Mine"]["written_by"], found["Idea"]["written_by"]) == (["the user"], ["deepseek-flash"])
    assert not any("SHA-256" in hit["text"] for hit in found.values())


def test_notes_by_tag(notes, installed_tiny_model, tiny_model):
    from plugins.semantic_search.index import Index
    from plugins.semantic_search.tool import handle_semantic_search

    (notes / "План.md").unlink()
    (notes / "a.md").write_text("beet soup recipe, soup, soup #open\n", encoding="utf-8")
    (notes / "b.md").write_text("beet soup recipe, soup, soup `#open` #12\n", encoding="utf-8")
    index = Index.load(notes).sync(tiny_model)
    found = lambda tags: sorted(hit["file"] for hit in index.search(tiny_model, "soup", 5, tags=tags))  # noqa: E731
    assert (found(["#open"]), found(["-#open"]), found(None)) == (["a.md"], ["b.md"], ["a.md", "b.md"])
    listed = json.loads(handle_semantic_search({"path": "library", "tags": ["#open"]}))
    assert [Path(n["path"]).name for n in listed["notes"]] == ["a.md"]


def test_node_reads_what_python_writes():
    """The desktop app has its own copy of the format."""
    module = Path(__file__).parents[3] / "apps/desktop/electron/note-authorship.cjs"
    case = CASES[4]
    file = join(case["new"], rewrite(case["old"], mark(case["old"], []), case["new"], "&m"))
    script = f"const a=require({json.dumps(str(module))});const n=a.split({json.dumps(file)});process.stdout.write(JSON.stringify([n.text,n.authors]))"
    done = subprocess.run(["node", "-e", script], capture_output=True, text=True, encoding="utf-8", timeout=20)
    assert json.loads(done.stdout) == [split(file).text, split(file).authors], done.stderr
