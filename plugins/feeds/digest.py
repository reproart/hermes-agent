"""The text handed to the agent by a cron digest: new items, compact, bounded."""

from __future__ import annotations

import time
from typing import Any, Dict, List, Tuple

MAX_ITEM_CHARS = 500
DEFAULT_LIMIT = 40
DEFAULT_MAX_CHARS = 12000


def _day(ts: float) -> str:
    return time.strftime("%Y-%m-%d", time.localtime(ts))


def format_digest(
    items: List[Dict[str, Any]], *, total_pending: int, max_chars: int = DEFAULT_MAX_CHARS, skipped: int = 0
) -> Tuple[str, List[int]]:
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
    if skipped:
        lines.append(f"_({skipped} other new {'item was' if skipped == 1 else 'items were'} not close to the reader's interests and left out.)_")
    return "\n".join(lines).rstrip() + "\n", shown_ids


MAX_CANDIDATES = 500


def select_items(store, *, group: str = "", limit: int = DEFAULT_LIMIT, by_interests: bool = True, threshold: float = 0.25, model=None):
    """Pick the items for a digest.

    Returns ``(chosen, kept_total, skipped_ids)``. With interests set and the local model installed,
    pending items are ranked by relevance and those under *threshold* are skipped (reported in
    ``skipped_ids`` so the caller can file them as delivered: they stay readable on the Feeds page).
    Otherwise it is simply the newest *limit* items and nothing is skipped.
    """
    from . import interests as interests_mod

    pending = store.pending_items(limit=MAX_CANDIDATES, group=group)
    topics = interests_mod.get_interests(store) if by_interests else ""
    ranked = interests_mod.rank_items(pending, topics, model=model, store=store) if topics else None
    if ranked is None:
        return pending[: max(1, limit)], store.pending_count(group), []
    kept = [item for item in ranked if item["relevance"] >= threshold]
    skipped = [item["id"] for item in ranked if item["relevance"] < threshold]
    return kept[: max(1, limit)], len(kept), skipped
