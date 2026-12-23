"""MQTT rules: which topics they cover, when they fire, what they store."""

import pytest

from plugins.platforms.mqtt.rules import (
    AGENT_RUNS_PER_HOUR, Gate, Message, RuleError, check_filter, decode_payload, matching, parse_rule, render_text, topic_matches,
)
from plugins.platforms.mqtt.settings import parse_broker, rules_from


def rule(**kw):
    return parse_rule({"id": "r", "topic": "home/+/temp", "prompt": "say it", **kw})


@pytest.mark.parametrize(
    ("pattern", "topic", "expected"),
    [
        ("home/door", "home/door", True),
        ("home/door", "home/door/x", False),
        ("home/+/temp", "home/hall/temp", True),
        ("home/+/temp", "home/a/b/temp", False),
        ("home/+", "home", False),
        ("home/#", "home", True),
        ("home/#", "home/a/b", True),
        ("#", "any/thing", True),
        ("#", "$SYS/uptime", False),
        ("+/uptime", "$SYS/uptime", False),
        ("$SYS/#", "$SYS/uptime", True),
    ],
)
def test_topic_matching_follows_the_mqtt_spec(pattern, topic, expected):
    assert topic_matches(pattern, topic) is expected


@pytest.mark.parametrize("topic", ["", "  ", "a#", "a/#/b", "a+/b", "a\nb"])
def test_bad_filters_are_refused(topic):
    with pytest.raises(RuleError):
        check_filter(topic)


@pytest.mark.parametrize(
    "data",
    [
        {"topic": "a"},  # an agent without a prompt
        {"topic": "a", "action": "script"},
        {"topic": "a", "action": "message"},
        {"topic": "a", "action": "shell", "prompt": "x"},
        {"topic": "a", "prompt": "x", "cooldown": "soon"},
        {"topic": "a", "prompt": "x", "all_tools": "no"},  # a truthy string must not widen the tools
        {"topic": "a", "prompt": "x", "id": "../x"},
        "text",
    ],
)
def test_rules_that_cannot_work_are_refused(data):
    with pytest.raises(RuleError):
        parse_rule(data)


def test_hand_written_rules_keep_a_stable_id_and_bad_ones_are_reported():
    extra = {"rules": [{"topic": "a", "prompt": "x"}, {"topic": "a#b", "prompt": "x"}, {"topic": "c", "prompt": "x"}]}
    first, problems = rules_from(extra)
    assert [r.id for r in first] == [r.id for r in rules_from(extra)[0]] == ["rule-1", "rule-3"]
    assert len(problems) == 1 and "Rule 2" in problems[0]


def test_disabled_rules_do_not_match():
    assert matching([rule(enabled=False), rule(id="on")], "home/x/temp") == [rule(id="on")]


def test_text_takes_fields_of_a_json_message():
    message = Message("home/w", '{"state": "done", "data": {"list": [1, {"n": "два"}]}, "ok": true}')
    assert render_text("{topic}: {state} {data.list.1.n} {ok}", message) == "home/w: done два true"
    assert render_text("{typo} {data.list.9}", message) == "{typo} {data.list.9}"
    assert render_text("{value}°", Message("t", "21.5")) == "21.5°"


def test_a_message_cannot_smuggle_in_placeholders():
    assert render_text("{state}", Message("t", '{"state": "{secret}", "secret": "x"}')) == "{secret}"


@pytest.mark.parametrize("payload", [b"\xff\xfe", b"a\x00b", b"x" * (64 * 1024 + 1)])
def test_only_reasonable_text_is_read(payload):
    with pytest.raises(RuleError):
        decode_payload(payload)


def test_gate_retained_unchanged_and_cooldown():
    gate = Gate()
    plain = rule(action="message", text="x", only_changes=True)
    assert gate.skip_reason(plain, Message("t", "1", retained=True), 0) == "retained"
    # The retained value counts as known: the same one arriving again is no change.
    assert gate.skip_reason(plain, Message("t", "1"), 1) == "unchanged"
    assert gate.skip_reason(plain, Message("t", "2"), 2) is None
    assert gate.skip_reason(plain, Message("other", "2"), 3) is None  # remembered per topic

    slow = rule(id="slow", action="message", text="x", cooldown=10)
    assert [gate.skip_reason(slow, Message("t", "1"), t) for t in (0, 9, 10)] == [None, "cooldown", None]


def test_agent_runs_are_capped_per_hour_but_scripts_are_not():
    gate, agent, script = Gate(), rule(), rule(id="s", action="script", script="x.py")
    fired = [gate.skip_reason(agent, Message("t", str(i)), i) for i in range(AGENT_RUNS_PER_HOUR + 1)]
    assert fired == [None] * AGENT_RUNS_PER_HOUR + ["limit"]
    assert gate.skip_reason(agent, Message("t", "later"), 3601) is None
    assert {gate.skip_reason(script, Message("t", str(i)), i) for i in range(200)} == {None}


def test_broker_addresses():
    plain = parse_broker("192.168.1.10")
    assert (plain.host, plain.port, plain.tls) == ("192.168.1.10", 1883, False)
    tls = parse_broker("mqtts://me:p%40ss@broker.example.com")
    assert (tls.port, tls.tls, tls.username, tls.password) == (8883, True, "me", "p@ss")
    assert "p@ss" not in repr(tls)
    assert parse_broker("wss://h/path").path == "/path"
    for bad in ("", "http://h", "mqtt://", "mqtt://h:port"):
        with pytest.raises(RuleError):
            parse_broker(bad)
