"""Reads ZIM files, in a process of its own: one request on stdin, one answer on stdout, both JSON.

libzim maps the files into memory. When a disk is pulled out or a file is damaged, that ends the process that reads, and
it must not be Hermes. Only libzim and the standard library are imported here.

    {"do": "info", "files": [...]}                     -> {"books": [{file, title, language, date, articles, search} | {file, error}]}
    {"do": "search", "files": [...], "queries": [...], "limit": 8} -> {"pages": [{file, path, title, html}], "found": [[[number of a page], ...], ...]}  by query, by file
    {"do": "read", "files": [file], "path": "..."}     -> {"title", "html", "path"}
    {"do": "picture", "files": [file], "path": "..."}  -> {"picture": base64}
"""

from __future__ import annotations

import base64
import json
import sys

MAX_HTML = 6_000_000
MAX_PICTURE = 20_000_000


def _text(archive, key: str) -> str:
    try:
        return archive.get_metadata(key).decode("utf-8", errors="replace").strip()
    except (KeyError, RuntimeError):
        return ""


def _article(entry):
    while entry.is_redirect:
        entry = entry.get_redirect_entry()
    item = entry.get_item()
    if not item.mimetype.startswith(("text/html", "application/xhtml")):
        raise KeyError("not an article")
    return entry, bytes(item.content[:MAX_HTML]).decode("utf-8", errors="replace")


def info(files, archive_of):
    books = []
    for file in files:
        try:
            archive = archive_of(file)
            books.append({
                "file": file, "title": _text(archive, "Title") or _text(archive, "Name"), "language": _text(archive, "Language"),
                "date": _text(archive, "Date"), "articles": archive.article_count, "search": archive.has_fulltext_index,
            })
        except Exception as exc:  # noqa: BLE001 — libzim raises many kinds; the others are still wanted
            books.append({"file": file, "error": str(exc)[:200] or type(exc).__name__})
    return {"books": books}


def search(files, queries, limit, archive_of):
    from libzim.search import Query, Searcher
    from libzim.suggestion import SuggestionSearcher

    archives = {}
    for file in files:
        try:
            archives[file] = archive_of(file)
        except Exception:  # noqa: BLE001 — said by info
            continue
    found, pages, numbers = [], [], {}
    for query in queries:
        by_file = []
        for file, archive in archives.items():
            paths = []
            if archive.has_fulltext_index:
                paths = [result.path for result in Searcher(archive).search(Query().set_query(query)).get_results(0, limit)]
            if archive.has_title_index:
                paths += [p for p in SuggestionSearcher(archive).suggest(query).get_results(0, 3 if paths else limit) if p not in paths]
            hits = []
            for path in paths[: limit + 3]:
                try:
                    if (file, path) not in numbers:
                        entry, html = _article(archive.get_entry_by_path(path))
                        numbers[file, path] = len(pages)
                        pages.append({"file": file, "path": entry.path, "title": entry.title, "html": html})
                    hits.append(numbers[file, path])
                except (KeyError, RuntimeError):
                    continue
            by_file.append(hits)
        found.append(by_file)
    return {"found": found, "pages": pages}


def read(file, path, archive_of):
    archive = archive_of(file)
    try:
        entry = archive.get_entry_by_path(path)
    except KeyError:
        entry = archive.get_entry_by_title(path)
    entry, html = _article(entry)
    return {"path": entry.path, "title": entry.title, "html": html}


def picture(file, path, archive_of):
    entry = archive_of(file).get_entry_by_path(path)
    while entry.is_redirect:
        entry = entry.get_redirect_entry()
    item = entry.get_item()
    if not item.mimetype.startswith("image/") or item.size > MAX_PICTURE:
        raise KeyError("not a picture")
    return {"picture": base64.b64encode(bytes(item.content)).decode("ascii")}


def main() -> None:
    from libzim.reader import Archive

    request = json.load(sys.stdin)
    opened = {}

    def archive_of(file):
        if file not in opened:
            opened[file] = Archive(file)
        return opened[file]

    try:
        if request["do"] == "info":
            answer = info(request["files"], archive_of)
        elif request["do"] == "search":
            answer = search(request["files"], request["queries"], request["limit"], archive_of)
        elif request["do"] == "picture":
            answer = picture(request["files"][0], request["path"], archive_of)
        else:
            answer = read(request["files"][0], request["path"], archive_of)
    except KeyError:
        answer = {"error": "There is no such picture in the file." if request["do"] == "picture" else "There is no such article."}
    except Exception as exc:  # noqa: BLE001
        answer = {"error": str(exc)[:300] or type(exc).__name__}
    sys.stdout.buffer.write(json.dumps(answer, ensure_ascii=False).encode("utf-8", errors="replace"))


if __name__ == "__main__":
    main()
