"""A copy of the notes folders kept on another computer, with rsync: for training a model on the user's notes there.

The training of a "notes" adapter (gb10-repo, native/train/notes) runs on a machine that has no iCloud: it reads a
copy of the notes library. While the desktop app is open, this keeps that copy current, at start and then every
``every_hours``. Settings are shared by all profiles and live in the root ``config.yaml`` under ``notes_copy:``;
the state is ``notes-copy.json`` next to it.

- **Target:** ``user@host:path`` (over ssh, with a key: no password prompt can be answered here) or a local folder
  (a mounted share).
- **What:** the notes folders of every profile (as the backup takes them). One folder is copied into the target
  itself; several each into ``<target>/<folder name>/``.
- **How:** ``rsync -a --delete``: the copy mirrors the folder, modification times kept (they are the notes' dates).
  Hidden folders stay behind except ``.learn/`` (the questions approved for training, beside each note), and so do
  iA Writer's ``.backup`` files.
"""

from __future__ import annotations

import json
import logging
import re
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from hermes_constants import get_default_hermes_root
from utils import atomic_json_write, atomic_roundtrip_yaml_update

logger = logging.getLogger(__name__)

#: A failed copy is tried again after this long.
RETRY = 1800
TIMEOUT = 1800
SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10"]
# `.learn/` is let in by its name; the files inside are ordinary ones. No `***`: openrsync (macOS 15+) may not know it.
FILTERS = ["--include", ".learn/", "--exclude", ".*/", "--exclude", "*.backup"]
_REMOTE = re.compile(r"^(?P<host>(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9._-]+):(?!//)(?P<path>[A-Za-z0-9._~/+-]*)$")
_lock = threading.Lock()
_running = threading.Event()


class CopyError(Exception):
    """The copy could not be made. ``code`` lets the app say it in the user's language."""

    def __init__(self, text: str, code: str = "other"):
        super().__init__(text)
        self.code = code


# -- settings and state ---------------------------------------------------------


def _config_path() -> Path:
    return get_default_hermes_root() / "config.yaml"


def settings() -> Dict[str, Any]:
    """``target`` ("" = off) and ``every_hours``."""
    import yaml

    from hermes_cli.config import DEFAULT_CONFIG

    try:
        data = yaml.safe_load(_config_path().read_text(encoding="utf-8")) or {}
    except (OSError, ValueError, yaml.YAMLError):
        data = {}
    own = data.get("notes_copy") if isinstance(data, dict) else None
    merged = {**DEFAULT_CONFIG["notes_copy"], **(own if isinstance(own, dict) else {})}
    try:
        every = max(1, int(merged["every_hours"]))
    except (TypeError, ValueError):
        every = DEFAULT_CONFIG["notes_copy"]["every_hours"]
    return {"target": str(merged["target"] or "").strip(), "every_hours": every}


def check_target(target: str) -> None:
    """A target is ``user@host:path`` (letters, digits and ._~/+- only: it goes to a remote shell) or an absolute local
    folder."""
    if not target:
        return
    if _REMOTE.match(target):
        return
    if ":" in target.split("/", 1)[0] or not Path(target).expanduser().is_absolute():
        raise CopyError(
            "The target is user@host:path (letters, digits and ._~/+- in the path) or an absolute folder.", "target"
        )


def save_settings(*, target: Optional[str] = None, every_hours: Optional[int] = None) -> None:
    if target is not None:
        target = target.strip()
        check_target(target)
        atomic_roundtrip_yaml_update(_config_path(), "notes_copy.target", target)
    if every_hours is not None:
        if not 1 <= int(every_hours) <= 24 * 7:
            raise CopyError("Copy every 1 to 168 hours.", "every")
        atomic_roundtrip_yaml_update(_config_path(), "notes_copy.every_hours", int(every_hours))


def _state_path() -> Path:
    return get_default_hermes_root() / "notes-copy.json"


