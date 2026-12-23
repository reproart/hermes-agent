"""Carry out one rule for one message, with the machinery automations already use.

An agent rule is an automation started by a message instead of the clock: same agent, same script
folder, same delivery targets. Blocking: the adapter calls it from a worker thread.
"""

from __future__ import annotations

import logging
import re
import uuid
from typing import Any, Dict, Tuple

from .rules import AGENT, MESSAGE, SCRIPT, Message, Rule, render_text

logger = logging.getLogger(__name__)

#: What an agent rule gets unless it asks for all tools. The message may come from anyone who can
#: write to the topic, so nothing here reaches files or the shell.
SAFE_TOOLSETS = ["web", "mqtt"]


def build_job(rule: Rule, message: Message) -> Dict[str, Any]:
    job: Dict[str, Any] = {
        "id": f"mqtt-{rule.id}-{uuid.uuid4().hex[:6]}",
        "name": rule.label,
        "deliver": rule.deliver,
        "event": {"source": message.topic, "text": message.payload},
    }
    if rule.script and rule.action != MESSAGE:
        job["script"] = rule.script
    if rule.action == SCRIPT:
        job["no_agent"] = True
    if rule.action == AGENT:
        job["prompt"] = rule.prompt
        if not rule.all_tools:
            job["enabled_toolsets"] = list(SAFE_TOOLSETS)
    return job


def _short(error: str) -> str:
    text = re.sub(r"\s+", " ", error[:2000]).strip()
    return text if len(text) <= 300 else text[:299] + "…"


def run_rule(rule: Rule, message: Message, *, adapters=None, loop=None, tell_failure: bool = True) -> Tuple[str, str]:
    """Returns ``(state, detail)`` for the status board: delivered, saved, silent, paused or failed."""
    from cron import budget, scheduler

    job = build_job(rule, message)
    if rule.action == MESSAGE:
        success, response, error = True, render_text(rule.text, message), None
    else:
        try:
            success, _doc, response, error = scheduler.run_job(job)
        except budget.BudgetReached as reached:
            text = reached.text(rule.label)
            if budget.first_notice_today():
                scheduler.deliver_run(job, True, text, None, adapters=adapters, loop=loop)
            return "paused", text
        if success and not response.strip():
            success, error = False, "The model returned an empty answer."

    if not success:
        reason = _short(error or "unknown error")
        logger.warning("mqtt: rule '%s' failed: %s", rule.label, reason)
        if tell_failure:
            scheduler.deliver_run(job, True, f"⚠️ MQTT «{rule.label}»: {reason}", None, adapters=adapters, loop=loop)
        return "failed", reason

    delivery_error, silent = scheduler.deliver_run(job, True, response, None, adapters=adapters, loop=loop)
    if delivery_error:
        return "failed", _short(delivery_error)
    if silent:
        return "silent", ""
    return ("saved" if rule.deliver == "local" else "delivered"), response.strip()
