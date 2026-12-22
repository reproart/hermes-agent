"""The text handed to the agent by a cron digest: new items, compact, bounded."""

from __future__ import annotations

import time
from typing import Any, Dict, List, Tuple

MAX_ITEM_CHARS = 500
DEFAULT_LIMIT = 40
DEFAULT_MAX_CHARS = 12000


def _day(ts: float) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(ts))


def format_digest(items: List[Dict[str, Any]], *, total_pending: int, max_chars: int = DEFAULT_MAX_CHARS) -> Tuple[str, List[int]]:
    """``(markdown, ids of the items that made it in)``, grouped by feed group and feed. The text is
    empty when there is nothing new, so a cron job that uses it as its pre-run script skips the model
    call entirely. Items cut by ``max_chars`` are not in the ids and stay pending for the next digest."""
    if not items:
        return "", []
    groups: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    for item in items:
        groups.setdefault(item.get("group_name") or "", {}).setdefault(item.get("feed_title") or "Feed", []).append(item)

    lines: List[str] = [f"# New in your feeds ({total_pending} new)", ""]
    used = sum(len(line) + 1 for line in lines)
    shown_ids: List[int] = []
    truncated = False
    for group in sorted(groups, key=str.lower):
        header = f"## {group}" if group else None
        for feed_title, feed_items in sorted(groups[group].items(), key=lambda kv: kv[0].lower()):
            block = [f"### {feed_title}" if not header else f"### {group} / {feed_title}"]
            for item in feed_items:
                summary = (item.get("summary") or "").replace("\n", " ").strip()
                if len(summary) > MAX_ITEM_CHARS:
                    summary = summary[: MAX_ITEM_CHARS - 1].rstrip() + "…"
                entry = f"- **{item['title']}** ({_day(item['published'])})"
                if item.get("url"):
                    entry += f"\n  {item['url']}"
                if summary:
                    entry += f"\n  {summary}"
                block.append(entry)
            text = "\n".join(block) + "\n"
            if used + len(text) > max_chars and shown_ids:
                truncated = True
                break
            lines.append(text)
            used += len(text)
            shown_ids.extend(i["id"] for i in feed_items)
        if truncated:
            break
    if total_pending > len(shown_ids):
        lines.append(f"_(more items are waiting: {total_pending - len(shown_ids)} not shown; the next digest continues with them)_")
    return "\n".join(lines).rstrip() + "\n", shown_ids
