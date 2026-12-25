"""Search beside a chat: HTTP API for the desktop app. Mounted at /api/plugins/lookup/."""

from __future__ import annotations

from typing import Any, Dict

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from plugins.lookup import pages

router = APIRouter()


class Query(BaseModel):
    query: str


class Page(BaseModel):
    url: str


def _failed(exc: pages.LookupFailed) -> HTTPException:
    return HTTPException(status_code=400, detail={"code": exc.code, "message": str(exc)})


# Plain functions: they wait for the network, so they belong in FastAPI's threads.
@router.post("/search")
def post_search(body: Query) -> Dict[str, Any]:
    try:
        return {"results": pages.search(body.query)}
    except pages.LookupFailed as exc:
        raise _failed(exc) from exc


@router.post("/page")
def post_page(body: Page) -> Dict[str, Any]:
    try:
        return pages.read(body.url)
    except pages.LookupFailed as exc:
        raise _failed(exc) from exc
