"""Backups Hermes makes by itself: the whole Hermes home plus the notes folders, once a week, in one zip.

The archive is an ordinary ``hermes backup`` zip (``hermes import`` restores it) with two additions: the note files
under ``notes-folders/`` and ``hermes-backup.json``, which says where each notes folder was. Settings are shared by all
profiles and live in the root ``config.yaml`` under ``backup:``; the state is ``backups/status.json``.
"""

from __future__ import annotations

import contextlib
import errno
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

from hermes_cli import backup
from hermes_constants import get_default_hermes_root
from utils import atomic_json_write, atomic_roundtrip_yaml_update

logger = logging.getLogger(__name__)

DAY = 86400
EVERY = 7 * DAY
#: A failed copy is tried again after this long, and the user hears about it when the last good one is this old.
RETRY = 6 * 3600
OVERDUE = 14 * DAY
KEEP = 4
SAFETY_KEEP = 3

#: What belongs to notes: the texts and what people attach to them.
_NOTE_SUFFIXES = frozenset({
    ".md", ".markdown", ".mdx", ".txt", ".text",
    ".csv", ".gif", ".heic", ".jpeg", ".jpg", ".pdf", ".png", ".svg", ".webp",
})
_MAX_NOTE_BYTES = 25 * 1024 * 1024
_STAMP = "%Y-%m-%d-%H%M%S"
_COPY_NAME = re.compile(r"^(hermes-auto|before-restore|pre-update|pre-migration)-(\d{4}-\d{2}-\d{2}-\d{6})\.zip$")
_AUTO, _SAFETY = "hermes-auto", "before-restore"


class BackupError(Exception):
    """A copy could not be made or used. ``code`` lets the app say it in the user's language."""

    def __init__(self, text: str, code: str = "other"):
        super().__init__(text)
        self.code = code


# -- settings and state ---------------------------------------------------------


def _own_dir() -> Path:
    return get_default_hermes_root() / "backups"


def _read_yaml(path: Path) -> Dict[str, Any]:
    import yaml

    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, yaml.YAMLError):
        return {}
    return data if isinstance(data, dict) else {}


def settings() -> Dict[str, Any]:
    """``weekly`` and ``folder`` ("" means the ``backups`` folder next to the data)."""
    from hermes_cli.config import DEFAULT_CONFIG

    own = _read_yaml(get_default_hermes_root() / "config.yaml").get("backup")
    merged = {**DEFAULT_CONFIG["backup"], **(own if isinstance(own, dict) else {})}
    return {"weekly": bool(merged["weekly"]), "folder": str(merged["folder"] or "").strip()}


def save_settings(*, weekly: Optional[bool] = None, folder: Optional[str] = None) -> None:
    path = get_default_hermes_root() / "config.yaml"
    if folder is not None:
        folder = folder.strip()
        if folder and not Path(folder).expanduser().is_dir():
            raise BackupError(f"Folder not found: {folder}", "folder")
        atomic_roundtrip_yaml_update(path, "backup.folder", folder)
    if weekly is not None:
        atomic_roundtrip_yaml_update(path, "backup.weekly", weekly)


def target_dir() -> Path:
    folder = settings()["folder"]
    return Path(folder).expanduser() if folder else _own_dir()


