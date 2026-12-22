"""The agent's access to its direction's board — bundled plugin with one service-gated ``cards`` tool.

A direction is a profile; its cards are the kanban board named after it. The tool is offered only while that
board has cards, so the tool schema is unchanged for everyone else.
"""

from __future__ import annotations


def register(ctx) -> None:
    from .tool import CARDS_SCHEMA, check_cards, handle_cards

    ctx.register_tool(name="cards", toolset="direction_cards", schema=CARDS_SCHEMA, handler=handle_cards, check_fn=check_cards, emoji="🗂️")
