"""Automations started by something that happens, not by the clock.

An event is one more kind of schedule, written as a string like the others:

    on file ~/Downloads/*.{pdf,docx}     a new file in a folder ("**/" also looks into its subfolders)
    on feed electric cars, batteries     a new item in the RSS feeds, about a topic or (without one) any
    on card due 1d at 09:00              the deadline of a card, on the day or some days ahead

The scheduler asks :func:`take` on every tick. What has been seen is kept per job in ``cron/events/<id>.json``, so
nothing is told twice and nothing is missed while Hermes is closed. Everything that happened since the last look makes
one run, not one run each: ten downloaded files are one job for the agent.
"""

from __future__ import annotations

import contextlib
import json
import logging
import os
import re
import time
import unicodedata
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

from hermes_time import now as _now

logger = logging.getLogger(__name__)

KIND = "event"
#: A broken program that writes files all day must not empty the user's account. Events wait, they are not dropped.
RUNS_PER_HOUR = 30
SHOWN, SHOWN_IN_NOTICE = 50, 10
_PENDING_MAX = 1000

#: What the agent gets unless the job asks for more. What starts it was written by others: a feed, a downloaded file.
TOOLSETS = {"file": ["file", "vision"], "feed": ["web", "feeds"], "card": ["direction_cards", "web"]}

NOTICES = {"file": "📄 {name}\n{path}", "feed": "📰 {title} — {source}\n{url}", "card": "⏰ {title}{of} — {due}"}

Event = Dict[str, Any]  # key, title, text (for the agent), fields (for notices and scripts)
State = Dict[str, Any]


class EventError(ValueError):
    """The event cannot be watched as written. ``code`` lets the app say it in the user's language."""

    def __init__(self, text: str, code: str = "other"):
        super().__init__(text)
        self.code = code


# -- the schedule string ----------------------------------------------------------

_HEAD = re.compile(r"^on\s+(file|feed|card)\b\s*(.*)$", re.I | re.S)
_CARD = re.compile(r"^due(?:\s+(\d{1,2})\s*d(?:ays?)?)?(?:\s+at\s+(\d{1,2}):(\d{2}))?$", re.I)
_GLOB = re.compile(r"[*?{]")


def parse(text: str) -> Optional[Dict[str, Any]]:
    """The schedule for an ``on ...`` string, None for any other. Raises EventError."""
    match = _HEAD.match(text.strip())
    if not match:
        return None
    what, rest = match.group(1).lower(), match.group(2).strip()
    schedule: Dict[str, Any] = {"kind": KIND, "on": what}
    if what == "file":
        schedule.update(_parse_folder(rest))
        display = _join(schedule)
    elif what == "feed":
        schedule["topic"] = display = " ".join(rest.split())
    else:
        due = _CARD.match(rest or "due")
        if not due or int(due.group(2) or 0) > 23 or int(due.group(3) or 0) > 59:
            raise EventError("Write the deadline as 'on card due', 'on card due 1d' or 'on card due 1d at 09:00'.")
        schedule.update(days=int(due.group(1) or 0), at=f"{int(due.group(2) or 9):02d}:{due.group(3) or '00'}")
        display = "due" + (f" {schedule['days']}d" if schedule["days"] else "") + f" at {schedule['at']}"
    schedule["display"] = f"on {what} {display}".strip()
    return schedule


def _parse_folder(text: str) -> Dict[str, Any]:
    text = text.strip("\"'").replace("\\ ", " ")
    folder, _, last = text.replace(os.sep, "/").rpartition("/")
    pattern = last if _GLOB.search(last) else "*"
    folder = folder if _GLOB.search(last) else text
    deep = folder.endswith("/**")
    path = Path(folder[:-3] if deep else folder or "/").expanduser()
    if not text or not path.is_absolute() or _GLOB.search(str(path)):
        raise EventError("Write the full path of the folder, e.g. 'on file ~/Downloads/*.pdf'.")
    if not path.is_dir():
        raise EventError(f"Folder not found: {path}", "folder")
    from hermes_constants import get_default_hermes_root

    root, path = get_default_hermes_root().resolve(), path.resolve()
    if path == root or root in path.parents or (deep and path in (*root.parents, *Path.home().parents, Path.home())):
        raise EventError(f"Too much changes in {path} all the time. Choose a folder of your own.", "busy_folder")
    return {"deep": deep, "folder": str(path), "pattern": pattern}


