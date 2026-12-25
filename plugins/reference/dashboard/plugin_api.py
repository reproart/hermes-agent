"""Which reference works there are: HTTP API for the desktop app. Mounted at /api/plugins/reference/."""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from plugins.reference import books

router = APIRouter()


class Files(BaseModel):
    files: List[str]


def _failed(exc: books.BookError) -> HTTPException:
    return HTTPException(status_code=400, detail={"code": exc.code, "message": str(exc)})


@router.get("")
def get_books() -> Dict[str, Any]:
    try:
        return {"books": books.look()}
    except books.BookError as exc:
        raise _failed(exc) from exc


@router.put("")
def put_books(body: Files) -> Dict[str, Any]:
    from tools.registry import invalidate_check_fn_cache

    try:
        listed = books.set_files(body.files)
    except books.BookError as exc:
        raise _failed(exc) from exc
    invalidate_check_fn_cache()
    return {"books": listed}
