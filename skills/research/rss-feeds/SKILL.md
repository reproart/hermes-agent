---
name: rss-feeds
description: Follow a list of RSS/Atom feeds and send digests.
version: 1.0.0
author: Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [RSS, Atom, Feeds, Digest, Cron]
    category: research
    related_skills: [blogwatcher]
---

# RSS Feeds Skill

Keeps a list of RSS/Atom feeds per profile and turns them into digests. Everything goes through
`hermes feeds ...` with the `terminal` tool, so the model gains no new tool. It does not scrape pages
without a feed and does not read the full article behind a link (use `web_extract` for that).

## When to Use

- "Follow this site / add this feed", "import my OPML", "what's new in my feeds?"
- A morning or periodic digest of many sources, delivered to a chat.
- Reading or saving one item from the list.

## Prerequisites

Nothing to install. Feeds on local or private addresses are refused unless `feeds.allow_private_hosts`
is true in `config.yaml`. Settings (`timeout_seconds`, `max_items_per_feed`, `retention_days`) live under `feeds:`.

## How to Run

When the profile has feeds, the `feeds` tool is available. Use it FIRST to answer questions about the user's
feeds: `action=search` (by meaning and words, several topics separated by commas) finds items already stored,
`action=read` gives one item's full text (fetching the original page once if needed), `list` shows the feeds,
`refresh` fetches new items only when the user asks for the latest. Do not re-download feeds or search the web
for what is stored. For "everything about X": search, read the best matches, answer with their links.

Managing the list (add, import, schedule) is done with the `terminal` tool.

Use the `terminal` tool. Add `--json` where offered when you need to parse the output.

```bash
hermes feeds add https://example.com --group News   # a site address or a feed address
hermes feeds import subscriptions.opml              # many at once; folders become groups
hermes feeds list                                   # ids, unread, new, last check, errors
hermes feeds scan                                   # fetch everything, file new items
hermes feeds items --unread --days 2 --group News   # what to read
hermes feeds show 42                                # one item in full (marks it read)
hermes feeds read --all --group News                # mark read
hermes feeds export out.opml
```

## Quick Reference

| Goal | Command |
|---|---|
| Rename / regroup | `hermes feeds edit <id> --title "..." --group "..."` |
| Remove | `hermes feeds remove <id>` |
| New items for a digest | `hermes feeds digest --scan [--group G] [--limit 40]` |
| Look without consuming | `hermes feeds digest --peek` |
| Scheduled digest | `hermes feeds schedule "0 8 * * *" --deliver telegram` |
| What I care about | `hermes feeds interests "topic one" "topic two"` (needs `hermes semantic install`) |
| Best matches first | `hermes feeds items --unread --for-me` |

## Procedure

1. **Add.** Pass the address the user gave; `add` finds the feed link on a normal web page. A new feed
   is a baseline: its existing items are not reported, only later ones.
2. **Digest on a schedule.** `hermes feeds schedule "<cron or every 6h>" --deliver <target>` creates a
   cron job whose pre-run script prints only new items. When there are none, nothing is printed and the
   model is not called, so quiet days cost nothing. Group-specific digests: `--group News --name "News digest"`.
3. **Digest on request.** Run `hermes feeds digest --scan`, then summarize: group by topic, one or two
   lines per item, keep each link, drop duplicates and noise. Mention how many items were left out.
4. **Go deeper.** For one item, `hermes feeds show <id>` gives the feed's own text; if that is only a
   teaser, fetch the link with `web_extract`. To keep it, save it as a Markdown note in the notes folder.

## Pitfalls

- `digest` marks what it printed as delivered; use `--peek` to preview. With interests set (and the local model installed) it also drops items below `feeds.interest_threshold`; `--all` skips that.
- The first `scan` of a new feed reports `0 new` on purpose.
- A feed that keeps failing shows `!` in `list`; HTML pages, 404s and blocked hosts are reported, not retried forever.
- Per-feed items are pruned after `retention_days`; undelivered items are never pruned.

## Verification

`hermes feeds list` shows the feed with a recent "checked" time and no `!`; `hermes feeds scan` ends
with `N new items.`; `hermes cron list` shows the digest job.
