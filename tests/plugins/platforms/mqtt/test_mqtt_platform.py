"""MQTT adapter, runner, tool and app API, without a broker (the paho client is replaced)."""

import asyncio
import json

import pytest
import yaml
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gateway.config import PlatformConfig
from hermes_constants import get_hermes_home
from plugins.platforms.mqtt import client as mqtt_client
from plugins.platforms.mqtt import runner, status, tool
from plugins.platforms.mqtt.adapter import MqttAdapter
from plugins.platforms.mqtt.dashboard.plugin_api import router
from plugins.platforms.mqtt.rules import Message, RuleError, parse_rule


def write_config(rules=(), publish_topics=(), text=""):
    data = {"platforms": {"mqtt": {"enabled": True, "extra": {"rules": list(rules), "publish_topics": list(publish_topics)}}}}
    (get_hermes_home() / "config.yaml").write_text(text + yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")


def add_script(name, body):
    folder = get_hermes_home() / "scripts"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(body, encoding="utf-8")


@pytest.fixture
def sent(monkeypatch):
    """What automations' delivery was asked to send."""
    from cron import scheduler

    calls = []
    monkeypatch.setattr(scheduler, "_deliver_result", lambda job, content, **_kw: calls.append((job["deliver"], content)))
    return calls


# -- runner -------------------------------------------------------------------


def test_notification_needs_no_model(sent, monkeypatch):
    from cron import scheduler

    monkeypatch.setattr(scheduler, "run_job", lambda *_a, **_k: pytest.fail("must not run a job"))
    rule = parse_rule({"topic": "t", "action": "message", "text": "Washer: {state}", "deliver": "telegram"})
    assert runner.run_rule(rule, Message("t", '{"state": "done"}')) == ("delivered", "Washer: done")
    assert sent == [("telegram", "Washer: done")]


def test_script_gets_topic_and_message_and_may_stay_silent(sent):
    add_script("door.py", "import sys\nv = sys.stdin.read()\nif v != 'closed': print(sys.argv[1], '→', v)\n")
    rule = parse_rule({"topic": "home/#", "action": "script", "script": "door.py", "deliver": "telegram"})
    assert runner.run_rule(rule, Message("home/door", "открыта; $(rm x)"))[0] == "delivered"
    assert sent == [("telegram", "home/door → открыта; $(rm x)")]
    assert runner.run_rule(rule, Message("home/door", "closed")) == ("silent", "")
    assert len(sent) == 1


def test_failure_is_told_once_per_streak(sent):
    add_script("bad.py", "raise SystemExit('boom')\n")
    rule = parse_rule({"topic": "t", "action": "script", "script": "bad.py", "deliver": "telegram"})
    state, detail = runner.run_rule(rule, Message("t", "1"))
    assert state == "failed" and "boom" in detail and "boom" in sent[0][1]
    runner.run_rule(rule, Message("t", "1"), tell_failure=False)
    assert len(sent) == 1


def test_past_the_daily_limit_an_agent_rule_waits_and_says_so_once(sent, monkeypatch):
    from cron import budget

    monkeypatch.setattr(budget, "daily_limit", lambda: 1.0)
    monkeypatch.setattr(budget, "usage_by_source", lambda *_: [{"cost": 2.0, "kind": "automation", "unpriced_runs": 0}])
    rule = parse_rule({"topic": "t", "prompt": "do", "label": "Leak", "deliver": "telegram"})
    state, detail = runner.run_rule(rule, Message("t", "1"))
    assert state == "paused" and "$2.00" in detail
    runner.run_rule(rule, Message("t", "2"))
    assert sent == [("telegram", detail)]


def test_agent_rule_has_safe_tools_unless_the_user_widened_it():
    base = {"topic": "t", "prompt": "do"}
    job = runner.build_job(parse_rule(base), Message("t", "x"))
    assert set(job["enabled_toolsets"]) == {"web", "mqtt"}
    assert "enabled_toolsets" not in runner.build_job(parse_rule({**base, "all_tools": True}), Message("t", "x"))


# -- publishing ---------------------------------------------------------------


def test_publishing_only_to_allowed_topics_that_start_no_rule():
    extra = {"publish_topics": ["home/+/set", "loop/#"], "rules": [{"topic": "loop/in", "prompt": "x"}]}
    assert mqtt_client.check_publish_topic(" home/fan/set ", extra) == "home/fan/set"
    for topic in ("home/fan", "home/+/set", "", "loop/in"):
        with pytest.raises(RuleError):
            mqtt_client.check_publish_topic(topic, extra)
    with pytest.raises(RuleError):
        mqtt_client.check_publish_topic("anything", {})


def test_tool_exists_only_with_a_broker_and_an_allowed_topic(monkeypatch):
    write_config()
    monkeypatch.setenv("MQTT_URL", "mqtt://h")
    assert tool.check_publish() is False
    write_config(publish_topics=["a/set"])
    assert tool.check_publish() is True
    monkeypatch.delenv("MQTT_URL")
    assert tool.check_publish() is False


def test_tool_names_the_allowed_topics_when_it_refuses():
    write_config(publish_topics=["a/set"])
    assert "a/set" in json.loads(tool.handle_publish({"topic": "b", "payload": "1"}))["error"]


# -- adapter --------------------------------------------------------------------


class FakeClient:
    def __init__(self):
        self.subscribed, self.published = set(), []

    def subscribe(self, topic, qos=0):
        self.subscribed.add(topic)

    def unsubscribe(self, topic):
        self.subscribed.discard(topic)

    def is_connected(self):
        return True


def make_adapter(rules, publish_topics=()):
    write_config(rules, publish_topics)
    adapter = MqttAdapter(PlatformConfig(enabled=True))
    adapter._client = FakeClient()
    adapter._load_rules()
    adapter._subscribe()
    return adapter


def test_edited_rules_change_subscriptions_and_take_permissions_back():
    adapter = make_adapter([{"id": "a", "topic": "a", "prompt": "x"}], ["out"])
    assert adapter._client.subscribed == {"a"}
    (get_hermes_home() / "config.yaml").write_text(
        yaml.safe_dump({"platforms": {"mqtt": {"extra": {"rules": [{"id": "b", "topic": "b", "prompt": "x"}]}}}}), encoding="utf-8"
    )
    adapter._load_rules()
    adapter._subscribe()
    assert adapter._client.subscribed == {"b"}
    result = asyncio.run(adapter.send("out", "x"))
    assert not result.success and "not allowed" in result.error


def test_messages_are_queued_by_kind_and_a_flood_is_dropped():
    adapter = make_adapter([{"id": "ai", "topic": "t", "prompt": "x"}, {"id": "note", "topic": "t", "action": "message", "text": "x"}])
    for i in range(50):
        adapter._received("t", str(i).encode(), False)
    assert adapter._agent_queue.full() and adapter._quick_queue.full()
    assert adapter._board._rules["note"]["last_message"]["skipped"] == "busy"


def test_a_copy_for_an_overlapping_subscription_runs_rules_once():
    adapter = make_adapter([
        {"id": "a", "topic": "h/+", "action": "message", "text": "x"},
        {"id": "b", "topic": "+/x", "action": "message", "text": "x"},
    ])
    adapter._received("h/x", b"1", False)
    adapter._received("h/x", b"1", False)  # the broker's second copy
    assert adapter._quick_queue.qsize() == 2
    adapter._received("h/y", b"1", False)
    adapter._received("h/y", b"1", False)  # one subscription: really sent twice
    assert adapter._quick_queue.qsize() == 4


def test_status_survives_a_restart_and_reports_interrupted_runs():
    board = status.StatusBoard()
    board.run("a", "running")
    board.flush()
    again = status.StatusBoard()
    again.interrupted()
    assert again.last_state("a") == "failed"


# -- API for the app --------------------------------------------------------------


@pytest.fixture
def api():
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def test_rules_are_edited_in_config_and_comments_stay(api):
    write_config([{"topic": "old", "prompt": "x"}], text="# mine\n")
    created = api.post("/rules", json={"topic": "new", "action": "message", "text": "x"}).json()
    assert api.put("/rules/rule-1", json={"enabled": False}).json()["enabled"] is False
    rules = {r["topic"]: r for r in api.get("/rules").json()["rules"]}
    assert rules["old"]["enabled"] is False and rules["new"]["id"] == created["id"]
    assert api.delete("/rules/rule-1").status_code == 200
    assert [r["topic"] for r in api.get("/rules").json()["rules"]] == ["new"]
    assert "# mine" in (get_hermes_home() / "config.yaml").read_text(encoding="utf-8")
    assert api.put("/rules/nope", json={}).status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {"topic": "a#", "prompt": "x"},
        {"topic": "a", "action": "script", "script": "../../etc/x.py"},
        {"topic": "a/#", "prompt": "x", "deliver": "telegram,mqtt:a/b"},
    ],
)
def test_rules_that_would_fail_or_loop_are_refused(api, body):
    assert api.post("/rules", json=body).status_code == 400
    assert api.get("/rules").json()["rules"] == []


def test_try_leaves_a_request_for_the_gateway(api):
    write_config([{"id": "a", "topic": "t", "prompt": "x"}])
    assert api.post("/rules/a/run", json={"topic": "t", "payload": "1"}).status_code == 200
    taken = status.take_requests()
    assert [(r["rule"], r["topic"], r["payload"]) for r in taken] == [("a", "t", "1")]
    assert status.take_requests() == []


# -- wiring -------------------------------------------------------------------------


def test_topics_are_literal_targets_and_the_switch_wins_over_credentials(monkeypatch):
    from gateway.config import Platform, load_gateway_config
    from tools.send_message_tool import _parse_target_ref

    assert _parse_target_ref("mqtt", "home/fan/set") == ("home/fan/set", None, True)
    monkeypatch.setenv("MQTT_URL", "mqtt://h")
    path = get_hermes_home() / "config.yaml"
    path.write_text("platforms: {mqtt: {enabled: false}}\n", encoding="utf-8")
    assert load_gateway_config().platforms[Platform("mqtt")].enabled is False
    path.write_text("{}\n", encoding="utf-8")
    assert load_gateway_config().platforms[Platform("mqtt")].enabled is True
