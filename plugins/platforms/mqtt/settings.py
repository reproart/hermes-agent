"""Where the MQTT settings live: the broker in ``.env``, rules and allowed topics in ``config.yaml``."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import unquote, urlsplit

from .rules import Rule, RuleError, check_filter, parse_rule

logger = logging.getLogger(__name__)

_SCHEMES = {"mqtt": (1883, False, "tcp"), "mqtts": (8883, True, "tcp"), "ws": (80, False, "websockets"), "wss": (443, True, "websockets")}
_ALIASES = {"tcp": "mqtt", "ssl": "mqtts", "tls": "mqtts"}


@dataclass(frozen=True)
class Broker:
    host: str
    port: int
    tls: bool = False
    transport: str = "tcp"
    path: str = "/mqtt"
    username: str = ""
    password: str = field(default="", repr=False)
    #: A private certificate authority (config.yaml ``extra.ca_file``).
    ca_file: str = ""


def parse_broker(url: str, *, username: str = "", password: str = "", ca_file: str = "") -> Broker:
    url = (url or "").strip()
    if not url:
        raise RuleError("The broker address is not set.")
    parts = urlsplit(url if "://" in url else f"mqtt://{url}")
    scheme = _ALIASES.get(parts.scheme.lower(), parts.scheme.lower())
    if scheme not in _SCHEMES:
        raise RuleError(f"Unknown address type '{parts.scheme}': use mqtt://, mqtts://, ws:// or wss://.")
    default_port, tls, transport = _SCHEMES[scheme]
    try:
        port = parts.port or default_port
    except ValueError:
        raise RuleError("The broker port is not a valid number.") from None
    if not parts.hostname:
        raise RuleError("The broker address has no host name.")
    return Broker(
        host=parts.hostname,
        port=port,
        tls=tls,
        transport=transport,
        path=parts.path if parts.path not in ("", "/") else "/mqtt",
        username=(username or unquote(parts.username or "")).strip(),
        password=password or unquote(parts.password or ""),
        ca_file=ca_file,
    )


def broker_url(extra: Optional[Dict[str, Any]] = None) -> str:
    return (os.getenv("MQTT_URL", "") or str((extra or {}).get("url") or "")).strip()


def load_broker(extra: Optional[Dict[str, Any]] = None) -> Broker:
    return parse_broker(
        broker_url(extra),
        username=os.getenv("MQTT_USERNAME", ""),
        password=os.getenv("MQTT_PASSWORD", ""),
        ca_file=str((extra or {}).get("ca_file") or ""),
    )


def load_extra() -> Dict[str, Any]:
    """``platforms.mqtt.extra`` as it is on disk now."""
    from hermes_cli.config import load_config

    node: Any = load_config()
    for key in ("platforms", "mqtt", "extra"):
        node = node.get(key) if isinstance(node, dict) else None
    return node if isinstance(node, dict) else {}


def rules_from(extra: Dict[str, Any]) -> Tuple[List[Rule], List[str]]:
    """The usable rules, and what is wrong with the others (hand-edited config)."""
    rules: List[Rule] = []
    problems: List[str] = []
    entries = extra.get("rules")
    for i, entry in enumerate(entries if isinstance(entries, list) else [], 1):
        try:
            rule = parse_rule(entry)
            if any(rule.id == other.id for other in rules):
                raise RuleError(f"The id '{rule.id}' is used twice.")
            if not (isinstance(entry, dict) and entry.get("id")):
                rule.id = f"rule-{i}"  # stable between reloads, unlike a random one
            rules.append(rule)
        except RuleError as exc:
            problems.append(f"Rule {i}: {exc}")
    return rules, problems


def publish_topics_from(extra: Dict[str, Any]) -> List[str]:
    topics = []
    entries = extra.get("publish_topics")
    for entry in entries if isinstance(entries, list) else []:
        try:
            topics.append(check_filter(entry))
        except RuleError as exc:
            logger.warning("mqtt: ignoring allowed topic %r: %s", entry, exc)
    return topics


def save_extra(key: str, value: Any) -> None:
    """Write one key of ``platforms.mqtt.extra``, keeping the user's comments in config.yaml."""
    from hermes_cli.config import get_config_path
    from utils import atomic_roundtrip_yaml_update

    atomic_roundtrip_yaml_update(get_config_path(), f"platforms.mqtt.extra.{key}", value)