def _join(schedule: Dict[str, Any]) -> str:
    return f"{schedule['folder'].rstrip('/')}/{'**/' if schedule['deep'] else ''}{schedule['pattern']}"


def _patterns(pattern: str) -> List[str]:
    """``*.{a,b}`` as ``["*.a", "*.b"]``."""
    match = re.search(r"\{([^{}]*)\}", pattern)
    if not match:
        return [pattern]
    return [p for part in match.group(1).split(",") for p in _patterns(pattern[: match.start()] + part.strip() + pattern[match.end():])]


# -- files ------------------------------------------------------------------------

#: Names under which programs keep a file they have not finished.
_UNFINISHED = (".crdownload", ".download", ".part", ".partial", ".tmp", ".temp", ".opdownload", ".icloud")
_MAX_FILES = 20_000
#: A file counts once its size has stood still this long: until then it may still be copied or downloaded.
SETTLED = 20


def _files(schedule: Dict[str, Any]) -> Dict[str, os.stat_result]:
    from fnmatch import fnmatch

    folder, patterns = Path(schedule["folder"]), [p.lower() for p in _patterns(schedule["pattern"])]
    found: Dict[str, os.stat_result] = {}

    def failed(exc: OSError) -> None:
        if exc.filename and Path(exc.filename) == folder:
            raise EventError(f"Cannot open the folder {folder}: {exc.strerror}", "folder") from exc

    for dirpath, dirnames, names in os.walk(folder, onerror=failed):
        dirnames[:] = [d for d in dirnames if not d.startswith(".") and d != "node_modules"] if schedule["deep"] else []
        for name in names:
            low = name.lower()
            if name.startswith((".", "~$")) or low.endswith(_UNFINISHED) or not any(fnmatch(low, p) for p in patterns):
                continue
            path = Path(dirpath, name)
            with contextlib.suppress(OSError):
                found[path.relative_to(folder).as_posix()] = path.stat()
            if len(found) > _MAX_FILES:
                raise EventError(f"There are more than {_MAX_FILES} files in {folder}. Choose a smaller folder.", "busy_folder")
    return found


def _file_event(schedule: Dict[str, Any], rel: str, size: int) -> Event:
    path = str(Path(schedule["folder"], rel))
    fields = {"folder": schedule["folder"], "name": Path(rel).name, "path": path, "size": size}
    return {"key": rel, "title": fields["name"], "text": f"- {path} ({size:,} bytes)", "fields": fields}


def _files_start(schedule: Dict[str, Any]) -> State:
    return {"fresh": {}, "seen": {rel: stat.st_ino for rel, stat in _files(schedule).items()}}


def _files_poll(schedule: Dict[str, Any], state: State) -> List[Event]:
    there, seen, before = _files(schedule), state["seen"], state["fresh"]
    gone = {ino for rel, ino in seen.items() if rel not in there and ino}
    state["seen"] = {rel: ino for rel, ino in seen.items() if rel in there}
    fresh, events = {}, []
    for rel, stat in there.items():
        if rel in state["seen"]:
            continue
        mark = [stat.st_size, stat.st_mtime_ns]
        since = before[rel][2] if rel in before and before[rel][:2] == mark else time.time()
        if stat.st_ino in gone:  # only renamed or moved within the folder
            state["seen"][rel] = stat.st_ino
        elif rel in before and time.time() - since >= SETTLED:
            state["seen"][rel] = stat.st_ino
            events.append(_file_event(schedule, rel, stat.st_size))
        else:
            fresh[rel] = [*mark, since]
    state["fresh"] = fresh
    return events


def _files_sample(schedule: Dict[str, Any]) -> Optional[Event]:
    files = _files(schedule)
    newest = max(files, key=lambda rel: files[rel].st_mtime, default=None)
    return _file_event(schedule, newest, files[newest].st_size) if newest else None


# -- cards ------------------------------------------------------------------------


