"""The paho client: how to build one, and a one-shot publish for processes without the gateway."""

from __future__ import annotations

import ssl
import threading
import uuid
from typing import Any, Dict, Optional

from .rules import RuleError, topic_matches
from .settings import Broker, load_broker, load_extra, publish_topics_from, rules_from

FEATURE = "platform.mqtt"
_BAD_LOGIN = ("Bad user name or password", "Not authorized")


def new_client(broker: Broker) -> Any:
    """An unconnected client. The id is random: a fixed one would make two Hermes throw each other out."""
    from tools.lazy_deps import ensure

    ensure(FEATURE, prompt=False)
    from paho.mqtt import client as paho

    client = paho.Client(
        paho.CallbackAPIVersion.VERSION2, client_id=f"hermes-{uuid.uuid4().hex[:12]}", transport=broker.transport
    )
    if broker.username:
        client.username_pw_set(broker.username, broker.password or None)
    if broker.tls:
        client.tls_set_context(ssl.create_default_context(cafile=broker.ca_file or None))
    if broker.transport == "websockets":
        client.ws_set_options(path=broker.path)
    client.reconnect_delay_set(min_delay=1, max_delay=60)
    return client


def is_bad_login(reason: Any) -> bool:
    return str(reason) in _BAD_LOGIN


def check_publish_topic(topic: str, extra: Dict[str, Any]) -> str:
    """The topic if Hermes may publish there; raises :class:`RuleError` with the reason otherwise."""
    topic = str(topic or "").strip()
    if not topic or "+" in topic or "#" in topic or any(ord(ch) < 32 for ch in topic):
        raise RuleError("Name one exact topic, without '+' or '#'.")
    if not any(topic_matches(allowed, topic) for allowed in publish_topics_from(extra)):
        raise RuleError(f"Publishing to '{topic}' is not allowed. The user can allow it in Messaging → MQTT.")
    # Otherwise a rule could answer into a topic that starts a rule again, forever.
    for rule in rules_from(extra)[0]:
        if rule.enabled and topic_matches(rule.topic, topic):
            raise RuleError(f"'{topic}' starts the rule '{rule.label}', so publishing there would make a loop.")
    return topic


def publish_once(topic: str, payload: str, *, retain: bool = False, timeout: float = 15.0, extra: Optional[Dict[str, Any]] = None) -> None:
    """Connect, publish with a confirmation from the broker, disconnect. Blocking."""
    extra = load_extra() if extra is None else extra
    topic = check_publish_topic(topic, extra)
    broker = load_broker(extra)
    client = new_client(broker)
    answered = threading.Event()
    refused: list = []

    def on_connect(_client: Any, _data: Any, _flags: Any, reason: Any, _props: Any) -> None:
        if reason.is_failure:
            refused.append(str(reason))
        answered.set()

    client.on_connect = on_connect
    try:
        client.connect(broker.host, broker.port, keepalive=30)
        client.loop_start()
        if not answered.wait(timeout):
            raise RuleError("The broker did not answer.")
        if refused:
            raise RuleError(f"The broker refused the connection: {refused[0]}.")
        info = client.publish(topic, payload.encode("utf-8"), qos=1, retain=retain)
        info.wait_for_publish(timeout)
        if not info.is_published():
            raise RuleError("The broker did not confirm the message.")
    except OSError as exc:
        raise RuleError(f"Cannot reach the broker {broker.host}:{broker.port}: {exc}") from exc
    finally:
        client.disconnect()
        client.loop_stop()
