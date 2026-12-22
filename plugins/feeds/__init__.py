"""RSS/Atom feed list — bundled plugin: CLI (``hermes feeds``), cron digest, and a service-gated ``feeds`` tool.

The tool is available only while the profile has at least one feed, so the model's tool schema is unchanged for
everyone else.
"""

from __future__ import annotations

from .cli import feeds_command, register_cli


def register(ctx) -> None:
    from .tool import FEEDS_SCHEMA, check_feeds, handle_feeds

    ctx.register_tool(name="feeds", toolset="feeds", schema=FEEDS_SCHEMA, handler=handle_feeds, check_fn=check_feeds, emoji="📰")
    ctx.register_cli_command(
        name="feeds",
        help="RSS/Atom feeds: list, import OPML, scan, digest for cron",
        setup_fn=register_cli,
        handler_fn=feeds_command,
        description="A list of RSS/Atom feeds with a cron digest. Start with: hermes feeds add <address>",
    )
