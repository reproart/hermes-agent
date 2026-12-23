"""MQTT rules — HTTP API for the desktop app. Mounted at /api/plugins/mqtt/.

Edits ``platforms.mqtt.extra`` in config.yaml; the running gateway notices within seconds. Behind the
dashboard's session token like every plugin route.
"""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from hermes_constants import display_hermes_home, get_hermes_home
from plugins.platforms.mqtt import settings
from plugins.platforms.mqtt.rules import Rule, RuleError, check_filter, parse_rule, topic_matches
from plugins.platforms.mqtt.status import read_status, request_run

router = APIRouter()


class TopicsBody(BaseModel):
    topics: List[str] = Field(max_length=200)


class RunBody(BaseModel):
    topic: str = Field(min_length=1, max_length=1000)
    payload: str = Field(max_length=64 * 1024)


def _bad(exc: RuleError) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


def _entries() -> List[Any]:
    entries = settings.load_extra().get("rules")
    return list(entries) if isinstance(entries, list) else []


def _index(entries: List[Any], rule_id: str) -> int:
    """Position of a rule in the config, counting hand-written ones without an id."""
    for i, entry in enumerate(entries):
        if isinstance(entry, dict) and str(entry.get("id") or f"rule-{i + 1}") == rule_id:
            return i
    raise HTTPException(status_code=404, detail="The rule no longer exists.")


def _checked(body: Dict[str, Any]) -> Rule:
    try:
        rule = parse_rule(body)
        for target in rule.deliver.split(","):
            platform, _, topic = target.strip().partition(":")
            if platform.lower() == "mqtt" and topic and topic_matches(rule.topic, topic):
                raise RuleError("The rule would publish into its own topic and start itself again.")
    except RuleError as exc:
        raise _bad(exc) from exc
    if rule.script and rule.script not in _scripts():
        raise HTTPException(status_code=400, detail=f"There is no script '{rule.script}' in {display_hermes_home()}/scripts.")
    return rule


def _scripts() -> List[str]:
    folder = get_hermes_home() / "scripts"
    if not folder.is_dir():
        return []
    return sorted(p.name for p in folder.iterdir() if p.is_file() and p.suffix.lower() in {".py", ".sh", ".bash"})


@router.get("/rules")
def get_rules():
    extra = settings.load_extra()
    rules, problems = settings.rules_from(extra)
    status = read_status()
    return {
        "problems": problems,
        "publish_topics": settings.publish_topics_from(extra),
        "rules": [{**rule.to_dict(), "status": status.get(rule.id) or {}} for rule in rules],
        "scripts": _scripts(),
        "scripts_dir": f"{display_hermes_home()}/scripts",
    }


@router.post("/rules")
def create_rule(body: Dict[str, Any]):
    rule = _checked({**body, "id": None})
    settings.save_extra("rules", [*_entries(), rule.to_dict()])
    return rule.to_dict()


@router.put("/rules/{rule_id}")
def update_rule(rule_id: str, body: Dict[str, Any]):
    entries = _entries()
    i = _index(entries, rule_id)
    rule = _checked({**entries[i], **body, "id": rule_id})
    entries[i] = rule.to_dict()
    settings.save_extra("rules", entries)
    return rule.to_dict()


@router.delete("/rules/{rule_id}")
def delete_rule(rule_id: str):
    entries = _entries()
    del entries[_index(entries, rule_id)]
    settings.save_extra("rules", entries)
    return {"ok": True}


@router.post("/rules/{rule_id}/run")
def run_rule_now(rule_id: str, body: RunBody):
    """Have the gateway handle this message as if it had just arrived (result shows up in the status)."""
    _index(_entries(), rule_id)
    request_run(rule_id, body.topic, body.payload)
    return {"ok": True}


@router.put("/publish-topics")
def set_publish_topics(body: TopicsBody):
    try:
        topics = list(dict.fromkeys(check_filter(topic) for topic in body.topics))
    except RuleError as exc:
        raise _bad(exc) from exc
    settings.save_extra("publish_topics", topics)
    return {"publish_topics": topics}