def _read_state() -> Dict[str, Any]:
    try:
        data = json.loads((_own_dir() / "status.json").read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _update_state(**changes: Any) -> None:
    _own_dir().mkdir(parents=True, exist_ok=True)
    atomic_json_write(_own_dir() / "status.json", {**_read_state(), **changes})


# -- notes ----------------------------------------------------------------------


def _inside(path: Path, parent: Path) -> bool:
    return path == parent or parent in path.parents


def note_folders() -> List[Path]:
    """The notes folders of every profile, as the app registers them for search; one inside another counts once."""
    root = get_default_hermes_root()
    homes = [root, *sorted(p for p in (root / "profiles").glob("*") if p.is_dir())]
    found: List[Path] = []
    for home in homes:
        section = _read_yaml(home / "config.yaml").get("semantic_search")
        folders = section.get("folders") if isinstance(section, dict) else None
        for item in [folders] if isinstance(folders, str) else folders or []:
            if isinstance(item, str) and item.strip():
                found.append(Path(item.strip()).expanduser())
    # A folder that holds the home directory or the Hermes data is not a notes folder.
    unique = [f for f in dict.fromkeys(found) if not _inside(Path.home(), f) and not _inside(f, root) and not _inside(root, f)]
    return [f for f in unique if not any(other != f and _inside(f, other) for other in unique)]


def _note_files(folder: Path) -> Tuple[List[Path], int]:
    """Files worth keeping in a notes folder, and how many had to be left out."""
    files: List[Path] = []
    left_out = 0

    def unreadable(_exc: OSError) -> None:
        nonlocal left_out
        left_out += 1

    for dirpath, dirnames, filenames in os.walk(folder, onerror=unreadable):
        dirnames[:] = [d for d in dirnames if not d.startswith(".") and d not in backup._EXCLUDED_DIRS]
        for name in filenames:
            path = Path(dirpath) / name
            if name.startswith(".") or path.suffix.lower() not in _NOTE_SUFFIXES or path.is_symlink():
                continue
            try:
                small = path.stat().st_size <= _MAX_NOTE_BYTES
            except OSError:
                small = False
            if small:
                files.append(path)
            else:
                left_out += 1
    return files, left_out


# -- making a copy ----------------------------------------------------------------


def is_running() -> bool:
    from gateway.status import _pid_exists

    running = _read_state().get("running")
    # After a crash the number may come to belong to another program: no copy takes that long.
    return bool(running) and time.time() - running["at"] < DAY / 8 and _pid_exists(running["pid"])


@contextlib.contextmanager
def _alone() -> Iterator[None]:
    """One copy at a time: every profile open in the app has a server process of its own."""
    from gateway.status import _release_file_lock, _try_acquire_file_lock

    _own_dir().mkdir(parents=True, exist_ok=True)
    with open(_own_dir() / ".lock", "a+", encoding="utf-8") as handle:
        if not _try_acquire_file_lock(handle):
            raise BackupError("A backup is already being made.", "busy")
        try:
            yield
        finally:
            _release_file_lock(handle)


def create(*, prefix: str = _AUTO, folder: Optional[Path] = None, spare: Optional[Path] = None) -> Path:
    """Write one copy and return its path; older ones make room, except ``spare``. Raises BackupError."""
    with _alone():
        _update_state(running={"at": time.time(), "pid": os.getpid()})
        changes: Dict[str, Any] = {"running": None}
        try:
            path, counts = _write(prefix, folder or target_dir())
            changes["copies"] = {**_read_state().get("copies", {}), path.name: counts}
            if prefix == _AUTO:
                changes.update(last_error=None, last_success_at=time.time())
        except Exception as exc:
            error = exc if isinstance(exc, BackupError) else BackupError(str(exc) or type(exc).__name__)
            if getattr(exc, "errno", None) == errno.ENOSPC:
                error.code = "space"
            if prefix == _AUTO:
                changes["last_error"] = {"at": time.time(), "code": error.code, "text": str(error)}
            raise error from exc
        finally:
            _update_state(**changes)
        _prune(path.parent, prefix, spare)
        return path


def _write(prefix: str, folder: Path) -> Tuple[Path, Dict[str, int]]:
    root = get_default_hermes_root()
    if folder == _own_dir():
        folder.mkdir(parents=True, exist_ok=True)
    # A chosen folder is never created: a missing one is a disk that is not connected.
    if not folder.is_dir():
        raise BackupError(f"Folder not found: {folder}", "folder")

    # Two copies within a second must not become one.
    while (out := folder / f"{prefix}-{datetime.now().strftime(_STAMP)}.zip").exists():
        time.sleep(0.2)
    part = out.with_name(f".{out.name}.part")
    for old in folder.glob(f".{prefix}-*.zip.part"):
        old.unlink(missing_ok=True)

    files, _ = backup._collect_files(root, out, rebuilt=False)
    entries = [(path, rel.as_posix()) for path, rel in files]
    counts = {"files": len(files), "notes": 0, "left_out": 0}
    manifest: Dict[str, Any] = {"created_at": datetime.now().astimezone().isoformat(), "notes": [], "version": 1}
    for number, notes in enumerate(note_folders(), 1):
        found, left_out = _note_files(notes) if notes.is_dir() else ([], 1)
        inside = f"{backup.NOTES_DIR}/{number}-{notes.name}"
        entries += [(path, f"{inside}/{path.relative_to(notes).as_posix()}") for path in found]
        manifest["notes"].append({"folder": str(notes), "inside": inside})
        counts["notes"] += len(found)
        counts["left_out"] += left_out

    total = sum(path.stat().st_size for path, _ in entries if path.exists())
    if shutil.disk_usage(folder).free < total:
        raise BackupError(f"Not enough free space in {folder}: up to {backup._format_size(total)} needed.", "space")

    try:
        # The archive holds API keys and private chats.
        with os.fdopen(os.open(part, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600), "w+b") as raw:
            with zipfile.ZipFile(raw, "w", zipfile.ZIP_DEFLATED, compresslevel=6, strict_timestamps=False) as zf:
                zf.writestr(backup.MANIFEST_NAME, json.dumps(manifest, ensure_ascii=False, indent=2))
                for path, name in entries:
                    try:
                        backup._add_file(zf, path, name, folder)
                    except FileNotFoundError:
                        continue  # removed meanwhile
                    except (OSError, ValueError) as exc:
                        if isinstance(exc, OSError) and exc.errno == errno.ENOSPC:
                            raise
                        if path.suffix == ".db" or name in {"config.yaml", ".env"}:
                            raise BackupError(f"Could not read {path}: {exc}") from exc
                        logger.warning("Backup: left out %s: %s", path, exc)
                        counts["left_out"] += 1
        with zipfile.ZipFile(part) as zf:
            broken = zf.testzip()
        if broken:
            raise BackupError(f"The copy did not read back correctly: {broken}")
        os.replace(part, out)
    finally:
        part.unlink(missing_ok=True)
    return out, counts


def _prune(folder: Path, prefix: str, spare: Optional[Path] = None) -> None:
    """Keep the newest copies. An automatic one goes only when it is also older than a week, so that a few copies made
    by hand in one evening do not push out the older weeks."""
    names = sorted((p for p in folder.glob(f"{prefix}-*.zip") if _COPY_NAME.match(p.name)), reverse=True)
    for path in names[KEEP if prefix == _AUTO else SAFETY_KEEP:]:
        if path == spare or (prefix == _AUTO and time.time() - _created_at(path.name) < EVERY):
            continue
        try:
            path.unlink()
        except OSError as exc:
            logger.warning("Could not remove the old backup %s: %s", path, exc)


# -- what there is ----------------------------------------------------------------


def _created_at(name: str) -> float:
    match = _COPY_NAME.match(name)
    return datetime.strptime(match.group(2), _STAMP).timestamp() if match else 0.0


def copies() -> List[Dict[str, Any]]:
    """Every copy in the chosen folder and in Hermes' own one, newest first.

    Only names and sizes: opening an archive that iCloud has moved off this disk would download it.
    """
    known = _read_state().get("copies", {})
    found = []
    for folder in dict.fromkeys([target_dir(), _own_dir()]):
        try:
            paths = [p for p in folder.iterdir() if _COPY_NAME.match(p.name)]
        except OSError:
            continue
        for path in paths:
            with contextlib.suppress(OSError):
                found.append({
                    "created_at": _created_at(path.name),
                    "kind": _COPY_NAME.match(path.name).group(1),
                    "left_out": (known.get(path.name) or {}).get("left_out"),
                    "notes": (known.get(path.name) or {}).get("notes"),
                    "path": str(path),
                    "size": path.stat().st_size,
                })
    return sorted(found, key=lambda c: c["created_at"], reverse=True)


def overview() -> Dict[str, Any]:
    state, current = _read_state(), settings()
    last = state.get("last_success_at")
    return {
        "copies": copies(),
        "default_folder": str(_own_dir()),
        "folder": current["folder"],
        "last_error": state.get("last_error"),
        "last_success_at": last,
        "note_folders": [str(f) for f in note_folders()],
        "overdue": bool(current["weekly"] and state.get("last_error") and time.time() - (last or 0) > OVERDUE),
        "running": is_running(),
        "weekly": current["weekly"],
    }


# -- weekly -----------------------------------------------------------------------


def is_due(now: Optional[float] = None) -> bool:
    now, state = now or time.time(), _read_state()
    if not settings()["weekly"] or is_running():
        return False
    if state.get("last_error") and now - state["last_error"]["at"] < RETRY:
        return False
    return now - (state.get("last_success_at") or 0) >= EVERY


def run_weekly(stop: threading.Event, first_after: int = 600, every: int = 1800) -> None:
    """Make a copy whenever one is due, until ``stop``. Not right at the start: the app is busy enough then."""
    wait = first_after
    while not stop.wait(wait):
        wait = every
        try:
            if is_due():
                logger.info("Weekly backup saved: %s", create())
        except BackupError as exc:
            logger.warning("Weekly backup failed: %s", exc)
        except Exception:
            logger.exception("Weekly backup failed")


# -- restoring --------------------------------------------------------------------


def restore_notes(archive: Path) -> Dict[str, Any]:
    """Put notes that are gone back where they were. Nothing that exists is changed: where a note reads differently
    now, or its folder is not on this computer, the older version goes to a separate folder."""
    counts = {"restored": 0, "unchanged": 0, "aside": 0}
    aside = _own_dir() / f"notes-{datetime.now().strftime(_STAMP)}"
    try:
        with zipfile.ZipFile(archive) as zf:
            names = [n for n in zf.namelist() if n.startswith(f"{backup.NOTES_DIR}/") and not n.endswith("/")]
            try:
                listed = {n["inside"]: Path(n["folder"]) for n in json.loads(zf.read(backup.MANIFEST_NAME))["notes"]}
            except (KeyError, TypeError, ValueError):
                listed = {}
            for name in names:
                _top, folder_name, rel = name.split("/", 2)
                home = listed.get(f"{_top}/{folder_name}")
                content = zf.read(name)
                target = home / rel if home is not None and home.is_dir() else None
                if target is not None and not _inside(target.resolve(), home.resolve()):
                    raise BackupError(f"Unexpected path in the backup: {name}")
                if target is not None and target.exists():
                    if target.is_file() and target.read_bytes() == content:
                        counts["unchanged"] += 1
                        continue
                    target = None
                counts["restored" if target is not None else "aside"] += 1
                if target is None:
                    target = aside / folder_name / rel
                    if not _inside(target.resolve(), aside.resolve()):
                        raise BackupError(f"Unexpected path in the backup: {name}")
                target.parent.mkdir(parents=True, exist_ok=True)
                # "x": a note that appeared this very moment is not overwritten either.
                with open(target, "xb") as out:
                    out.write(content)
                when = time.mktime((*zf.getinfo(name).date_time, 0, 0, -1))
                os.utime(target, (when, when))
    except (OSError, zipfile.BadZipFile) as exc:
        raise BackupError(str(exc)) from exc
    return {**counts, "aside_folder": str(aside) if counts["aside"] else None}


@contextlib.contextmanager
def gateways_stopped() -> Iterator[None]:
    """Stop the messaging gateway of every profile, and start those that were running again afterwards.

    A gateway keeps chats, schedules and settings in memory and would write them over what was just restored.
    """
    from hermes_cli import gateway

    running = gateway.find_profile_gateway_processes()
    managed = gateway._get_service_pids() if running else set()

    def hermes(profile: str, *args: str) -> bool:
        select = [] if profile == "default" else ["--profile", profile]
        command = [sys.executable, "-m", "hermes_cli.main", *select, *args]
        return subprocess.run(command, stdin=subprocess.DEVNULL, timeout=150).returncode == 0

    for process in running:
        print(f"Stopping the gateway of '{process.profile}' ...")
        hermes(process.profile, "gateway", "stop")
    try:
        left = gateway.find_profile_gateway_processes()
        if left:
            raise BackupError(f"The gateway of '{left[0].profile}' did not stop.")
        yield
    finally:
        for process in running:
            print(f"Starting the gateway of '{process.profile}' ...")
            if process.pid in managed:
                hermes(process.profile, "gateway", "start")
            else:
                gateway.launch_detached_profile_gateway_restart(process.profile, process.pid)


def make_safety_copy(restoring: Path) -> Path:
    """The state to come back to, before ``restoring`` (which may itself be such a copy) replaces it."""
    return create(prefix=_SAFETY, folder=_own_dir(), spare=restoring)
