"""The diary's files: one Markdown file per entry, in a folder of their own. Entries are never changed: a mind changed
later is another entry that answers the first.

One diary for all profiles; its settings are in the root ``config.yaml`` under ``diary:``.
"""

from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

TAG = "#hermes-diary"
_NAME = re.compile(r"^\d{4}-\d{2}-\d{2} .+\.md$")


class DiaryError(ValueError):
    """The message is shown to the model."""


def _root() -> Path:
    from hermes_constants import get_default_hermes_root

    return get_default_hermes_root()


def settings() -> Dict[str, Any]:
    import yaml

    try:
        section = (yaml.safe_load((_root() / "config.yaml").read_text(encoding="utf-8")) or {}).get("diary")
    except (OSError, AttributeError, ValueError, yaml.YAMLError):
        section = None
    section = section if isinstance(section, dict) else {}
    return {"enabled": section.get("enabled") is True, "folder": str(section.get("folder") or "").strip()}


def folder() -> Optional[Path]:
    """Where the diary is, also while it is turned off."""
    chosen = settings()["folder"]
    return Path(chosen).expanduser() if chosen else None


def default_folder(name: str) -> Path:
    """Among the user's notes when there are any, so that it is backed up and synced with them."""
    from hermes_cli.auto_backup import note_folders

    return next((f for f in note_folders() if f.is_dir()), _root()) / name


def open_folder() -> Path:
    found = folder()
    if found is None or not found.is_dir():
        raise DiaryError("The diary's folder cannot be reached right now.")
    return found


def names(where: Path) -> List[str]:
    """Entries, newest first."""
    return sorted((p.stem for p in where.glob("*.md") if _NAME.match(p.name)), reverse=True)


def read(where: Path, name: str) -> str:
    # Only what is in the list: the name comes from the model.
    wanted = name.strip().removesuffix(".md")
    if wanted not in names(where):
        raise DiaryError(f"There is no entry {name!r}. action=recent lists them, action=search finds them.")
    return (where / f"{wanted}.md").read_text(encoding="utf-8")


def write(where: Path, title: str, text: str, model: str, answers: str = "") -> str:
    """Save an entry and return its name."""
    title, text = " ".join(title.split()), text.strip()
    if not title or not text:
        raise DiaryError("write needs title and text.")
    if answers:
        read(where, answers)
    now = datetime.now()
    clean = re.sub(r'[\\/:*?"<>|#\[\]\x00-\x1f]+', " ", title)
    # By time as well: the names are also the order.
    stem = f"{now:%Y-%m-%d %H%M} {' '.join(clean.split())[:70].strip(' .') or 'entry'}"
    link = f"[[{answers.strip().removesuffix('.md')}]]\n\n" if answers else ""
    body = f"# {title}\n\n{link}{text}\n\n— {model}, {now:%Y-%m-%d %H:%M}\n\n{TAG}\n"
    for number in range(1, 100):
        name = stem if number == 1 else f"{stem} {number}"
        try:
            with open(where / f"{name}.md", "x", encoding="utf-8") as file:
                file.write(body)
            return name
        except FileExistsError:
            continue
    raise DiaryError("Could not find a free name for the entry.")


def search(where: Path, query: str, limit: int = 5) -> List[Dict[str, Any]]:
    """By meaning when the local model is installed, else by words."""
    from plugins.semantic_search import hybrid, model

    if model.is_installed():
        from plugins.semantic_search.tool import search_folder

        found = search_folder(where, query, limit)["results"]
        return [{"entry": Path(hit["path"]).stem, "text": hit["text"]} for hit in found]
    entries = names(where)
    texts = [read(where, name) for name in entries]
    ranked = hybrid.Bm25([f"{n} {t}" for n, t in zip(entries, texts)]).search(query)
    return [{"entry": entries[doc], "text": texts[doc][: hybrid.SECTION_BUDGET]} for doc, _score in ranked[:limit]]