def read_state() -> Dict[str, Any]:
    try:
        data = json.loads(_state_path().read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _update_state(**changes: Any) -> None:
    _state_path().parent.mkdir(parents=True, exist_ok=True)
    atomic_json_write(_state_path(), {**read_state(), **changes})


def folders() -> List[Path]:
    from hermes_cli.auto_backup import note_folders

    return [f for f in note_folders() if f.is_dir()]


def overview() -> Dict[str, Any]:
    state = read_state()
    return {
        **settings(),
        "folders": [str(f) for f in folders()],
        "running": _running.is_set(),
        "last_success_at": state.get("last_success_at"),
        "last_error": state.get("last_error"),
    }


# -- copying --------------------------------------------------------------------


def plan(target: str, sources: List[Path]) -> List[List[str]]:
    """The commands that make the copy: per source a directory on the target, then rsync into it."""
    remote = _REMOTE.match(target)
    host, base = (remote["host"], remote["path"]) if remote else (None, target)
    base = base.rstrip("/") or ("." if remote else "/")
    commands: List[List[str]] = []
    for src in sources:
        dest = base if len(sources) == 1 else f"{base}/{src.name}"
        if host:
            commands.append([*SSH, host, "mkdir", "-p", "--", dest])
            commands.append(["rsync", "-a", "--delete", *FILTERS, "-e", " ".join(SSH), f"{src}/", f"{host}:{dest}/"])
        else:
            commands.append(["mkdir", "-p", "--", dest])
            commands.append(["rsync", "-a", "--delete", *FILTERS, f"{src}/", f"{dest}/"])
    return commands


def _explain(stderr: str) -> CopyError:
    text = stderr.strip().splitlines()[-1] if stderr.strip() else "rsync failed"
    low = stderr.lower()
    if "permission denied" in low or "host key verification failed" in low:
        return CopyError(text, "ssh")
    if "could not resolve" in low or "timed out" in low or "no route" in low or "connection refused" in low:
        return CopyError(text, "unreachable")
    if "rsync: command not found" in low or "rsync: not found" in low:
        return CopyError(text, "remote_rsync")
    return CopyError(text, "other")


def copy(run=subprocess.run) -> Dict[str, Any]:
    """Make the copy now; returns ``{folders, seconds}``. Raises CopyError."""
    target = settings()["target"]
    if not target:
        raise CopyError("No target is set.", "target")
    check_target(target)
    sources = folders()
    if not sources:
        raise CopyError("There is no notes folder to copy.", "folders")
    if shutil.which("rsync") is None:
        raise CopyError("rsync is not installed on this computer.", "rsync")
    if not _lock.acquire(blocking=False):
        raise CopyError("A copy is being made.", "busy")
    _running.set()
    started = time.time()
    try:
        _update_state(last_try_at=started)
        for command in plan(target, sources):
            try:
                done = run(command, capture_output=True, text=True, timeout=TIMEOUT, check=False)
            except subprocess.TimeoutExpired:
                raise CopyError(f"The copy took longer than {TIMEOUT // 60} minutes.", "timeout") from None
            except OSError as exc:
                raise CopyError(str(exc), "other") from None
            if done.returncode != 0:
                raise _explain(done.stderr or done.stdout or "")
        _update_state(last_success_at=time.time(), last_error=None)
        return {"folders": len(sources), "seconds": round(time.time() - started, 1)}
    except CopyError as exc:
        _update_state(last_error={"at": time.time(), "code": exc.code, "text": str(exc)[:500]})
        raise
    finally:
        _running.clear()
        _lock.release()


def is_due(now: Optional[float] = None) -> bool:
    s = settings()
    if not s["target"]:
        return False
    now = time.time() if now is None else now
    state = read_state()
    last_ok = state.get("last_success_at") or 0
    last_try = state.get("last_try_at") or 0
    if now - last_ok < s["every_hours"] * 3600:
        return False
    return now - last_try >= RETRY or last_try <= last_ok


def run_periodic(stop: threading.Event, first_after: int = 120, every: int = 600) -> None:
    """Copy whenever one is due, until ``stop``: soon after the start, then every ``every_hours``."""
    wait = first_after
    while not stop.wait(wait):
        wait = every
        try:
            if is_due():
                logger.info("Notes copied: %s", copy())
        except CopyError as exc:
            logger.warning("Notes copy failed: %s", exc)
        except Exception:
            logger.exception("Notes copy failed")
