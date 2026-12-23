---
sidebar_position: 22
title: "MQTT"
description: "React to messages from devices, scripts and servers over MQTT, and publish back"
---

# MQTT

Hermes connects to your MQTT broker and waits for messages. A **rule** ties a topic to what should happen when one arrives. MQTT is not a chat here: a message never starts a conversation.

## Setup

Set the broker address (and login, if it needs one) on the desktop app's **Messaging → MQTT** page or in `~/.hermes/.env`, then restart the gateway:

```bash
MQTT_URL=mqtts://broker.example.com:8883   # or mqtt://, ws://, wss://
MQTT_USERNAME=hermes
MQTT_PASSWORD=secret
```

The client library is installed on the first connection. For a private certificate authority, set `platforms.mqtt.extra.ca_file` in `config.yaml`.

## Rules

Edit them on the same page, or in `config.yaml` (picked up within seconds, no restart):

```yaml
platforms:
  mqtt:
    enabled: true
    extra:
      publish_topics: ["home/+/set"]
      rules:
        - topic: servers/+/error
          prompt: "Explain the error in one sentence. Stay silent about backups."
          deliver: telegram
        - topic: home/door
          action: script
          script: door.py
          deliver: telegram
        - topic: home/washer
          action: message
          text: "Washing machine: {state}"
          deliver: telegram
```

| Action | What runs |
|--------|-----------|
| `agent` (default) | The agent reads the message and follows `prompt`. An optional `script` runs first: its output replaces the message, and no output means the agent does not start. |
| `script` | A `.py` or `.sh` file from `~/.hermes/scripts`, without a model. The topic is its argument, the message its standard input. What it prints is delivered; printing nothing delivers nothing. |
| `message` | `text` with `{value}` (the whole message), `{topic}`, and fields of a JSON message such as `{state}` or `{data.temp}`. |

| Option | Meaning |
|--------|---------|
| `deliver` | Same as for [cron jobs](/user-guide/features/cron): `telegram`, `telegram:<chat>`, `mqtt:<topic>`, or `local` (default, nothing is sent). |
| `cooldown` | Seconds to ignore further messages after a run. |
| `only_changes` | Ignore a message equal to the previous one on that topic. |
| `all_tools` | Give the agent every tool cron jobs have. By default it only has web search and `mqtt_publish`, because anyone who can write to the topic can write to the agent. |
| `enabled` | `false` pauses the rule. |

## Publishing

Hermes may publish only to topics matching `publish_topics`; the list is empty by default. Allowed topics can be reached by the agent (the `mqtt_publish` tool), by rules and cron jobs (`deliver: mqtt:<topic>`), and from a shell:

```bash
hermes send --to mqtt:home/fan/set ON
```

A topic that starts a rule cannot be published to, since that would make a loop.

## Limits

- Messages the broker had retained are ignored on connect. Messages sent while Hermes is not running are not collected.
- Each agent rule runs at most 30 times an hour. One agent run at a time; 20 more may wait.
- Text messages up to 64 KB. Binary payloads are ignored.
- A failing rule reports once, not for every message.
