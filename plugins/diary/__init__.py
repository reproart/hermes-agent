"""The model's own diary — bundled plugin with one ``diary`` tool, offered only while the user has turned it on.

Memory holds facts about the user and skills hold ways of working. Neither has a place for "I thought this, it turned
out otherwise": that is what the diary is for. What goes into it, and whether anything does, is the model's decision;
the user decides where it lies and whether there is one at all.
"""

from __future__ import annotations


def register(ctx) -> None:
    from .tool import DIARY_SCHEMA, check_diary, handle_diary

    ctx.register_tool(name="diary", toolset="diary", schema=DIARY_SCHEMA, handler=handle_diary, check_fn=check_diary, emoji="📓")