def _due_cards(schedule: Dict[str, Any]) -> List[Event]:
    """Open cards whose deadline has come: of this profile, and in the main one of every direction."""
    from hermes_cli import kanban_db
    from hermes_cli.profiles import get_active_profile_name

    now = _now()
    # Before the chosen hour today has not begun yet.
    until = now.date() + timedelta(days=schedule["days"] - (now.strftime("%H:%M") < schedule["at"]))
    own = get_active_profile_name().lower()
    own = kanban_db.DEFAULT_BOARD if own == "custom" else own  # a HERMES_HOME elsewhere has no directions
    boards = {str(b["slug"]): str(b.get("name") or b["slug"]) for b in kanban_db.list_boards(include_archived=False)}
    events = []
    for slug, direction in boards.items():
        if own not in (kanban_db.DEFAULT_BOARD, slug) or not kanban_db.kanban_db_path(board=slug).exists():
            continue
        with kanban_db.connect_closing(board=slug) as conn:
            for task in kanban_db.list_tasks(conn):
                if task.status in ("done", "archived") or not task.due_date or date.fromisoformat(task.due_date) > until:
                    continue
                of = "" if slug == kanban_db.DEFAULT_BOARD else f" ({direction})"
                fields = {"direction": direction, "due": task.due_date, "id": task.id, "of": of, "title": task.title}
                about = " ".join((task.body or "").split())[:500]
                text = f"- {task.title} (card {task.id}, direction {direction}, due {task.due_date})"
                events.append({
                    "key": f"{slug}/{task.id}@{task.due_date}", "title": task.title, "fields": fields,
                    "text": f"{text}\n  {about}" if about else text,
                })
    return sorted(events, key=lambda e: e["fields"]["due"])


def _cards_start(schedule: Dict[str, Any]) -> State:
    return {"seen": [e["key"] for e in _due_cards(schedule)]}


def _cards_poll(schedule: Dict[str, Any], state: State) -> List[Event]:
    due, seen = _due_cards(schedule), set(state["seen"])
    state["seen"] = [e["key"] for e in due]
    return [e for e in due if e["key"] not in seen]


def _cards_sample(schedule: Dict[str, Any]) -> Optional[Event]:
    return next(iter(reversed(_due_cards({**schedule, "days": 3650}))), None)


# -- feeds ------------------------------------------------------------------------


def _feeds(name: str) -> Callable[..., Any]:
    def call(*args: Any) -> Any:
        from plugins.feeds import events

        return getattr(events, name)(*args)

    return call


_SOURCES: Dict[str, Tuple[Callable[..., Any], Callable[..., Any], Callable[..., Any]]] = {
    "file": (_files_start, _files_poll, _files_sample),
    "card": (_cards_start, _cards_poll, _cards_sample),
    "feed": (_feeds("start"), _feeds("poll"), _feeds("sample")),
}


# -- per job ----------------------------------------------------------------------


def _path(job_id: str) -> Path:
    from cron import jobs

    return jobs.CRON_DIR / "events" / f"{job_id}.json"


