"""Reference works on this computer — bundled plugin with one ``reference`` tool over ZIM files.

What a model remembers is an opinion; an article it can quote is a source, also without the internet, and what the second
pass checks an answer against. After the offline libraries of Rebox (github.com/reproart/rebox), with the library of the
Kiwix project (libzim) in place of its server.
"""

from __future__ import annotations


def register(ctx) -> None:
    from .tool import REFERENCE_SCHEMA, check_reference, handle_reference, with_titles

    ctx.register_tool(
        name="reference", toolset="reference", schema=REFERENCE_SCHEMA, handler=handle_reference, check_fn=check_reference,
        emoji="📖", dynamic_schema_overrides=with_titles,
    )
