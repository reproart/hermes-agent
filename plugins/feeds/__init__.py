"""RSS/Atom feed list — bundled plugin: CLI (``hermes feeds``) and a cron digest, no model tool.

Capability lives behind the CLI + a skill so the model's tool schema stays unchanged.
"""

from __future__ import annotations

from .cli import feeds_command, register_cli


def register(ctx) -> None:
    ctx.register_cli_command(
        name="feeds",
        help="RSS/Atom feeds: list, import OPML, scan, digest for cron",
        setup_fn=register_cli,
        handler_fn=feeds_command,
        description="A list of RSS/Atom feeds with a cron digest. Start with: hermes feeds add <address>",
    )
