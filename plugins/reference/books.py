"""Which reference works there are, and what is in them.

The files belong to the user, not to a direction: one list for all profiles, in the root ``config.yaml`` under
``reference.files``. What a file is (title, language, date) is read once and kept in ``<root>/cache/reference.json``.
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import os
import re
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Dict, List, Sequence, Tuple

from . import article

logger = logging.getLogger(__name__)

TIMEOUT = 60
LIMIT = 8
_lock = threading.Lock()


class BookError(RuntimeError):
    """Said to the model or the user as it is. ``code`` lets the app say it in the user's language."""

    def __init__(self, text: str, code: str = ""):
        super().__init__(text)
        self.code = code


def _root() -> Path:
    from hermes_constants import get_default_hermes_root

    return get_default_hermes_root()


def files() -> List[Path]:
    import yaml

    try:
        listed = yaml.safe_load((_root() / "config.yaml").read_text(encoding="utf-8"))["reference"]["files"]
    except (OSError, KeyError, TypeError, yaml.YAMLError):
        return []
    listed = [listed] if isinstance(listed, str) else listed or []
    return list(dict.fromkeys(Path(f.strip()).expanduser() for f in listed if isinstance(f, str) and f.strip()))


def _ask(**request: Any) -> Dict[str, Any]:
    from hermes_cli._subprocess_compat import windows_hide_flags
    from tools.lazy_deps import FeatureUnavailable, ensure

    try:
        ensure("library.zim", prompt=False)
    except FeatureUnavailable as exc:
        raise BookError(f"Reading ZIM files needs the libzim package: {exc}", "library") from exc
    try:
        done = subprocess.run(
            [sys.executable, "-I", str(Path(__file__).with_name("worker.py"))], input=json.dumps(request).encode(),
            capture_output=True, timeout=TIMEOUT, creationflags=windows_hide_flags(),
        )
    except subprocess.TimeoutExpired as exc:
        raise BookError("The reference work did not answer in time. Is its disk slow or asleep? Try once more.") from exc
    try:
        answer = json.loads(done.stdout)
    except ValueError:
        logger.warning("The ZIM reader ended with %s: %s", done.returncode, done.stderr[-500:].decode(errors="replace"))
        raise BookError("The reference work could not be read: the file is damaged or its disk was disconnected.") from None
    if answer.get("error"):
        raise BookError(answer["error"])
    return answer


# -- what they are ------------------------------------------------------------------------------------------------------


def _cache() -> Path:
    return _root() / "cache" / "reference.json"


def _known() -> Dict[str, Any]:
    try:
        known = json.loads(_cache().read_text(encoding="utf-8"))
        return known if isinstance(known, dict) else {}
    except (OSError, ValueError):
        return {}


def _stamp(file: Path) -> str:
    stat = file.stat()
    return f"{stat.st_mtime_ns}-{stat.st_size}"


def _id_of(file: Path) -> str:
    """How the model names a book: the file's name without the date that Kiwix puts at its end."""
    return re.sub(r"_\d{4}-\d{2}$", "", file.stem)


def known_books() -> List[Dict[str, Any]]:
    """The books as they were last read; nothing is opened."""
    known = _known()
    return [
        {**known[str(file)]["about"], "id": _id_of(file), "file": str(file)}
        for file in files() if file.is_file() and (known.get(str(file)) or {}).get("stamp") == _stamp(file) and not known[str(file)]["about"].get("error")
    ]


def look() -> List[Dict[str, Any]]:
    """All files with what they are, or why they cannot be read. Opens those not seen before."""
    from utils import atomic_json_write

    listed = files()
    with _lock:
        known = _known()
        new = [file for file in listed if file.is_file() and (known.get(str(file)) or {}).get("stamp") != _stamp(file)]
        if new:
            for about in _ask(do="info", files=[str(file) for file in new])["books"]:
                known[about.pop("file")] = {"about": about}
            for file in new:
                known[str(file)]["stamp"] = _stamp(file)
            _cache().parent.mkdir(parents=True, exist_ok=True)
            # A file on a disk that is away now is still known when it comes back.
            atomic_json_write(_cache(), {name: entry for name, entry in known.items() if Path(name) in listed})
    return [
        {"path": str(file), "id": _id_of(file), "missing": not file.is_file(), "size": file.stat().st_size if file.is_file() else 0,
         **(known.get(str(file)) or {}).get("about", {})}
        for file in listed
    ]


def set_files(paths: Sequence[str]) -> List[Dict[str, Any]]:
    """Save the list. A new file must be one that can be read: it is opened before anything is saved."""
    from utils import atomic_roundtrip_yaml_update

    before = files()
    chosen = list(dict.fromkeys(Path(p.strip()).expanduser() for p in paths if p.strip()))
    for file in chosen:
        if file in before:
            continue
        if not file.is_file():
            raise BookError(f"File not found: {file}", "file")
        try:
            (about,) = _ask(do="info", files=[str(file)])["books"]
        except BookError as exc:
            raise exc if exc.code else BookError(str(exc), "damaged") from exc
        if about.get("error"):
            raise BookError(f"{file.name} is not a ZIM file that can be read: {about['error']}", "damaged")
    atomic_roundtrip_yaml_update(_root() / "config.yaml", "reference.files", [str(file) for file in chosen])
    return look()


