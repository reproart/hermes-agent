"""Search in documents: what is read, what is found, and what a bad file or a missing disk may not break."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from plugins.semantic_search import doc_worker, documents


def write_pdf(path, *pages):
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    for text in pages:
        page = writer.add_blank_page(width=300, height=300)
        content = DecodedStreamObject()
        content.set_data(f"BT /F1 12 Tf 20 200 Td ({text}) Tj ET".encode() if text else b"")
        page[NameObject("/Contents")] = writer._add_object(content)
        page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
    writer.write(path)


@pytest.fixture
def home(tmp_path, monkeypatch, installed_tiny_model):
    user = tmp_path / "user"
    root = user / ".hermes"
    root.mkdir(parents=True)
    monkeypatch.setattr(Path, "home", lambda: user)
    monkeypatch.setenv("HERMES_HOME", str(root))
    return user


@pytest.fixture
def docs(home):
    folder = home / "Documents"
    folder.mkdir()
    write_pdf(folder / "manual.pdf", "Table of contents", "Change the engine oil and the filter every year")
    (folder / "cooking.txt").write_text("Soup of beet, a recipe", encoding="utf-8")
    documents.set_folders([str(folder)])
    return folder


def index(model):
    doc_worker.run(model)


def found(query, model):
    return [(Path(hit["path"]).name, hit["page"]) for hit in documents.search(query, model=model)["results"]]


def states():
    with documents.connect() as db:
        return {Path(path).name: state for path, state in db.execute("SELECT path, state FROM files")}


def test_finds_the_page_by_meaning_and_by_words(docs, tiny_model):
    index(tiny_model)
    assert found("tires", tiny_model) == [("manual.pdf", 2)]  # the word itself is nowhere
    # Words the tiny model does not know are random letters to it, so only the first place says something here.
    assert found("borscht", tiny_model)[0] == ("cooking.txt", None)
    assert found("contents", tiny_model)[0] == ("manual.pdf", 1)
    assert found("galaxy", tiny_model) == []
    [hit] = documents.search("engine oil", model=tiny_model)["results"]
    assert "engine oil" in hit["snippet"] and "engine oil" in hit["text"]


def test_the_name_speaks_for_the_first_page_only_and_one_file_does_not_fill_the_list(docs, tiny_model):
    write_pdf(docs / "galaxy.pdf", *["Page about nothing"] * 3)
    (docs / "long.txt").write_text("\n\n".join(f"# Part {n}\n\nengine oil" for n in range(9)), encoding="utf-8")
    index(tiny_model)
    assert found("telescope", tiny_model) == [("galaxy.pdf", 1)]
    names = [name for name, _page in found("engine oil", tiny_model)]
    assert names.count("long.txt") == documents.PER_FILE and "manual.pdf" in names


def test_only_what_changed_is_read_again(docs, tiny_model, monkeypatch):
    index(tiny_model)
    read = []
    monkeypatch.setattr(doc_worker, "read", lambda path, real=doc_worker.read: read.append(path.name) or real(path))
    index(tiny_model)
    assert read == []

    (docs / "cooking.txt").write_text("A telescope and a star, far away", encoding="utf-8")
    (docs / "manual.pdf").unlink()
    index(tiny_model)
    assert read == ["cooking.txt"]
    assert found("engine oil", tiny_model) == [] and found("borscht", tiny_model) == []
    assert found("galaxy", tiny_model) == [("cooking.txt", None)]
    with documents.connect() as db:
        assert db.execute("SELECT (SELECT COUNT(*) FROM chunks), (SELECT COUNT(*) FROM words)").fetchone() == (1, 1)


def test_a_disk_that_is_away_keeps_its_documents(docs, home, tiny_model):
    index(tiny_model)
    docs.rename(home / "away")
    index(tiny_model)
    assert found("engine oil", tiny_model) == [("manual.pdf", 2)]
    assert documents.status()["folders"] == [{"missing": True, "path": str(docs)}]
    documents.set_folders([])
    index(tiny_model)
    assert states() == {}


def test_bad_files_are_named_and_the_rest_goes_on(docs, tiny_model):
    (docs / "broken.pdf").write_bytes(b"no pdf at all")
    write_pdf(docs / "scan.pdf", "", "")
    (docs / "huge.txt").write_bytes(b"x" * (doc_worker.MAX_TEXT_BYTES + 1))
    index(tiny_model)
    assert states() == {"broken.pdf": "failed", "manual.pdf": "ok", "cooking.txt": "ok", "huge.txt": "big", "scan.pdf": "empty"}
    status = documents.status()
    assert (status["ready"], status["empty"], status["waiting"], status["running"]) == (2, 1, 0, False)
    assert [Path(p["path"]).name for p in status["problems"]] == ["broken.pdf", "huge.txt"]


def test_a_file_that_ended_the_process_is_left_out(docs, tiny_model):
    index(tiny_model)
    with documents.connect() as db:
        db.execute("UPDATE files SET state = 'reading' WHERE path LIKE '%manual%'")
        db.commit()
    index(tiny_model)
    assert states()["manual.pdf"] == "failed"


def test_files_in_the_cloud_are_not_downloaded(docs, tiny_model, monkeypatch):
    away = {"cooking.txt"}
    monkeypatch.setattr(doc_worker, "_in_cloud", lambda stat: stat.st_size == (docs / "cooking.txt").stat().st_size and bool(away))
    index(tiny_model)
    assert states()["cooking.txt"] == "cloud" and documents.status()["cloud"] == 1
    away.clear()
    index(tiny_model)
    assert states()["cooking.txt"] == "ok"


def test_pdfs_among_the_notes_count_but_not_the_notes(home, tiny_model):
    notes = home / "Notes"
    notes.mkdir()
    write_pdf(notes / "bill.pdf", "engine oil")
    (notes / "note.md").write_text("engine oil", encoding="utf-8")
    (home / ".hermes" / "config.yaml").write_text(json.dumps({"semantic_search": {"folders": [str(notes)]}}), encoding="utf-8")
    documents.set_folders([str(home / "Notes")])
    index(tiny_model)
    assert states() == {"bill.pdf": "ok"}


@pytest.mark.parametrize("folder", ["", ".hermes", "nowhere", ".hermes/cache"])
def test_folders_that_make_no_sense_are_refused(home, folder):
    (home / ".hermes" / "cache").mkdir()
    with pytest.raises(documents.FolderError):
        documents.set_folders([str(home / folder)])
    assert documents.folders() == []


def test_the_worker_as_a_process(docs, installed_tiny_model, tiny_model):
    assert documents.refresh(force=True)
    deadline = time.time() + 40
    while documents.status()["ready"] < 2 or documents.status()["running"]:
        assert time.time() < deadline, documents.status()
        time.sleep(0.1)
    assert found("tires", tiny_model) == [("manual.pdf", 2)]
    assert not documents.refresh()  # looked a moment ago


def test_a_file_that_takes_forever_does_not_stop_the_others(docs, installed_tiny_model):
    code = (
        "import sys, time\nfrom plugins.semantic_search import doc_worker as w\nreal = w.read\n"
        "w.FILE_SECONDS = 1\nw.read = lambda p: time.sleep(60) if p.name == 'cooking.txt' else real(p)\n"
        "raise SystemExit(w.main(sys.argv[1:]))"
    )
    # The process it turns into is a plain worker, so it is told by the state alone that the file is to be left out.
    subprocess.run(
        [sys.executable, "-c", code, str(installed_tiny_model)], timeout=40, check=True,
        cwd=Path(documents.__file__).parents[2], env={**os.environ, "HERMES_HOME": str(docs.parent / ".hermes")},
    )
    assert states() == {"manual.pdf": "ok", "cooking.txt": "failed"}


def test_the_agent_gets_page_and_text_and_hears_what_is_missing(docs, tiny_model, monkeypatch):
    from plugins.semantic_search.tool import handle_semantic_search

    monkeypatch.setattr(documents, "refresh", lambda **_: False)
    index(tiny_model)
    (docs / "new.txt").write_text("x", encoding="utf-8")
    with documents.connect() as db:
        doc_worker._update_list(db)
    out = json.loads(handle_semantic_search({"path": "documents", "query": "engine oil"}))
    assert out["results"][0]["page"] == 2 and "filter" in out["results"][0]["text"]
    assert "1 documents are not read yet" in out["warning"]


def test_without_a_folder_the_agent_is_told_what_to_do(home):
    from plugins.semantic_search.tool import handle_semantic_search

    assert "Search page" in json.loads(handle_semantic_search({"path": "documents", "query": "x"}))["error"]


def test_the_snippet_shows_where_the_words_are():
    text = "Preamble. " * 60 + "The tenant pays the rent by the fifth day. " + "Other terms. " * 60
    assert "tenant pays the rent" in documents._snippet(text, "when does the tenant pay the rent")


def test_api(docs, tiny_model, monkeypatch):
    from starlette.testclient import TestClient

    from hermes_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, app

    monkeypatch.setattr(documents, "refresh", lambda **_: False)
    index(tiny_model)
    client = TestClient(app)
    client.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    base = "/api/plugins/documents"
    [hit] = client.get(f"{base}/search", params={"q": "tires"}).json()["results"]
    assert (hit["file"], hit["page"], "text" in hit) == ("manual.pdf", 2, False)
    refused = client.put(f"{base}/folders", json={"folders": [str(docs.parent)]})
    assert (refused.status_code, refused.json()["detail"]["code"]) == (400, "broad")
    assert client.put(f"{base}/folders", json={"folders": []}).json()["folders"] == []
