"""The bundled ia-writer skill meets the skill authoring standards.

A prose-only skill: what can go wrong is the frontmatter (the listing shows
the description every turn), the section order, naming a shell utility where
a native tool exists, or drifting from the iCloud container ids it documents.
"""

from __future__ import annotations

import re
from pathlib import Path

from agent.skill_utils import parse_frontmatter

SKILL = Path(__file__).resolve().parents[2] / "skills" / "note-taking" / "ia-writer" / "SKILL.md"

SECTIONS = [
    "# iA Writer Skill",
    "## When to Use",
    "## Prerequisites",
    "## How to Run",
    "## Quick Reference",
    "## Procedure",
    "## Pitfalls",
    "## Verification",
]


def _load():
    return parse_frontmatter(SKILL.read_text(encoding="utf-8"))


def test_frontmatter_is_complete_and_the_description_is_short():
    meta, _ = _load()

    assert meta["name"] == "ia-writer"
    description = meta["description"]
    assert len(description) <= 60 and description.endswith(".")
    assert meta.get("author") and meta.get("version") and meta.get("license")


def test_sections_follow_the_modern_order():
    _, body = _load()

    positions = [body.index(heading) for heading in SECTIONS]

    assert positions == sorted(positions), "sections out of order"


def test_prose_points_at_native_tools_not_wrapped_shell_utilities():
    _, body = _load()
    prose = re.sub(r"```.*?```", "", body, flags=re.S)  # code samples may use the shell

    for tool in ("read_file", "write_file", "search_files", "patch", "terminal"):
        assert f"`{tool}`" in prose or f"`{tool}" in prose, f"{tool} not referenced"
    # grep/cat/sed/find are already wrapped by native tools.
    assert not re.search(r"`(?:grep|cat|sed|awk|find|head|tail)\b", prose)


def test_documents_both_icloud_containers_and_the_no_tilde_rule():
    _, body = _load()

    assert "27N4MQEA55~pro~writer" in body
    assert "74ZAFF46HB~jp~informationarchitects~Writer" in body
    # The pitfall that makes file tools fail silently on a "~/…" path.
    assert "do not expand `~`" in body
