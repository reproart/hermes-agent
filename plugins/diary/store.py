"""The diary's files: one Markdown file per entry, in a folder of their own. The words of an entry are never changed: a
mind changed later is another entry that answers the first. Only the last lines, which are the program's, follow what
becomes of an entry:

    — deepseek-flash, 2026-12-24 21:30
    Check: 2026-12-31
    With text by others: web_search

    #hermes-diary #expected

``#expected`` waits for its day and becomes ``#came-true`` or ``#refuted``; ``#open`` is what has no explanation yet.

One diary for all profiles; its settings are in the root ``config.yaml`` under ``diary:``.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Set

from plugins.note_authorship.tags import passes, tags_of

TAG = "#hermes-diary"
EXPECTED, CAME_TRUE, REFUTED, OPEN = "expected", "came-true", "refuted", "open"
_CHECK = re.compile(r"^Check: (\d{4}-\d{2}-\d{2})$", re.M)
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


def write(
    where: Path, title: str, text: str, model: str, answers: str = "", *,
    tags: Iterable[str] = (), check: Optional[date] = None, sources: Iterable[str] = (),
) -> str:
    """Save an entry and return its name. ``check``: when an expectation can be judged; ``sources``: tools that brought
    text by other people into the chat it was written in."""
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
    about = [f"— {model}, {now:%Y-%m-%d %H:%M}"]
    if check:
        about.append(f"Check: {check.isoformat()}")
    if sources:
        about.append(f"With text by others: {', '.join(sources)}")
    body = f"# {title}\n\n{link}{text}\n\n" + "\n".join(about) + f"\n\n{' '.join([TAG, *(f'#{tag}' for tag in tags)])}\n"
    for number in range(1, 100):
        name = stem if number == 1 else f"{stem} {number}"
        try:
            with open(where / f"{name}.md", "x", encoding="utf-8") as file:
                file.write(body)
            return name
        except FileExistsError:
            continue
    raise DiaryError("Could not find a free name for the entry.")


def _state_line(text: str) -> int:
    """Where the program's last line begins; the text above it may hold tags of its own."""
    at = text.rfind(f"\n{TAG}")
    return at + 1 if at >= 0 else len(text)


def state(where: Path, name: str) -> Set[str]:
    """What has become of an entry: its tags without the diary's own."""
    text = read(where, name)
    return tags_of(text[_state_line(text):]) - {TAG[1:]}


def check_day(where: Path, name: str) -> Optional[date]:
    found = _CHECK.findall(read(where, name))
    return date.fromisoformat(found[-1]) if found else None


def change_state(where: Path, name: str, tags: Iterable[str], check: Optional[date] = None) -> None:
    text = read(where, name)
    at = _state_line(text)
    head = text[:at]
    if check and (found := list(_CHECK.finditer(head))):
        head = head[: found[-1].start()] + f"Check: {check.isoformat()}" + head[found[-1].end():]
    (where / f"{name}.md").write_text(head + " ".join([TAG, *(f"#{tag}" for tag in tags)]) + "\n", encoding="utf-8")


def with_state(where: Path, have: List[str], lack: List[str]) -> List[str]:
    return [name for name in names(where) if passes(state(where, name), have, lack)]


def search(where: Path, query: str, limit: int = 5, have: List[str] = [], lack: List[str] = []) -> List[Dict[str, Any]]:  # noqa: B006
    """By meaning when the local model is installed, else by words."""
    from plugins.semantic_search import hybrid, model

    if model.is_installed():
        from plugins.semantic_search.tool import search_folder

        found = search_folder(where, query, limit, [*(f"#{t}" for t in have), *(f"-#{t}" for t in lack)])["results"]
        return [{"entry": Path(hit["path"]).stem, "text": hit["text"]} for hit in found]
    entries = with_state(where, have, lack)
    texts = [read(where, name) for name in entries]
    ranked = hybrid.Bm25([f"{n} {t}" for n, t in zip(entries, texts)]).search(query)
    return [{"entry": entries[doc], "text": texts[doc][: hybrid.SECTION_BUDGET]} for doc, _score in ranked[:limit]]
