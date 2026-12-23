"""The manual for the model — bundled plugin with one skill, ``guide:hermes``.

A skill of a plugin is opened by name, is not in the list of skills and does not go off with them. So it costs nothing
until it is opened, and it is there in a fresh installation, where all skills are off. The user's manual is another text,
for another reader: docs/manual.ru.md.
"""

from __future__ import annotations

from pathlib import Path


def register(ctx) -> None:
    ctx.register_skill("hermes", Path(__file__).parent / "skills" / "hermes" / "SKILL.md", "How to use your own tools well.")
