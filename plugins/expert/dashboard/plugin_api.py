"""Which model is the expert: HTTP API for the desktop app. Mounted at /api/plugins/expert/."""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter
from pydantic import BaseModel, Field

from plugins.expert import calls, tool

router = APIRouter()


class Expert(BaseModel):
    provider: str = ""
    model: str = ""
    calls_per_day: int = Field(tool.DEFAULT_PER_DAY, ge=0, le=10_000)
    ask_first: bool = False


@router.get("")
def get_expert() -> Dict[str, Any]:
    return {**tool.settings(), "asked": calls.today()}


@router.put("")
def put_expert(body: Expert) -> Dict[str, Any]:
    from hermes_constants import get_hermes_home
    from utils import atomic_roundtrip_yaml_update

    # One without the other is no expert.
    chosen = bool(body.provider.strip() and body.model.strip())
    values = {
        "provider": body.provider.strip() if chosen else "",
        "model": body.model.strip() if chosen else "",
        "calls_per_day": body.calls_per_day,
        "ask_first": body.ask_first,
    }
    for key, value in values.items():
        atomic_roundtrip_yaml_update(get_hermes_home() / "config.yaml", f"expert.{key}", value)
    return get_expert()
