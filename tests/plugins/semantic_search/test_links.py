"""The notes graph: [[links]], backlinks and similar notes."""

import json
import math
import unicodedata

import numpy as np
import pytest

from plugins.note_authorship.tags import tags_of
from plugins.semantic_search import links
from plugins.semantic_search import tool as tool_mod
from plugins.semantic_search.index import Index


@pytest.fixture
def library(tmp_path, monkeypatch):
    root = tmp_path / "notes"
    (root / "work").mkdir(parents=True)

    def write(rel, text):
        (root / rel).write_text(text, encoding="utf-8")

    write("ideya-podkasta.md", "# Идея подкаста\nСм. [[план]] и [[work/budget|бюджет]].\n")
    write("план.md", "План.\nВозвращаемся к [[Идея подкаста]].\n")
    write("work/budget.md", "# Budget\n[план](../план.md) [site](https://a.com/x.md) [[Нет такой]]\n")
    monkeypatch.setattr(tool_mod, "configured_folders", lambda: [root])
    monkeypatch.setenv("TERMINAL_CWD", str(tmp_path))
    return root


def files(items):
    return {item["file"] for item in items}


def run(library, note):
    graph = links.Graph.load(library)
    return links.related(library, links.find_note(library, graph, note), graph)


def test_links_go_by_file_name_path_and_title(library):
    idea = run(library, "ideya-podkasta.md")
    assert files(idea["links_to"]) == {"план.md", "budget.md"}
    assert {item["link"] for item in idea["links_to"]} == {"план", "work/budget"}

    plan = run(library, "план")
    assert files(plan["links_to"]) == {"ideya-podkasta.md"}
    assert files(plan["linked_from"]) == {"ideya-podkasta.md", "budget.md"}
    assert any("См. [[план]]" in item["text"] for item in plan["linked_from"])


def test_a_link_to_nothing_is_reported_and_a_web_address_is_not(library):
    assert run(library, "work/budget.md")["missing"] == ["Нет такой"]


def test_decomposed_mac_file_names_match_typed_ones(library):
    (library / unicodedata.normalize("NFD", "Мой май.md")).write_text("x", encoding="utf-8")
    (library / "a.md").write_text("[[мой май]]", encoding="utf-8")
    assert len(run(library, "a")["links_to"]) == 1
    assert run(library, str(library / "Мой май.md"))["linked_from"]


def test_code_sections_and_images_are_not_links():
    note = links.parse_note("# T\n`[[a]]` [[#part]]\n```\n[[b]]\n```\n[[C#|sharp]] [[d#part]]")
    assert [link.target for link in note.links] == ["C#", "d#part"]


def test_the_nearest_of_two_notes_with_one_name_wins(library):
    (library / "same.md").write_text("root", encoding="utf-8")
    (library / "work" / "same.md").write_text("work", encoding="utf-8")
    (library / "work" / "from.md").write_text("[[same]]", encoding="utf-8")
    graph = links.Graph.load(library)
    assert graph.resolve("same", "work/from.md") == "work/same.md"
    assert graph.resolve("same", "план.md") == "same.md"


def test_an_edited_note_is_read_again(library):
    assert run(library, "work/budget.md")["links_to"]
    (library / "work" / "budget.md").write_text("no links any more", encoding="utf-8")
    assert not run(library, "work/budget.md")["links_to"]


def test_the_agent_walks_the_graph_from_any_chat(library, installed_tiny_model):
    first = json.loads(tool_mod.handle_semantic_search({"note": "Идея подкаста"}))
    step = next(item["path"] for item in first["links_to"] if item["file"] == "budget.md")
    second = json.loads(tool_mod.handle_semantic_search({"note": step}))
    assert files(second["links_to"]) == {"план.md"} and files(second["linked_from"]) == {"ideya-podkasta.md"}


def test_unknown_notes_and_empty_calls_are_errors(library, installed_tiny_model):
    assert "not found" in json.loads(tool_mod.handle_semantic_search({"note": "nope"}))["error"]
    assert "error" in json.loads(tool_mod.handle_semantic_search({}))


def test_a_chat_in_a_subfolder_sees_the_whole_library(library, installed_tiny_model, monkeypatch):
    monkeypatch.setenv("TERMINAL_CWD", str(library / "work"))
    out = json.loads(tool_mod.handle_semantic_search({"note": "budget"}))
    assert files(out["links_to"]) == {"план.md"}


@pytest.mark.parametrize("extra", [0, 10])  # below and above FEW_NOTES
def test_similar_notes_share_a_subject_and_are_not_linked_yet(tmp_path, tiny_model, extra):
    texts = {"a": "borscht soup beet", "b": "soup recipe cook", "c": "engine oil tires", "d": "pancake recipe [[a]]"}
    texts |= {f"x{i}": "galaxy telescope orbit" if i % 2 else "car filter change" for i in range(extra)}
    for name, text in texts.items():
        (tmp_path / f"{name}.md").write_text(text, encoding="utf-8")
    graph = links.Graph.load(tmp_path)
    out = links.related(tmp_path, "a.md", graph, tiny_model)
    assert files(out["similar"]) == {"b.md"}  # d is linked already, c is about something else


def _index(tmp_path, notes):
    """An index made by hand: name -> (vector, text)."""
    index = Index(folder=tmp_path)
    for number, (name, (_, text)) in enumerate(notes.items()):
        index.files[name] = {"mtime_ns": 1, "size": len(text), "start": number, "count": 1, "tags": []}
        index.chunks.append({"file": name, "section": "", "section_index": 0, "text": text, "by": ["the user"]})
    rows = np.array([vector for vector, _ in notes.values()], dtype=np.float32)
    index.vectors = rows / np.linalg.norm(rows, axis=1, keepdims=True)
    return index


def test_notes_of_the_smaller_language_are_not_all_similar(tmp_path):
    # the first axis is the language: the small group is close to itself whatever it says
    notes = {f"en{i}": ((-1, math.sin(i), math.cos(i), 0.5), "") for i in range(40)}
    notes |= {f"ru{i}": ((1, math.sin(i), math.cos(i), -0.5), "") for i in range(24)}
    notes |= {"soup": ((1, 0, 0, 2), ""), "stew": ((1, 0.1, 0, 2), "")}
    assert [name for name, _ in links.similar_notes(_index(tmp_path, notes), "soup")] == ["stew"]


def test_the_note_with_the_same_rare_words_comes_first(tmp_path):
    notes = {f"n{i}": ((1, 0.6 * math.sin(i), 0.6 * math.cos(i)), "another day") for i in range(30)}
    notes |= {
        "a": ((1, 0.1, 0.1), "day zigbee mosquitto"),
        "bread": ((1, 0.1, 0.1), "day flour"),
        "b": ((1, 0.1, 0.1), "day zigbee mosquitto"),
    }
    assert links.similar_notes(_index(tmp_path, notes), "a")[0][0] == "b"


def test_a_link_does_not_give_the_tag_of_the_linked_note(library):
    (library / "Политика #personal.md").write_text("x", encoding="utf-8")
    text = "См. [[Политика #personal]] #work"
    (library / "a.md").write_text(text, encoding="utf-8")
    assert tags_of(text) == {"work"}
    assert files(run(library, "a")["links_to"]) == {"Политика #personal.md"}
