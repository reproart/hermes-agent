"""The system prompt names disabled toolsets so the model can offer to enable them.

Contract: only enabled toolsets ship schemas, so a disabled toolset is
invisible to the model. ``build_disabled_toolsets_hint`` names them (cheaply)
and says how to inspect/enable one — but stays silent whenever suggesting
that would be wrong (no terminal, subagents, narrowed toolsets, headless
platforms, nothing disabled).
"""

from types import SimpleNamespace

import pytest
import yaml

from agent.system_prompt import build_disabled_toolsets_hint


def _agent(**overrides):
    base = dict(
        valid_tool_names={"terminal", "read_file"},
        platform="cli",
        enabled_toolsets=None,
        _delegate_depth=0,
    )
    base.update(overrides)
    return SimpleNamespace(**base)


@pytest.fixture
def configure(tmp_path, monkeypatch):
    """Write config.yaml enabling exactly ``toolsets`` for the given platform."""
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.delenv("HERMES_KANBAN_TASK", raising=False)

    def _write(toolsets, platform="cli"):
        (tmp_path / "config.yaml").write_text(
            yaml.safe_dump({"platform_toolsets": {platform: list(toolsets)}})
        )

    return _write


def test_names_disabled_toolsets_and_how_to_enable(configure):
    configure(["terminal", "file"])
    hint = build_disabled_toolsets_hint(_agent())
    assert "web" in hint  # a toolset that is off
    assert "hermes tools list" in hint and "hermes tools enable" in hint
    # Enabled toolsets must not be listed as disabled.
    listed = hint.split(":", 1)[1].split(".", 1)[0]
    names = {n.strip() for n in listed.split(",")}
    assert "terminal" not in names and "file" not in names


def test_silent_without_terminal_tool(configure):
    configure(["file"])
    assert build_disabled_toolsets_hint(_agent(valid_tool_names={"read_file"})) == ""


def test_silent_for_subagents(configure):
    configure(["terminal"])
    assert build_disabled_toolsets_hint(_agent(_delegate_depth=1)) == ""


def test_silent_for_kanban_workers(configure, monkeypatch):
    configure(["terminal"])
    monkeypatch.setenv("HERMES_KANBAN_TASK", "t_123")
    assert build_disabled_toolsets_hint(_agent()) == ""


def test_silent_when_toolsets_were_narrowed_on_purpose(configure):
    configure(["terminal", "file", "web"])
    # e.g. `hermes chat --toolsets terminal`: fewer loaded than configured.
    assert build_disabled_toolsets_hint(_agent(enabled_toolsets=["terminal"])) == ""


@pytest.mark.parametrize("platform", ["cron", "webhook", "api_server"])
def test_silent_on_headless_platforms(configure, platform):
    configure(["terminal"], platform=platform)
    assert build_disabled_toolsets_hint(_agent(platform=platform)) == ""


def test_silent_when_nothing_is_disabled(configure):
    from hermes_cli.tools_config import _get_effective_configurable_toolsets

    configure([k for k, _l, _d in _get_effective_configurable_toolsets()])
    assert build_disabled_toolsets_hint(_agent()) == ""


def test_hint_is_deterministic(configure):
    """Prompt-cache invariant: same config -> byte-identical hint."""
    configure(["terminal"])
    assert build_disabled_toolsets_hint(_agent()) == build_disabled_toolsets_hint(_agent())


def test_tools_list_describes_toolsets_and_explains_enabling(capsys):
    from hermes_cli.tools_config import (
        CONFIGURABLE_TOOLSETS,
        _print_tools_list,
        _toolset_allowed_for_platform,
    )

    _print_tools_list({"terminal"}, {}, "cli")
    out = capsys.readouterr().out
    # Every built-in toolset's description is shown, not just its label.
    for key, _label, desc in CONFIGURABLE_TOOLSETS:
        if desc and _toolset_allowed_for_platform(key, "cli"):
            assert desc in out, f"description of {key!r} missing from `tools list`"
    assert "hermes tools enable" in out
    assert "new session" in out