def _load(job_id: str) -> Optional[State]:
    try:
        data = json.loads(_path(job_id).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def _save(job_id: str, state: State) -> None:
    from utils import atomic_json_write

    _path(job_id).parent.mkdir(parents=True, exist_ok=True)
    atomic_json_write(_path(job_id), state, mode=0o600)


@contextlib.contextmanager
def _claimed(job_id: str) -> Iterator[bool]:
    """The app and the gateway both look for events; whoever comes second leaves it to the first."""
    from gateway.status import _release_file_lock, _try_acquire_file_lock

    path = _path(job_id).with_suffix(".lock")
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a+", encoding="utf-8") as handle:
        held = _try_acquire_file_lock(handle)
        try:
            yield held
        finally:
            if held:
                _release_file_lock(handle)


def is_event_job(job: Dict[str, Any]) -> bool:
    schedule = job.get("schedule")
    return isinstance(schedule, dict) and schedule.get("kind") == KIND


def start(job: Dict[str, Any]) -> None:
    """From now on. What is there already, or came while the job was paused, is not news."""
    schedule = job["schedule"]
    old = _load(job["id"]) or {}
    _save(job["id"], {"last": old.get("last", []), "pending": [], "runs": old.get("runs", []),
                      "source": _SOURCES[schedule["on"]][0](schedule)})


def forget(job_id: str) -> None:
    for suffix in (".json", ".lock"):
        _path(job_id).with_suffix(suffix).unlink(missing_ok=True)


def take(job: Dict[str, Any]) -> List[Event]:
    """What has happened since the last look, if a run may start now. Raises EventError when it cannot look."""
    with _claimed(job["id"]) as mine:
        if not mine:
            return []
        state = _load(job["id"])
        if state is None:
            start(job)
            return []
        schedule, now = job["schedule"], time.time()
        known = {e["key"] for e in state["pending"]}
        new = _SOURCES[schedule["on"]][1](schedule, state["source"])
        events = [*state["pending"], *(e for e in new if e["key"] not in known)][-_PENDING_MAX:]
        state["runs"] = [at for at in state["runs"] if now - at < 3600]
        if now < state.get("hold_until", 0) or len(state["runs"]) >= RUNS_PER_HOUR:
            state["pending"], events = events, []
        elif events:
            state.update(last=events[-SHOWN:], pending=[], runs=[*state["runs"], now])
        _save(job["id"], state)
        return events


def give_back(job_id: str, events: List[Event], hold_until: float) -> None:
    """The run could not start: keep what it was for."""
    if state := _load(job_id):
        state.update(hold_until=hold_until, pending=[*events, *state["pending"]])
        _save(job_id, state)


def again(job: Dict[str, Any]) -> List[Event]:
    """For a run by hand: what the last run was about, else the latest thing that would have counted."""
    schedule = job["schedule"]
    last = (_load(job["id"]) or {}).get("last", [])
    if schedule["on"] == "file":
        last = [e for e in last if Path(e["fields"]["path"]).is_file()]
    if last:
        return last
    sample = _SOURCES[schedule["on"]][2](schedule)
    return [sample] if sample else []


def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)  # macOS may write "й" as two characters


def disown(job: Dict[str, Any], started: float, mentioned: Optional[str]) -> None:
    """Do not start the job with files it has just written into its own folder.

    ``mentioned`` is what the agent passed to its tools: a file named there is its own work, any other one is the
    user's and still counts. None for a script, which leaves no trace: then every file that came during its run.
    """
    schedule = job["schedule"]
    if schedule["on"] != "file":
        return
    with _claimed(job["id"]) as mine:
        state = _load(job["id"]) if mine else None
        if state is None:
            return
        seen = state["source"]["seen"]
        for rel, stat in _files(schedule).items():
            own = stat.st_mtime >= started - 1 if mentioned is None else _nfc(Path(rel).name) in _nfc(mentioned)
            if rel not in seen and own:
                seen[rel] = stat.st_ino
        _save(job["id"], state)


def describe(job: Dict[str, Any], events: List[Event]) -> Dict[str, Any]:
    """``job["event"]`` for a run about these events."""
    lines = [e["text"] for e in events[:SHOWN]]
    if len(events) > SHOWN:
        lines.append(f"... and {len(events) - SHOWN} more")
    return {
        "data": json.dumps([e["fields"] for e in events], ensure_ascii=False),
        "events": events,
        "kind": job["schedule"]["on"],
        "source": job["schedule"]["display"],
        "text": "\n".join(lines),
    }


def titles(events: List[Event]) -> str:
    shown = ", ".join(e["title"] for e in events[:3])
    return f"{shown} +{len(events) - 3}" if len(events) > 3 else shown


def notice(job: Dict[str, Any]) -> str:
    """The text of a job that only notifies, with ``{name}``-like fields filled in, one paragraph per event."""
    events = job["event"]["events"]
    template = (job.get("notice") or "").strip() or NOTICES[job["event"]["kind"]]
    parts = [
        re.sub(r"\{(\w+)\}", lambda m, f=event["fields"]: str(f.get(m.group(1), m.group(0))), template)
        for event in events[:SHOWN_IN_NOTICE]
    ]
    if len(events) > SHOWN_IN_NOTICE:
        parts.append(f"… +{len(events) - SHOWN_IN_NOTICE}")
    return "\n\n".join(parts)
