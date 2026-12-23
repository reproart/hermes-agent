"""Maps of long documents (plugins/document_maps), through the real file tools and the real plugin loader."""

from __future__ import annotations

import json
import os

import pytest
import yaml

from plugins.document_maps import maps


@pytest.fixture
def home(tmp_path, monkeypatch):
    root = tmp_path / "hermes"
    (root / "cache").mkdir(parents=True)
    (tmp_path / "Notes").mkdir()
    (tmp_path / "Papers").mkdir()
    monkeypatch.setenv("HERMES_HOME", str(root))
    config = {"model": {"default": "deepseek-flash"}, "semantic_search": {"folders": [str(tmp_path / "Notes")]}, "display": {"language": "ru"}}
    (root / "config.yaml").write_text(yaml.safe_dump(config), encoding="utf-8")
    monkeypatch.chdir(tmp_path)
    from hermes_cli.plugins import discover_plugins

    discover_plugins()
    return tmp_path


def book(path, version="1", lines=1200):
    path.write_text("".join(f"Глава {n // 100 + 1}. Строка {n} версии {version}, и ещё немного текста для длины.\n" for n in range(lines)), encoding="utf-8")
    return path


def call(name, session="s", **args):
    from model_tools import handle_function_call

    return json.loads(handle_function_call(name, args, task_id=session, session_id=session))


def read(path, session="s", parts=((1, 500), (501, 500), (1001, 500))):
    return [call("read_file", session, path=str(path), offset=offset, limit=limit) for offset, limit in parts]


def make_map(document, session="s"):
    *_, end = read(document, session)
    path = end["reading"].split('"')[1]
    assert not call("write_file", session, path=path, content="# Договор\n\nГлава 5: строки 401-500, сроки.\n").get("error")
    return path


def test_reading_leads_to_a_map_and_the_map_to_the_place(home):
    document = book(home / "Papers" / "Договор (копия).txt")
    first, second, last = read(document)
    assert "think aloud" in first["reading"] and "Before the next part" in second["reading"] and "map" not in first
    path = home / "Notes" / "Карта – Договор (копия).md"
    assert f'"{path}"' in last["reading"]

    call("write_file", path=str(path), content="# Договор\n\nГлава 5: строки 401-500, сроки.\n")
    text = path.read_text(encoding="utf-8")
    assert "#map " in text and "&deepseek-flash" in text  # tied by the program, signed as the model's
    assert os.listdir(home / "Notes") == [path.name]

    # Another chat gets the map with the first page and is not asked for anything.
    (again,) = read(document, "other", [(401, 100)])
    assert again["map"]["text"].startswith("# Договор") and "earlier reading" in again["map"]["about"] and "reading" not in again
    assert "Annotations" not in again["map"]["text"] and "deepseek-flash" in again["map"]["authors"]
    assert not any("reading" in part for part in read(document, "third"))


def test_a_map_is_found_after_both_files_moved(home):
    document = book(home / "Papers" / "a.txt")
    path = make_map(document)
    moved = home / "Papers" / "b.txt"
    document.rename(moved)
    (home / "Notes" / "sub").mkdir()
    os.rename(path, home / "Notes" / "sub" / "Переименовано.md")
    found = maps.find(moved)
    assert found.path.name == "Переименовано.md" and not found.stale


@pytest.mark.parametrize("mode", ["replace", "patch"])
def test_a_changed_document_makes_the_map_a_hint_until_it_is_renewed(home, mode):
    document = book(home / "Papers" / "a.txt")
    path = make_map(document)
    with open(path, encoding="utf-8") as file:
        raw = file.read()
    with open(path, "w", encoding="utf-8") as file:
        file.write(raw.replace("# Договор\n", "# Договор\n\nМоя пометка.\n"))  # the user, in some editor

    book(document, version="2")
    first, _second, last = read(document, "later")
    assert "earlier version" in first["map"]["about"] and "Bring the map up to date" in last["reading"] and path in last["reading"]
    if mode == "replace":
        done = call("patch", "later", mode="replace", path=path, old_string="сроки", new_string="новые сроки")
    else:
        done = call("patch", "later", mode="patch", patch=f"*** Begin Patch\n*** Update File: {path}\n@@\n-Глава 5: строки 401-500, сроки.\n+Глава 5: строки 401-500, новые сроки.\n*** End Patch")
    assert not done.get("error"), done
    found = maps.find(document)
    assert not found.stale and "Моя пометка" in found.text and "новые сроки" in found.text and found.text.count("#map") == 1
    # The user's words are still the user's.
    assert "Everything else: the user" in call("read_file", "x", path=path)["authors"]


def test_what_is_not_worth_a_map(home):
    short = book(home / "Papers" / "short.txt", lines=300)
    assert not {"map", "reading"} & set(call("read_file", path=str(short)))
    assert not {"map", "reading"} & set(call("read_file", path=str(short), limit=50))
    # A text in a source tree
    (home / "code" / ".git").mkdir(parents=True)
    assert "reading" not in read(book(home / "code" / "README.md"))[0]
    # One place in a long document: advice, but no map of what was not read
    assert "write_file" not in read(book(home / "Papers" / "long.txt"), parts=[(700, 100)])[0]["reading"]


def test_without_a_library_nothing_is_written(home):
    config = home / "hermes" / "config.yaml"
    config.write_text("model: {default: x}\n", encoding="utf-8")
    *_, last = read(book(home / "Papers" / "a.txt"))
    assert "write_file" not in last["reading"]


def test_what_was_read_is_remembered_when_compaction_renames_the_chat(home):
    from model_tools import handle_function_call

    document = book(home / "Papers" / "a.txt")
    for chat, offset in (("before", 1), ("before", 501), ("after", 1001)):
        result = handle_function_call("read_file", {"path": str(document), "offset": offset, "limit": 500}, task_id="t", session_id=chat)
    assert "write_file" in json.loads(result)["reading"]


def test_an_existing_note_is_not_overwritten(home):
    (home / "Notes" / "Карта – a.md").write_text("Моя карта города\n", encoding="utf-8")
    *_, last = read(book(home / "Papers" / "a.txt"))
    assert "Карта – a 2.md" in last["reading"]


def test_pages_of_a_pdf_are_extracted_once(home, monkeypatch):
    from tools import read_extract

    taken = []
    monkeypatch.setattr(read_extract, "read_pdf_pages", lambda path: taken.append(path) or (["слово " * 40 + "\n"] * 900, 900))
    document = home / "Papers" / "a.pdf"
    document.write_bytes(b"%PDF-1.4 one")
    parts = read(document)
    assert len(taken) == 1 and all(part["extracted_document"] for part in parts) and "about" in parts[0]["reading"]
    document.write_bytes(b"%PDF-1.4 another")
    read(document, parts=[(1, 10)])
    assert len(taken) == 2
