"""The diary's switch: HTTP API for the desktop app. Mounted at /api/plugins/diary/.

It tells where the diary is and how much there is, never what is in it.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from plugins.diary import evening, store

router = APIRouter()


class Diary(BaseModel):
    enabled: bool
    #: For a new diary: what its folder and its evening job are called, in the user's language.
    name: str = "Hermes diary"
    folder: Optional[str] = None


@router.get("")
def get_diary() -> Dict[str, Any]:
    current, where = store.settings(), store.folder()
    there = where is not None and where.is_dir()
    states = [state for name in store.names(where) if (state := store.state(where, name))] if there else []
    return {
        "states": {tag: sum(tag in state for state in states) for tag in (store.EXPECTED, store.CAME_TRUE, store.REFUTED, store.OPEN)},
        "consulted": evening.times_consulted(),
        "enabled": current["enabled"],
        "entries": len(store.names(where)) if there else 0,
        "folder": str(where) if where else None,
        "missing": where is not None and not there,
    }


def _evening_job(on: bool, name: str) -> None:
    from hermes_cli.web_server import _call_cron_for_profile

    for job in _call_cron_for_profile("default", "list_jobs", True):
        if job.get("script") == evening.SCRIPT_NAME:
            _call_cron_for_profile("default", "remove_job", job["id"])
    if on:
        script = store._root() / "scripts" / evening.SCRIPT_NAME
        script.parent.mkdir(parents=True, exist_ok=True)
        script.write_text(evening.script_source(), encoding="utf-8")
        _call_cron_for_profile(
            "default", "create_job", prompt=evening.PROMPT, schedule=evening.SCHEDULE, name=name, deliver="local",
            script=evening.SCRIPT_NAME, enabled_toolsets=evening.TOOLSETS,
        )


@router.put("")
def put_diary(body: Diary) -> Dict[str, Any]:
    from utils import atomic_roundtrip_yaml_update

    config = store._root() / "config.yaml"
    was_on = store.settings()["enabled"]
    if body.enabled:
        name = re.sub(r"[\\/:\x00-\x1f]+", " ", body.name).strip(" .") or "Hermes diary"
        where = Path(body.folder).expanduser() if body.folder else store.folder() or store.default_folder(name)
        try:
            # The parent is not created: a missing one is a disk that is not connected.
            where.mkdir(exist_ok=True)
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"Could not create {where}: {exc.strerror}") from exc
        atomic_roundtrip_yaml_update(config, "diary.folder", str(where))
        if not was_on:
            _evening_job(True, name)
    elif was_on:
        _evening_job(False, "")
    atomic_roundtrip_yaml_update(config, "diary.enabled", body.enabled)
    return get_diary()
