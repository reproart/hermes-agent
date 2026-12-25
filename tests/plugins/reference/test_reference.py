"""Reference works (plugins/reference) on real ZIM files, made here with the library that reads them."""

from __future__ import annotations

import json

import pytest

pytest.importorskip("libzim")

from plugins.reference import article, books, tool

MODBUS = """<html><head><title>Modbus</title><style>p{color:red}</style></head><body><nav>Меню</nav><h1>Modbus</h1>
<p>Открытый протокол<sup class="reference">[1]</sup> для промышленных   сетей.</p>
<h2>Чтение <span class="mw-editsection">править</span></h2><p>За один запрос можно прочитать не более 125 регистров хранения.</p>
<table><tr><th>Код</th><td>3</td></tr></table><p>Размер <img class="mwe-math" alt="253"> байта.</p>
<h2>История</h2><p>""" + "Создан в 1979 году. " * 600 + "</p></body></html>"
RUSSIAN = {
    "Modbus": ("Modbus", MODBUS),
    "nalog": ("Налоги", "<p>Обязательный платёж, взимаемый с организаций.</p>"),
    "setup": ("Настройка", "<p>Сколько времени нужно, чтобы настроить сеть.</p>"),
}
ENGLISH = {"dict": ("Dictionary", "<h2>Methods</h2><p>setdefault returns the value of a key.</p>")}


def make(path, title, language, pages, full_text=True):
    from libzim.writer import Creator, Hint, Item, StringProvider

    class Page(Item):
        def __init__(self, where, name, html):
            super().__init__()
            self.where, self.name, self.html = where, name, html

        def get_path(self):
            return self.where

        def get_title(self):
            return self.name

        def get_mimetype(self):
            return "text/html"

        def get_contentprovider(self):
            return StringProvider(self.html)

        def get_hints(self):
            return {Hint.FRONT_ARTICLE: True}

    with Creator(str(path)).config_indexing(full_text, language) as creator:
        creator.set_mainpath(next(iter(pages)))
        for where, (name, html) in pages.items():
            creator.add_item(Page(where, name, html))
        creator.add_redirection("MODBUS_RTU", "Протокол RTU", next(iter(pages)), {})
        for key, value in {"Title": title, "Language": language, "Date": "2026-11-01"}.items():
            creator.add_metadata(key, value)
    return path


@pytest.fixture
def home(tmp_path, monkeypatch):
    root = tmp_path / "hermes"
    root.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(root))
    return tmp_path


@pytest.fixture
def two(home):
    russian = make(home / "wikipedia_ru_tech_2026-11.zim", "Википедия", "rus", RUSSIAN)
    english = make(home / "devdocs_en_python_2026-11.zim", "Python docs", "eng", ENGLISH)
    books.set_files([str(russian), str(english)])
    return russian, english


def call(**args):
    return json.loads(tool.handle_reference(args))


def test_there_is_no_tool_until_there_is_a_book(home, two):
    assert tool.check_reference()
    described = tool.with_titles()["description"]
    assert "wikipedia_ru_tech (Википедия, rus, 2026-11-01)" in described and "devdocs_en_python" in described
    books.set_files([])
    assert not tool.check_reference() and tool.with_titles() == {}


@pytest.mark.parametrize("query, title", [
    ("регистр", "Modbus"),
    ("налогов", "Налоги"),
    # All words together are in no article; the index alone would find nothing.
    ("предел регистров чтение контроллер", "Modbus"),
    ("setdefault", "Dictionary"),
    # Another article has more of the words; this one is about them.
    ("сколько времени платить налоги", "Налоги"),
])
def test_finds_by_words_in_any_form(two, query, title):
    assert call(query=query)["found"][0]["title"] == title


def test_a_find_says_where_the_words_are(two):
    hit = call(query="125 регистров")["found"][0]
    assert (hit["book"], hit["path"], hit["section"]) == ("wikipedia_ru_tech", "Modbus", "Чтение")
    assert "не более 125 регистров" in hit["text"] and "Меню" not in hit["text"]
    assert call(query="setdefault", book="wikipedia_ru_tech")["found"] == []
    assert "devdocs_en_python" in call(query="x", book="nothing")["error"]
    assert call(query="абракадабра")["note"].startswith("Nothing found")


def test_reads_the_part_that_is_wanted(two):
    whole = call(action="read", book="devdocs_en_python", path="dict")
    assert "note" not in whole and "sections" not in whole and whole["snapshot"] == "2026-11-01"

    part = call(action="read", book="wikipedia_ru_tech", path="Modbus", query="регистры")
    assert part["text"].startswith("## Чтение\n") and "История" not in part["text"] and "[1]" not in part["text"]
    assert "Код" in part["text"] and "Размер 253 байта." in part["text"]
    assert part["sections"][:3] == ["Modbus", "Чтение", "История"] and "section" in part["note"]
    assert call(action="read", book="wikipedia_ru_tech", path="Modbus", section="история")["text"].startswith("## История")
    long = call(action="read", book="wikipedia_ru_tech", path="Modbus")
    assert "Открытый протокол для промышленных сетей." in long["text"] and len(long["text"]) <= article.READ_CHARS + 1
    # By another name of the article, and by one that is not there.
    assert call(action="read", book="Википедия", path="MODBUS_RTU")["title"] == "Modbus"
    assert "no such article" in call(action="read", book="Википедия", path="nothing")["error"]


