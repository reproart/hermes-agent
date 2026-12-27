"""Semantic search over a folder of notes — bundled, auto-loaded plugin.

Embeds note files locally with the static potion-multilingual-128M model (numpy only, from the
``semantic`` extra; ~530 MB one-time download via ``hermes semantic install``), and ranks sections by a
hybrid of vector similarity and BM25 words. The ``semantic_search`` tool is service-gated: until the
model is installed its ``check_fn`` is false and the tool adds nothing to the model's tool schema.
"""

from __future__ import annotations

from .cli import register_cli, semantic_command
from .notes_protocol import READ_SCHEMA, SEARCH_SCHEMA, check_notes_protocol, handle_read_note, handle_search_notes
from .tool import SEMANTIC_SEARCH_SCHEMA, check_semantic_search, handle_semantic_search


def _register_session_search() -> None:
    """Add meaning-based hits to session_search (a no-op until the model is installed)."""
    try:
        from tools.session_search_tool import register_result_augmenter

        from .sessions import augment
    except Exception:  # noqa: BLE001 — session_search must keep working if this cannot load
        return
    register_result_augmenter(augment)


def register(ctx) -> None:
    _register_session_search()
    ctx.register_tool(
        name="semantic_search",
        toolset="semantic_search",
        schema=SEMANTIC_SEARCH_SCHEMA,
        handler=handle_semantic_search,
        check_fn=check_semantic_search,
        emoji="🧭",
    )
    # The shared-notes protocol (off unless semantic_search.notes_protocol): the tools a notes adapter is trained with.
    for name, schema, handler, emoji in (
        ("search_notes", SEARCH_SCHEMA, handle_search_notes, "🗂️"),
        ("read_note", READ_SCHEMA, handle_read_note, "📄"),
    ):
        ctx.register_tool(name=name, toolset="notes", schema=schema, handler=handler, check_fn=check_notes_protocol, emoji=emoji)
    ctx.register_cli_command(
        name="semantic",
        help="Semantic search over notes (install model, index, search)",
        setup_fn=register_cli,
        handler_fn=semantic_command,
        description="Local semantic search over a folder of notes. Start with: hermes semantic install",
    )
