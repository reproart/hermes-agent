"""Maps of long documents — bundled plugin without a tool of its own.

What was read in one chat is gone in the next, and in a long chat even before its end. So whoever reads a long document
is told, with the text, to say aloud what matters (their own words outlive the pages) and to leave a map at the end:
which parts there are, where, and what is in them. "I know that I know it, and I know where the details are."

A map is an ordinary note in the user's library: found by search, signed with the model's name, open to additions by the
user. The idea and much of the wording come from Rebox (github.com/reproart/rebox).
"""

from __future__ import annotations


def register(ctx) -> None:
    from .reading import around_file_tools

    ctx.register_middleware("tool_execution", around_file_tools)
