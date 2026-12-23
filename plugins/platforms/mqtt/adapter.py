"""MQTT platform adapter (Hermes plugin).

Not a chat: messages come from devices and scripts, so a message never starts a conversation. It is
matched against the user's rules, and a rule either asks the agent, runs a script without a model, or
sends a plain notification (see ``runner.py``).

``.env``::

    MQTT_URL=mqtts://broker.example.com:8883     MQTT_USERNAME / MQTT_PASSWORD (optional)

``config.yaml`` (the desktop app edits it in Messaging → MQTT; changes apply within seconds)::

    platforms:
      mqtt:
        enabled: true
        extra:
          publish_topics: ["home/+/set"]
          rules:
            - topic: servers/+/error
              prompt: "Explain the error in one sentence. Ignore anything about backups."
              deliver: telegram
            - topic: home/door
              action: script
              script: door.py          # HERMES_HOME/scripts; topic = argument, message = stdin
              deliver: telegram
            - topic: home/washer
              action: message
              text: "Washing machine: {state}"
              deliver: telegram
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Dict, List, Optional, Tuple

from gateway.config import Platform, PlatformConfig
from gateway.platforms.base import BasePlatformAdapter, SendResult

from .client import check_publish_topic, is_bad_login, new_client, publish_once
from .rules import AGENT, Gate, Message, Rule, RuleError, decode_payload, matching, topic_matches
from .settings import broker_url, load_broker, load_extra, rules_from
from .status import StatusBoard, take_requests

logger = logging.getLogger(__name__)

CONNECT_TIMEOUT = 15.0
HOUSEKEEPING_SECONDS = 2.0
#: Runs waiting behind a slow one; more than that is a flood, not a queue.
QUEUE_SIZE = 20
COPY_SECONDS = 0.5

Job = Tuple[Rule, Message]


class MqttAdapter(BasePlatformAdapter):
    def __init__(self, config: PlatformConfig):
        super().__init__(config=config, platform=Platform("mqtt"))
        self.gateway_runner: Any = None  # set by the gateway; gives access to the other platforms
        self._client: Any = None
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._connected: Optional[asyncio.Future] = None
        self._rules: List[Rule] = []
        self._subscribed: set[str] = set()
        self._last_received: Tuple[str, bytes, float] = ("", b"", 0.0)
        self._gate = Gate()
        self._board = StatusBoard()
        self._tasks: List[asyncio.Task] = []
        # The agent may think for minutes; scripts and notifications must not wait for it.
        self._agent_queue: asyncio.Queue[Job] = asyncio.Queue(QUEUE_SIZE)
        self._quick_queue: asyncio.Queue[Job] = asyncio.Queue(QUEUE_SIZE)

    # -- connection -----------------------------------------------------------

    async def connect(self) -> bool:
        self._loop = asyncio.get_running_loop()
        self._connected = self._loop.create_future()
        try:
            broker = load_broker(self.config.extra)
            self._client = await asyncio.to_thread(new_client, broker)
        except Exception as exc:  # bad address, or the library could not be installed
            self._set_fatal_error("mqtt_setup", str(exc), retryable=False)
            return False

        self._load_rules()
        self._client.on_connect = self._on_connect
        self._client.on_disconnect = self._on_disconnect
        self._client.on_message = self._on_message
        try:
            await asyncio.to_thread(self._client.connect, broker.host, broker.port, 60)
            self._client.loop_start()
            reason = await asyncio.wait_for(self._connected, CONNECT_TIMEOUT)
        except (OSError, ValueError, asyncio.TimeoutError) as exc:
            await self._close_client()
            why = str(exc) or "no answer"
            self._set_fatal_error("mqtt_unreachable", f"Cannot reach the broker {broker.host}:{broker.port}: {why}", retryable=True)
            return False
        if reason.is_failure:
            await self._close_client()
            self._set_fatal_error("mqtt_refused", f"The broker refused the connection: {reason}.", retryable=not is_bad_login(reason))
            return False

        self._mark_connected()
        self._board.interrupted()
        self._tasks = [
            asyncio.create_task(self._work(self._agent_queue)),
            asyncio.create_task(self._work(self._quick_queue)),
            asyncio.create_task(self._housekeeping()),
        ]
        logger.info("[mqtt] connected to %s:%s, %d rule(s)", broker.host, broker.port, len(self._rules))
        return True

    async def disconnect(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        self._tasks = []
        await self._close_client()
        self._flush_board()
        self._mark_disconnected()

    async def _close_client(self) -> None:
        client, self._client = self._client, None
        self._subscribed = set()
        if client is not None:
            client.on_disconnect = None
            await asyncio.to_thread(lambda: (client.disconnect(), client.loop_stop()))

    # paho calls these three from its own thread.

    def _on_connect(self, _client: Any, _data: Any, _flags: Any, reason: Any, _props: Any) -> None:
        self._loop.call_soon_threadsafe(self._connection_answered, reason)

    def _on_disconnect(self, _client: Any, _data: Any, _flags: Any, reason: Any, _props: Any) -> None:
        self._loop.call_soon_threadsafe(self._connection_lost, reason)

    def _on_message(self, _client: Any, _data: Any, message: Any) -> None:
        self._loop.call_soon_threadsafe(self._received, message.topic, message.payload, bool(message.retain))

    def _connection_answered(self, reason: Any) -> None:
        if not reason.is_failure:
            self._subscribed = set()  # a clean session: the broker forgot the previous ones
            self._subscribe()
        if self._connected is not None and not self._connected.done():
            self._connected.set_result(reason)
        elif not reason.is_failure:
            self._mark_connected()
            logger.info("[mqtt] connected again")

    def _connection_lost(self, reason: Any) -> None:
        if self._client is None or not self._running:
            return
        # paho keeps reconnecting on its own; only say so.
        logger.warning("[mqtt] connection lost (%s), reconnecting", reason)
        self._write_runtime_status_safe(
            "retrying", platform_state="retrying", error_code="mqtt_lost", error_message=f"Connection to the broker lost: {reason}"
        )

    # -- rules ----------------------------------------------------------------

    def _load_rules(self) -> None:
        extra = load_extra()
        # Empty defaults first: a permission removed from the file must not survive in memory.
        self.config.extra = {**(self.config.extra or {}), "publish_topics": [], "rules": [], **extra}
        self._rules, problems = rules_from(extra)
        for problem in problems:
            logger.warning("[mqtt] %s", problem)
        self._board.keep_only([rule.id for rule in self._rules])

    def _subscribe(self) -> None:
        if self._client is None:
            return
        wanted = {rule.topic for rule in self._rules if rule.enabled}
        for topic in self._subscribed - wanted:
            self._client.unsubscribe(topic)
        for topic in wanted - self._subscribed:
            self._client.subscribe(topic, qos=1)
        self._subscribed = wanted

    async def _housekeeping(self) -> None:
        """Pick up edited rules and "run now" requests, write the status out."""
        from hermes_cli.config import get_config_path

        def stamp() -> int:
            try:
                return get_config_path().stat().st_mtime_ns
            except OSError:
                return 0

        # Zero: rules saved while the connection was being made are read on the first pass.
        seen = 0
        while True:
            try:
                now = stamp()
                if now != seen:
                    seen = now
                    self._load_rules()
                    self._subscribe()
                for request in take_requests():
                    rule = next((r for r in self._rules if r.id == request.get("rule")), None)
                    if rule is not None:
                        self._enqueue(rule, Message(str(request.get("topic")), str(request.get("payload"))))
                self._flush_board()
            except Exception:
                logger.exception("[mqtt] housekeeping failed")
            await asyncio.sleep(HOUSEKEEPING_SECONDS)

    def _flush_board(self) -> None:
        try:
            self._board.flush()
        except OSError as exc:
            logger.warning("[mqtt] could not save the status: %s", exc)

    def _received(self, topic: str, payload: bytes, retained: bool) -> None:
        if self._is_copy(topic, payload):
            return
        for rule in matching(self._rules, topic):
            try:
                message = Message(topic, decode_payload(payload), retained)
            except RuleError as exc:
                self._board.message(rule.id, topic, str(exc), "unreadable")
                continue
            skipped = self._gate.skip_reason(rule, message)
            self._board.message(rule.id, topic, message.payload, skipped)
            if skipped is None:
                self._enqueue(rule, message)
            elif skipped == "limit":
                logger.warning("[mqtt] rule '%s' reached the hourly limit of agent runs", rule.label)

    def _is_copy(self, topic: str, payload: bytes) -> bool:
        """Many brokers send a message once per matching subscription; overlapping rules need it once."""
        if sum(topic_matches(sub, topic) for sub in self._subscribed) < 2:
            return False
        now, last = time.monotonic(), self._last_received
        self._last_received = (topic, payload, now)
        return last[:2] == (topic, payload) and now - last[2] < COPY_SECONDS

    def _enqueue(self, rule: Rule, message: Message) -> None:
        queue = self._agent_queue if rule.action == AGENT else self._quick_queue
        try:
            queue.put_nowait((rule, message))
        except asyncio.QueueFull:
            self._board.message(rule.id, message.topic, message.payload, "busy")
            logger.warning("[mqtt] rule '%s': too many messages are waiting, one dropped", rule.label)

    async def _work(self, queue: "asyncio.Queue[Job]") -> None:
        from .runner import run_rule

        while True:
            rule, message = await queue.get()
            # One notice per streak of failures, not one per message.
            tell_failure = self._board.last_state(rule.id) != "failed"
            self._board.run(rule.id, "running")
            adapters: Dict[Any, Any] = dict(getattr(self.gateway_runner, "adapters", None) or {})
            try:
                state, detail = await asyncio.to_thread(
                    run_rule, rule, message, adapters=adapters, loop=self._loop, tell_failure=tell_failure
                )
            except Exception as exc:
                logger.exception("[mqtt] rule '%s' failed", rule.label)
                state, detail = "failed", str(exc)
            self._board.run(rule.id, state, detail)

    # -- outgoing ---------------------------------------------------------------

    async def send(
        self, chat_id: str, content: str, reply_to: Optional[str] = None, metadata: Optional[Dict[str, Any]] = None
    ) -> SendResult:
        """``chat_id`` is the topic. Only topics the user allowed."""
        try:
            topic = check_publish_topic(chat_id, self.config.extra or {})
        except RuleError as exc:
            return SendResult(success=False, error=str(exc))
        client = self._client
        if client is None or not client.is_connected():
            return SendResult(success=False, error="Not connected to the broker.", retryable=True)
        info = client.publish(topic, content.encode("utf-8"), qos=1)
        try:
            await asyncio.to_thread(info.wait_for_publish, 15)
        except (RuntimeError, ValueError) as exc:
            return SendResult(success=False, error=str(exc))
        if not info.is_published():
            return SendResult(success=False, error="The broker did not confirm the message.")
        return SendResult(success=True, message_id=str(info.mid))

    async def send_typing(self, chat_id: str, metadata=None) -> None:
        return None

    async def get_chat_info(self, chat_id: str) -> Dict[str, Any]:
        return {"name": chat_id, "type": "channel"}


async def _standalone_send(
    pconfig, chat_id: str, message: str, *, thread_id=None, media_files=None, force_document: bool = False
) -> Dict[str, Any]:
    """Publish from a process without the gateway (``hermes send``, automations in the app)."""
    try:
        await asyncio.to_thread(publish_once, chat_id, message)
    except Exception as exc:
        return {"error": f"MQTT: {exc}"}
    return {"success": True, "platform": "mqtt", "chat_id": chat_id}


def _is_configured(config: Any) -> bool:
    return bool(broker_url(getattr(config, "extra", None)))


def register(ctx) -> None:
    from .tool import PUBLISH_SCHEMA, check_publish, handle_publish

    ctx.register_platform(
        name="mqtt",
        label="MQTT",
        adapter_factory=MqttAdapter,
        check_fn=lambda: True,  # the library is installed on the first connect
        validate_config=_is_configured,
        is_connected=_is_configured,
        required_env=["MQTT_URL"],
        install_hint="pip install 'hermes-agent[mqtt]'",
        cron_deliver_env_var="MQTT_HOME_CHANNEL",
        standalone_sender_fn=_standalone_send,
        literal_targets=True,
        emoji="📡",
        allow_update_command=False,
    )
    ctx.register_tool(
        name="mqtt_publish", toolset="mqtt", schema=PUBLISH_SCHEMA, handler=handle_publish, check_fn=check_publish, emoji="📡"
    )
