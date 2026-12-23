"""Who wrote what in the shared notes — bundled plugin.

The notes folders belong to the user and the model alike, so both must be able to tell whose words they read. Signing is
not left to the model: every ``write_file`` and ``patch`` on a note is compared with what was there, and only the text
that is new gets the model's name. What nobody signed is the user's.
"""

from __future__ import annotations


def register(ctx) -> None:
    from .signing import around_file_tools

    ctx.register_middleware("tool_execution", around_file_tools)