def test_without_a_full_text_index_titles_are_searched(home):
    books.set_files([str(make(home / "small.zim", "Малый", "rus", RUSSIAN, full_text=False))])
    assert call(query="Налоги")["found"][0]["title"] == "Налоги"


def test_a_bad_file_is_refused_and_a_missing_one_waits(home, two):
    russian, english = two
    bad = home / "bad.zim"
    bad.write_bytes(b"ZIM\x04" + b"\xff" * 5000)
    with pytest.raises(books.BookError) as refused:
        books.set_files([str(russian), str(bad)])
    assert refused.value.code == "damaged" and books.files() == [russian, english]
    with pytest.raises(books.BookError) as refused:
        books.set_files([str(home / "nowhere.zim")])
    assert refused.value.code == "file"

    away = home / "away"
    russian.rename(away)
    assert [b["missing"] for b in books.look()] == [True, False]
    assert call(query="setdefault")["found"] and tool.check_reference()
    away.rename(russian)
    assert call(query="регистр")["found"]


def test_when_the_reader_dies_hermes_lives(two, monkeypatch, tmp_path):
    """A disk pulled out ends the process that has the file open."""
    dying = tmp_path / "x" / "books.py"
    dying.parent.mkdir()
    (dying.parent / "worker.py").write_text("import os; os.abort()\n", encoding="utf-8")
    monkeypatch.setattr(books, "__file__", str(dying))
    assert "disk was disconnected" in call(query="регистр")["error"]


def test_through_the_plugin_loader_and_in_the_second_pass(two):
    from agent.second_pass import READ_ONLY_TOOLS
    from agent.tool_dispatch_helpers import make_tool_result_message
    from hermes_cli.plugins import discover_plugins
    from model_tools import get_tool_definitions, handle_function_call

    discover_plugins()
    offered = {t["function"]["name"]: t["function"] for t in get_tool_definitions(quiet_mode=True)}
    assert "Википедия" in offered["reference"]["description"]
    result = handle_function_call("reference", {"query": "регистр"}, session_id="s")
    assert "Modbus" in result and "reference" in READ_ONLY_TOOLS
    assert make_tool_result_message("reference", result, "1")["content"].startswith("<untrusted_tool_result")


def test_the_app_adds_and_removes_books(home, two):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from plugins.reference.dashboard.plugin_api import router

    app = FastAPI()
    app.include_router(router, prefix="/r")
    client = TestClient(app)
    listed = client.get("/r").json()["books"]
    assert [b["title"] for b in listed] == ["Википедия", "Python docs"] and listed[0]["articles"] == 3 and listed[0]["size"] > 0
    assert client.put("/r", json={"files": [str(two[1])]}).json()["books"][0]["title"] == "Python docs"
    refused = client.put("/r", json={"files": ["/nowhere.zim"]})
    assert refused.status_code == 400 and refused.json()["detail"]["code"] == "file"


def test_an_article_named_after_a_word_is_not_crowded_out(home):
    """Many articles have all the words, and the one the question is about has few of them."""
    crowd = {f"p{n}": (f"Заметка {n}", "<p>Кто придумал язык Питон, спорят давно.</p>") for n in range(30)}
    books.set_files([str(make(home / "crowd.zim", "Толпа", "rus", {**crowd, "python": ("Питон", "<p>Питон создан Гвидо ван Россумом.</p>")}))])
    assert "Питон" in [hit["title"] for hit in call(query="кто придумал язык Питон")["found"]]


def test_a_question_comes_with_its_answers(home):
    """Stack Exchange: the title has all the words, and what is wanted stands under "2 Answers"."""
    short = "<h1>Запятая перед как</h1><p>Нужна ли запятая?</p><h2>2 Answers</h2><p>Ставится при сравнении.</p>"
    long = short + "<p>Запятая нужна не всегда. Примеры следуют.</p>" * 400 + "<p>Последнее слово.</p>"
    books.set_files([str(make(home / "qa.zim", "Вопросы", "rus", {"s": ("Коротко", short), "l": ("Длинно", long)}))])
    whole = call(action="read", book="qa", path="s", query="запятая перед как")
    assert "Ставится при сравнении" in whole["text"] and "note" not in whole
    part = call(action="read", book="qa", path="l", query="запятая перед как")
    assert "Ставится при сравнении" in part["text"] and len(part["text"]) <= article.READ_CHARS + 1
    # The end of a long section can be reached.
    assert "Последнее слово" in call(action="read", book="qa", path="l", section=part["sections"][-1])["text"]
