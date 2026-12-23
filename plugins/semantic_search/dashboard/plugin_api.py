"""Search in documents: HTTP API for the desktop app. Mounted at /api/plugins/documents/."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from plugins.semantic_search import documents, model

router = APIRouter()


class Folders(BaseModel):
    folders: List[str]


@router.get("/status")
def get_status():
    return documents.status()


@router.put("/folders")
def put_folders(body: Folders):
    try:
        documents.set_folders(body.folders)
    except documents.FolderError as exc:
        raise HTTPException(status_code=400, detail={"code": exc.code, "message": str(exc)}) from exc
    documents.refresh(force=True)
    return documents.status()


@router.post("/refresh")
def post_refresh():
    documents.refresh(force=True)
    return documents.status()


@router.get("/search")
def get_search(q: str, limit: int = 20):
    if not model.is_installed():
        return {"installed": False, "results": [], "waiting": 0}
    documents.refresh()
    found = documents.search(q, limit)
    for hit in found["results"]:
        del hit["text"]
    return {"installed": True, **found}
