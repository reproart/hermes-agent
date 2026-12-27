"""The shared-notes protocol's tools (search_notes, read_note): the shape a notes adapter is trained on."""

import json
import os

import pytest

from plugins.semantic_search import notes_protocol as np_mod
from plugins.semantic_search import tool as tool_mod


@pytest.fixture
def library(tmp_path, monkeypatch, installed_tiny_model):
    root = tmp_path / "notes"
    (root / "Kitchen").mkdir(parents=True)
    (root / "Garage").mkdir()
    (root / ".learn").mkdir()
    (root / "Kitchen" / "Borscht.md").write_text(
        "# Borscht\n\n## Recipe\n\nCook beet soup with dill. #food #learn\n", encoding="utf-8"
    )
    (root / "Garage" / "Car.md").write_text(
        "# Car\n\n## Oil\n\nChange engine oil and filter every 10000 km, code AB-1234. #car\n", encoding="utf-8"
    )
    (root / "Garage" / "Old car.md").write_text("# Old car\n\nSold it. #car #done\n", encoding="utf-8")
    (root / ".learn" / "x.md").write_text("hidden", encoding="utf-8")
    os.utime(root / "Kitchen" / "Borscht.md", (1_800_000_000, 1_800_000_000))
    os.utime(root / "Garage" / "Car.md", (1_800_000_100, 1_800_000_100))
    os.utime(root / "Garage" / "Old car.md", (1_700_000_000, 1_700_000_000))
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [root])
    return root


def search(**args):
    return json.loads(np_mod.handle_search_notes(args))


def test_off_unless_asked_for_with_a_library_and_the_model(library, monkeypatch):
    monkeypatch.setattr(np_mod, "enabled", lambda: False)
    assert np_mod.check_notes_protocol() is False
    monkeypatch.setattr(np_mod, "enabled", lambda: True)
    assert np_mod.check_notes_protocol() is True
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [])
    assert np_mod.check_notes_protocol() is False


def test_the_tools_are_the_protocols():
    assert [np_mod.SEARCH_SCHEMA["name"], np_mod.READ_SCHEMA["name"]] == ["search_notes", "read_note"]
    assert set(np_mod.SEARCH_SCHEMA["parameters"]["properties"]) == {"query", "exact", "tags", "limit"}
    assert np_mod.READ_SCHEMA["parameters"]["required"] == ["id"]
    assert np_mod.SYSTEM.startswith("## Shared notes\n") and "search_notes" in np_mod.SYSTEM and "read_note" in np_mod.SYSTEM


def test_a_search_by_meaning_answers_in_the_protocols_shape(library):
    out = search(query="soup recipe")
    hit = out["results"][0]
    assert hit["id"] == "Kitchen/Borscht.md" and hit["title"] == "Borscht" and hit["folder"] == "Kitchen"
    assert hit["date"] == "2027-01-15" or len(hit["date"]) == 10
    assert hit["tags"] == ["food", "learn"] and hit["section"] == "Borscht › Recipe"
    assert "beet soup" in hit["text"] and hit["written_by"] == ["the user"]
    assert hit["matched_by"] in ("meaning", "words") and "relevance" in hit


def test_exact_text_case_ignored_with_the_place_and_count(library):
    hit = search(exact="ab-1234")["results"][0]
    assert hit["id"] == "Garage/Car.md" and hit["matched_by"] == "exact" and hit["matches"] == 1
    assert "AB-1234" in hit["text"] and hit["section"] == "Oil"


def test_tags_alone_list_the_newest_and_filter_out_minus_tags(library):
    assert [r["id"] for r in search(tags=["#car"])["results"]] == ["Garage/Car.md", "Garage/Old car.md"]
    assert [r["id"] for r in search(tags=["#car", "-#done"])["results"]] == ["Garage/Car.md"]


def test_query_and_exact_together_and_nothing_found(library):
    assert [r["id"] for r in search(query="oil engine", exact="10000")["results"]] == ["Garage/Car.md"]
    empty = search(query="galaxy telescope orbit")
    assert empty["results"] == [] and "other words" in empty["note"]
    assert "error" in search()


def test_read_note_by_id_or_title(library):
    note = json.loads(np_mod.handle_read_note({"id": "Garage/Car.md"}))
    assert note["title"] == "Car" and "AB-1234" in note["text"] and note["tags"] == ["car"]
    assert json.loads(np_mod.handle_read_note({"id": "borscht"}))["id"] == "Kitchen/Borscht.md"
    assert "search_notes" in json.loads(np_mod.handle_read_note({"id": "nope"}))["error"]
    assert "error" in json.loads(np_mod.handle_read_note({"id": "../../etc/passwd"}))


def test_several_folders_prefix_ids_with_the_folder_name(library, tmp_path, monkeypatch):
    work = tmp_path / "Work"
    work.mkdir()
    (work / "Plan.md").write_text("# Plan\n\nOrbit telescope launch. #space\n", encoding="utf-8")
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [library, work])
    assert search(tags=["#space"])["results"][0]["id"] == "Work/Plan.md"
    assert search(exact="AB-1234")["results"][0]["id"] == "notes/Garage/Car.md"
    assert json.loads(np_mod.handle_read_note({"id": "Work/Plan.md"}))["title"] == "Plan"
