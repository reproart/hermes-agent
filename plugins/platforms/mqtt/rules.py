"""What a rule is, which topics it covers and when a message may fire it. No I/O here."""

from __future__ import annotations

import json
import re
import time
import uuid
from collections import deque
from dataclasses import asdict, dataclass, field
from typing import Any, Deque, Dict, List, Optional

AGENT, SCRIPT, MESSAGE = "agent", "script", "message"
ACTIONS = (AGENT, SCRIPT, MESSAGE)

MAX_TOPIC_BYTES = 65535
MAX_PAYLOAD_BYTES = 64 * 1024
#: A broken sensor must not empty the user's account: agent runs per rule and hour.
AGENT_RUNS_PER_HOUR = 30


class RuleError(ValueError):
    """The rule cannot work as written; the message is shown to the user."""


@dataclass
class Rule:
    topic: str
    action: str = AGENT
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:8])
    name: str = ""
    enabled: bool = True
    #: What the agent should do with the message (``agent``).
    prompt: str = ""
    #: A file in HERMES_HOME/scripts: the whole job (``script``) or a filter before the agent.
    script: str = ""
    #: Notification text with ``{value}``, ``{topic}`` and JSON fields (``message``).
    text: str = ""
    #: Same syntax as automations: ``telegram``, ``telegram:<chat>``, ``mqtt:<topic>``, ``local``.
    deliver: str = "local"
    #: At least this many seconds between two runs; messages in between are dropped.
    cooldown: int = 0
    #: Ignore a message equal to the previous one on the same topic.
    only_changes: bool = False
    #: Give the agent every tool automations have, not only web search and publishing.
    all_tools: bool = False

    @property
    def label(self) -> str:
        return self.name or self.topic

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def check_filter(topic: str) -> str:
    """A valid subscription filter (``+`` and ``#`` allowed), stripped."""
    topic = str(topic or "").strip()
    if not topic:
        raise RuleError("The topic is empty.")
    if len(topic.encode("utf-8")) > MAX_TOPIC_BYTES or any(ord(ch) < 32 for ch in topic):
        raise RuleError("The topic is too long or contains control characters.")
    levels = topic.split("/")
    for i, level in enumerate(levels):
        if "#" in level and (level != "#" or i != len(levels) - 1):
            raise RuleError("'#' may only be the whole last level of a topic, e.g. home/#.")
        if "+" in level and level != "+":
            raise RuleError("'+' must be a whole level of a topic, e.g. home/+/temperature.")
    return topic


def topic_matches(pattern: str, topic: str) -> bool:
    """MQTT filter matching (spec 4.7): a leading wildcard does not cover ``$SYS`` topics."""
    if topic.startswith("$") and pattern[:1] in ("+", "#"):
        return False
    want, have = pattern.split("/"), topic.split("/")
    for i, level in enumerate(want):
        if level == "#":
            return True
        if i >= len(have) or (level != "+" and level != have[i]):
            return False
    return len(want) == len(have)


def parse_rule(data: Any) -> Rule:
    """A checked rule from config or the app; raises :class:`RuleError`."""
    if not isinstance(data, dict):
        raise RuleError("A rule must be a mapping.")
    known = {k: v for k, v in data.items() if k in Rule.__dataclass_fields__ and v is not None}
    for key in ("id", "name", "prompt", "script", "text", "deliver"):
        if key in known:
            known[key] = str(known[key]).strip()
    for key in ("enabled", "only_changes", "all_tools"):
        if key in known and not isinstance(known[key], bool):
            raise RuleError(f"'{key}' must be true or false.")
    try:
        known["cooldown"] = max(0, int(known.get("cooldown") or 0))
    except (TypeError, ValueError):
        raise RuleError("The pause must be a number of seconds.") from None
    known["topic"] = check_filter(known.get("topic", ""))
    if not known.get("id"):
        known.pop("id", None)
    elif not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", known["id"]):
        raise RuleError("A rule id may only contain letters, digits, '-' and '_'.")
    rule = Rule(**known)
    rule.deliver = rule.deliver or "local"
    if rule.action not in ACTIONS:
        raise RuleError(f"Unknown action '{rule.action}'.")
    required = {AGENT: ("prompt", "a prompt"), SCRIPT: ("script", "a script"), MESSAGE: ("text", "a text")}
    attr, what = required[rule.action]
    if not getattr(rule, attr):
        raise RuleError(f"The rule needs {what}.")
    return rule


@dataclass(frozen=True)
class Message:
    topic: str
    payload: str
    retained: bool = False


def decode_payload(payload: bytes) -> str:
    """Text of a message; raises :class:`RuleError` for binary or oversized ones."""
    if len(payload) > MAX_PAYLOAD_BYTES:
        raise RuleError("The message is larger than 64 KB.")
    try:
        text = payload.decode("utf-8")
    except UnicodeDecodeError:
        raise RuleError("The message is not text.") from None
    if "\x00" in text:
        raise RuleError("The message is not text.")
    return text.strip()


def _plain(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)


def render_text(template: str, message: Message) -> str:
    """Fill ``{topic}``, ``{value}`` (the whole message) and ``{field.sub.0}`` of a JSON message.

    An unknown field stays as written, so a typo is visible in the notification.
    """
    try:
        data = json.loads(message.payload)
    except ValueError:
        data = None

    def lookup(match: "re.Match[str]") -> str:
        key = match.group(1)
        value: Any = data
        for part in key.split("."):
            if isinstance(value, dict) and part in value:
                value = value[part]
            elif isinstance(value, list) and part.isdigit() and int(part) < len(value):
                value = value[int(part)]
            else:
                return {"topic": message.topic, "value": message.payload}.get(key, match.group(0))
        return _plain(value)

    return re.sub(r"\{([^{}\s]+)\}", lookup, template)


class Gate:
    """Decides whether a message fires its rule. Remembers only this run of the gateway."""

    def __init__(self) -> None:
        self._last_payload: Dict[tuple, str] = {}
        self._last_fired: Dict[str, float] = {}
        self._agent_runs: Dict[str, Deque[float]] = {}

    def skip_reason(self, rule: Rule, message: Message, now: Optional[float] = None) -> Optional[str]:
        """None when the rule must run, otherwise why it does not."""
        now = time.monotonic() if now is None else now
        previous = self._last_payload.get((rule.id, message.topic))
        if len(self._last_payload) > 5000:
            self._last_payload.clear()
        self._last_payload[(rule.id, message.topic)] = message.payload
        if message.retained:
            # The broker replays its stored message on every connect: old news, not an event.
            return "retained"
        if rule.only_changes and previous == message.payload:
            return "unchanged"
        fired = self._last_fired.get(rule.id)
        if rule.cooldown and fired is not None and now - fired < rule.cooldown:
            return "cooldown"
        if rule.action == AGENT:
            runs = self._agent_runs.setdefault(rule.id, deque())
            while runs and now - runs[0] >= 3600:
                runs.popleft()
            if len(runs) >= AGENT_RUNS_PER_HOUR:
                return "limit"
            runs.append(now)
        self._last_fired[rule.id] = now
        return None


def matching(rules: List[Rule], topic: str) -> List[Rule]:
    return [rule for rule in rules if rule.enabled and topic_matches(rule.topic, topic)]