# -- searching and reading -----------------------------------------------------------------------------------------------


def _books(book: str) -> List[Dict[str, Any]]:
    look()
    there = known_books()
    if not there:
        raise BookError("No reference work can be read now. Its disk may not be connected.")
    if not book:
        return there
    wanted = book.strip().lower()
    found = [b for b in there if wanted in (b["id"].lower(), str(b.get("title") or "").lower())]
    if not found:
        raise BookError(f"There is no book \"{book}\". Books: {', '.join(b['id'] for b in there)}.")
    return found


def search(query: str, book: str = "") -> List[Dict[str, Any]]:
    """The best articles, each with the piece where the words are.

    A ZIM index wants all words in one article, so a question finds nothing where its one good word would. The whole
    query counts most; its words by themselves fill up what is left.
    """
    books = {b["file"]: b for b in _books(book)}
    words = article.words_of(query)
    queries = list(dict.fromkeys([query, " ".join(words), *(words if len(words) > 1 else [])]))[:7]
    answer = _ask(do="search", files=list(books), queries=[q for q in queries if q], limit=LIMIT)
    score: Dict[Tuple[str, str], float] = {}
    pages: Dict[Tuple[str, str], Dict[str, str]] = {}
    for number, by_file in enumerate(answer["found"]):
        whole = number == 0 or (number == 1 and len(queries) > 1 and queries[1] == " ".join(words))
        for hits in by_file:
            for rank, page_number in enumerate(hits):
                hit = answer["pages"][page_number]
                key = (hit["file"], hit["path"])
                pages[key] = hit
                score[key] = score.get(key, 0) + (4 if whole else 1) / (10 + rank)
    results = []
    ranked = sorted(score, key=lambda k: -score[k])
    # Of the rest, only those named after one of the words: they came from the search for that word alone.
    for key in ranked[: LIMIT * 2] + [k for k in ranked[LIMIT * 2:] if article.about(pages[k]["title"], words)]:
        page, about = pages[key], books[key[0]]
        text = article.parse(page["html"])
        piece, heading, matched = article.best_piece(text, page["title"], words)
        if not matched:
            continue
        named = article.about(page["title"], words)
        results.append(((matched + named, named, score[key]), {
            "book": about["id"], "path": page["path"], "title": page["title"], **({"section": heading} if heading else {}), "text": piece,
        }))
    # An article about one of the words, and with more of them, first; among equals as the index has them.
    results.sort(key=lambda r: r[0], reverse=True)
    return [hit for _fit, hit in results[:LIMIT]]


def read(book: str, path: str, section: str = "", query: str = "") -> Dict[str, Any]:
    about = _books(book)[0]
    page = _ask(do="read", files=[about["file"]], path=path.strip())
    return {
        "book": about.get("title") or about["id"], "snapshot": about.get("date") or "unknown", "title": page["title"], "path": page["path"],
        **article.show(article.parse(page["html"]), section, query),
    }


def picture(book: str, path: str, number: int) -> Dict[str, Any]:
    """A picture of an article as a file, on white: many drawings are black on nothing, which a dark window swallows."""
    from PIL import Image

    from hermes_constants import get_hermes_home

    about = _books(book)[0]
    page = _ask(do="read", files=[about["file"]], path=path.strip())
    try:
        source, caption = article.picture(page["html"], page["path"], number)
    except IndexError:
        raise BookError(f"The article has no [picture {number}].") from None
    data = base64.b64decode(_ask(do="picture", files=[about["file"]], path=source)["picture"])
    # Not among the images of the chats, which are deleted after a day: an answer that shows it stays.
    file = get_hermes_home() / "cache" / "reference" / f"{hashlib.sha256(data).hexdigest()[:20]}.png"
    if file.is_file():
        os.utime(file)
    else:
        try:
            with Image.open(io.BytesIO(data), formats=["WEBP", "PNG", "JPEG", "GIF"]) as image:
                if image.width * image.height > 40_000_000:
                    raise BookError("The picture is too large.")
                drawn = image.convert("RGBA")
        except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
            raise BookError(f"The picture cannot be read: {exc}") from exc
        white = Image.new("RGB", drawn.size, "white")
        white.paste(drawn, mask=drawn.getchannel("A"))
        file.parent.mkdir(parents=True, exist_ok=True)
        part = file.with_suffix(f".{os.getpid()}.part")
        white.save(part, "PNG")
        os.replace(part, file)
    return {
        "book": about.get("title") or about["id"], "title": page["title"], "picture": number, **({"beside": caption} if caption else {}),
        "file": str(file),
    }
