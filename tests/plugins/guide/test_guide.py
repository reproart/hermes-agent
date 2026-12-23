"""The model's manual (plugins/guide): there when all skills are off, and true to the tools and the app."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
import yaml

REPO = Path(__file__).resolve().parents[3]
SKILL = REPO / "plugins" / "guide" / "skills" / "hermes" / "SKILL.md"


def cells(heading):
    table = SKILL.read_text(encoding="utf-8").split(f"## {heading}")[1].split("\n## ")[0]
    rows = [line.strip("| ").split(" | ") for line in table.splitlines() if line.startswith("|")]
    return rows[2:]


def test_it_opens_in_a_fresh_installation_where_all_skills_are_off(monkeypatch):
    from agent.prompt_builder import HERMES_AGENT_HELP_GUIDANCE, HERMES_AGENT_HELP_GUIDANCE_NO_SKILL
    from hermes_cli.plugins import discover_plugins
    from tools import skills_tool

    monkeypatch.setattr(skills_tool, "_is_skill_disabled", lambda *_args, **_kwargs: True)
    discover_plugins()
    for told in (HERMES_AGENT_HELP_GUIDANCE, HERMES_AGENT_HELP_GUIDANCE_NO_SKILL):
        (name,) = re.findall(r"skill_view\(name='(guide:[^']+)'\)", told)
        opened = json.loads(skills_tool.skill_view(name))
        assert opened["success"] and "Shared notes" in opened["content"]


def test_the_tools_it_recommends_exist():
    from hermes_cli.plugins import discover_plugins
    from model_tools import discover_builtin_tools
    from tools.registry import registry

    discover_builtin_tools()
    discover_plugins()
    named = {name for row in cells("Quick Reference") for name in re.findall(r"`([a-z]+(?:_[a-z]+)*)`", row[1])}
    assert len(named) > 8
    # Some are registered on a Mac only; their plugins say so everywhere.
    promised = {tool for file in (REPO / "plugins").rglob("plugin.yaml") for tool in yaml.safe_load(file.read_text(encoding="utf-8")).get("provides_tools") or []}
    assert not {name for name in named - promised if registry.get_entry(name) is None}


@pytest.mark.parametrize("column, language", [(1, "en"), (2, "ru")])
def test_the_places_it_names_exist_in_the_app(column, language):
    words = (REPO / "apps/desktop/src/i18n" / f"{language}.ts").read_text(encoding="utf-8")
    places = [step for row in cells("What only the user can do") for step in row[column].split(" → ")]
    assert len(places) > 15
    assert not [place for place in places if f"'{place}'" not in words]


def test_it_stays_short():
    """It is read whole, in the middle of a chat."""
    text = SKILL.read_text(encoding="utf-8")
    assert len(text) < 10_000
    assert len(re.search(r'^description: "(.*)"$', text, re.M)[1]) <= 60
