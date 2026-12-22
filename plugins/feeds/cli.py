"""``hermes feeds`` — manage the list, scan, read, and build digests."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, Optional

from . import digest as digest_mod
from .fetch import FetchError
from .opml import build_opml
from .parser import FeedParseError
from .scan import scan_feeds, settings
from .service import add_feed_by_address, ensure_article, import_opml
from .store import FeedNotFound, FeedStore

SCRIPT_NAME = "feeds_digest.py"
DEFAULT_PROMPT = (
    "Above are new items from my RSS feeds. Pick what is actually worth my attention and write a short digest "
    "in my language: group by topic, one or two lines per item, keep the link. Skip duplicates and noise. "
    "If nothing is worth reading, say so in one line."
)


def register_cli(subparser) -> None:
    sub = subparser.add_subparsers(dest="feeds_command")

    p = sub.add_parser("add", help="Add a feed (a feed address, or a site address to discover it)")
    p.add_argument("url")
    p.add_argument("--title", default="")
    p.add_argument("--group", default="")

    sub.add_parser("list", help="The feeds, with unread/pending counts").add_argument("--group", default="")
    sub.add_parser("remove", help="Remove a feed and its items").add_argument("feed", help="id, address or title")

    p = sub.add_parser("edit", help="Rename a feed or move it to a group")
    p.add_argument("feed")
    p.add_argument("--title")
    p.add_argument("--group")

    p = sub.add_parser("import", help="Import feeds from an OPML file")
    p.add_argument("file")
    p.add_argument("--group", default="", help="Group for feeds the file does not file in a folder")
    p = sub.add_parser("export", help="Write the list as OPML")
    p.add_argument("file", nargs="?", default="-", help="Output file (default: stdout)")

    p = sub.add_parser("scan", help="Fetch the feeds and file new items")
    p.add_argument("feed", nargs="*", help="Only these feeds (id, address or title)")
    p.add_argument("--json", action="store_true")

    p = sub.add_parser("items", help="Show items")
    p.add_argument("--unread", action="store_true")
    p.add_argument("--feed")
    p.add_argument("--group", default="")
    p.add_argument("--days", type=float, help="Only items published in the last N days")
    p.add_argument("--for-me", action="store_true", help="Best matches for your interests first (with a relevance score)")
    p.add_argument("--limit", type=int, default=30)
    p.add_argument("--json", action="store_true")

    p = sub.add_parser("show", help="One item in full")
    p.add_argument("id", type=int)
    p.add_argument("--json", action="store_true")

    p = sub.add_parser("read", help="Mark items read (ids), or --all (optionally of one feed/group)")
    p.add_argument("ids", nargs="*", type=int)
    p.add_argument("--all", action="store_true")
    p.add_argument("--feed")
    p.add_argument("--group", default="")

    p = sub.add_parser("digest", help="Print the new items not yet in a digest (for cron), then mark them delivered")
    p.add_argument("--scan", action="store_true", help="Fetch the feeds first")
    p.add_argument("--limit", type=int, default=digest_mod.DEFAULT_LIMIT)
    p.add_argument("--max-chars", type=int, default=digest_mod.DEFAULT_MAX_CHARS)
    p.add_argument("--group", default="")
    p.add_argument("--peek", action="store_true", help="Do not mark the items delivered")
    p.add_argument("--all", action="store_true", help="Ignore the interests: newest items first")

    p = sub.add_parser("interests", help="What you want to read about (one topic per line); needs `hermes semantic install`")
    p.add_argument("topics", nargs="*", help="Topics (each argument is one topic)")
    p.add_argument("--clear", action="store_true", help="Forget the interests")

    p = sub.add_parser("schedule", help="Create the cron job that sends a digest")
    p.add_argument("schedule", help='e.g. "0 8 * * *", "every 6h"')
    p.add_argument("--deliver", default="origin", help='Where to send it: origin, local, telegram, …')
    p.add_argument("--group", default="", help="Only this feed group")
    p.add_argument("--name", default="Feeds digest")
    p.add_argument("--prompt", default=DEFAULT_PROMPT)
    p.add_argument("--limit", type=int, default=digest_mod.DEFAULT_LIMIT)

    subparser.set_defaults(func=feeds_command)


# -- helpers -------------------------------------------------------------------------------------

def _ago(ts: Optional[float]) -> str:
    if not ts:
        return "never"
    seconds = max(0, time.time() - ts)
    for limit, unit, size in ((90, "s", 1), (5400, "m", 60), (129600, "h", 3600)):
        if seconds < limit:
            return f"{int(seconds // size)}{unit} ago"
    return f"{int(seconds // 86400)}d ago"


def _short(text: str, width: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= width else text[: width - 1] + "…"


def _emit(data: Any) -> None:
    print(json.dumps(data, ensure_ascii=False, indent=2))


def _interests(args, store: FeedStore, config: Dict[str, Any]) -> int:
    from . import interests as interests_mod

    if args.clear:
        interests_mod.set_interests(store, "")
        print("Interests cleared.")
        return 0
    if args.topics:
        saved = interests_mod.set_interests(store, "\n".join(args.topics))
        print(f"Saved {len(saved.splitlines())} topics.")
    else:
        saved = interests_mod.get_interests(store)
        print(saved or "No interests set. Example: hermes feeds interests \"small language models\" \"Rust async\"")
    if saved and not interests_mod.model_installed():
        print("Note: they take effect once the local model is installed: hermes semantic install", file=sys.stderr)
    elif saved:
        print(f"Digests keep items scoring at least {config['interest_threshold']} (feeds.interest_threshold).")
    return 0


def _since(days: Optional[float]) -> Optional[float]:
    return time.time() - days * 86400 if days else None


def _feed_id(store: FeedStore, ref: Optional[str]) -> Optional[int]:
    return store.find_feed(ref)["id"] if ref else None


def feeds_script_source(digest_args: str = "", project_root: str = "") -> str:
    """The cron pre-run script: scan, then print the digest (nothing at all when nothing is new)."""
    return f'''#!/usr/bin/env python3
"""Cron pre-run script written by `hermes feeds schedule`. Prints the new feed items; prints nothing
(so the agent is not called) when there are none."""
import os, shlex, subprocess, sys

ROOT = {project_root!r}  # where Hermes is installed; cron runs scripts from their own folder
args = shlex.split({digest_args!r})
cmd = [sys.executable, "-m", "hermes_cli.main", "feeds", "digest", "--scan", *args]
done = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=240, cwd=ROOT if os.path.isdir(ROOT) else None)
sys.stdout.write(done.stdout)
if done.returncode != 0:
    sys.stderr.write(done.stderr[-2000:])
    sys.exit(done.returncode)
'''


# -- commands ------------------------------------------------------------------------------------

def feeds_command(args) -> int:
    command = getattr(args, "feeds_command", None) or "list"
    store = FeedStore()
    try:
        return _run(command, args, store)
    except FeedNotFound as exc:
        print(str(exc.args[0]), file=sys.stderr)
        return 1
    finally:
        store.close()


def _run(command: str, args, store: FeedStore) -> int:
    config = settings()

    if command == "add":
        try:
            feed = add_feed_by_address(store, args.url, config, title=args.title, group=args.group)
        except (FetchError, FeedParseError) as exc:
            print(f"Cannot add {args.url}: {exc}", file=sys.stderr)
            return 1
        print(("Added" if feed["created"] else "Already in the list") + f": [{feed['id']}] {feed['title'] or feed['url']}")
        if feed["discovered_from"]:
            print(f"  (feed found at {feed['url']})")
        return 0

    if command == "list":
        feeds = store.list_feeds(getattr(args, "group", ""))
        if not feeds:
            print("No feeds yet. Add one: hermes feeds add <address>   or   hermes feeds import file.opml")
            return 0
        current = None
        for feed in feeds:
            if feed["group_name"] != current:
                current = feed["group_name"]
                print(f"\n## {current or '(no group)'}")
            flag = f"  ! {_short(feed['error'], 60)}" if feed["error"] else ""
            print(f"[{feed['id']:>3}] {_short(feed['title'] or feed['url'], 48):<48} unread {feed['unread']:>3}  new {feed['pending']:>3}  checked {_ago(feed['last_checked'])}{flag}")
        return 0

    if command == "remove":
        feed = store.remove_feed(args.feed)
        print(f"Removed: {feed['title'] or feed['url']}")
        return 0

    if command == "edit":
        if args.title is None and args.group is None:
            print("Nothing to change: give --title and/or --group.", file=sys.stderr)
            return 1
        feed = store.update_feed(args.feed, title=args.title, group=args.group)
        print(f"Updated: [{feed['id']}] {feed['title'] or feed['url']} ({feed['group_name'] or 'no group'})")
        return 0

    if command == "import":
        path = Path(args.file).expanduser()
        try:
            counts = import_opml(store, path.read_bytes(), args.group)
        except (OSError, ValueError) as exc:
            print(f"Cannot import {path}: {exc}", file=sys.stderr)
            return 1
        added, skipped, rejected = counts["added"], counts["skipped"], counts["rejected"]
        print(f"Imported {added} feeds ({skipped} already there, {rejected} skipped: not http/https). Fetch them with: hermes feeds scan")
        return 0

    if command == "export":
        text = build_opml([{"url": f["url"], "title": f["title"], "group": f["group_name"], "site_url": f["site_url"]} for f in store.list_feeds()])
        if args.file == "-":
            sys.stdout.write(text)
        else:
            Path(args.file).expanduser().write_text(text, encoding="utf-8")
            print(f"Wrote {args.file}")
        return 0

    if command == "scan":
        report = scan_feeds(store, args.feed or None, config=config)
        if args.json:
            _emit({"new": report.new_total, "feeds": [vars(f) for f in report.feeds]})
        else:
            if not report.feeds:
                print("No feeds to scan.")
            for f in report.feeds:
                detail = f"{f.new} new" if f.status == "ok" else ("unchanged" if f.status == "not_modified" else f"ERROR {f.error}")
                print(f"  {_short(f.title, 50):<50} {detail}")
            print(f"{report.new_total} new items.")
        return 0 if not report.feeds or len(report.errors) < len(report.feeds) else 2

    if command == "items":
        items = store.list_items(unread=args.unread, limit=max(args.limit, 300) if args.for_me else args.limit, feed=_feed_id(store, args.feed), group=args.group, since=_since(args.days))
        if args.for_me:
            from . import interests as interests_mod

            ranked = interests_mod.rank_items(items, interests_mod.get_interests(store), store=store)
            if ranked is None:
                print("No interests set, or the local model is not installed (hermes semantic install); showing newest first.", file=sys.stderr)
            else:
                items = ranked[: args.limit]
        if args.json:
            _emit([{k: v for k, v in i.items() if k != "content"} for i in items])
        else:
            for i in items:
                mark = " " if i["read"] else "*"
                score = f" {i['relevance']:.2f}" if "relevance" in i else ""
                print(f"{mark}[{i['id']}]{score} {time.strftime('%m-%d', time.localtime(i['published']))} {_short(i['feed_title'], 18):<18} {_short(i['title'], 80)}")
            if not items:
                print("Nothing here.")
        return 0

    if command == "interests":
        return _interests(args, store, config)

    if command == "show":
        item = store.get_item(args.id)
        if not item:
            print(f"No item {args.id}.", file=sys.stderr)
            return 1
        store.mark_read([item["id"]])
        item = ensure_article(store, item, config)  # a title-and-link item gets the text of its page
        if args.json:
            _emit(item)
        else:
            print(f"# {item['title']}\n{item['feed_title']} · {time.strftime('%Y-%m-%d %H:%M', time.localtime(item['published']))}" + (f" · {item['author']}" if item["author"] else ""))
            print(item["url"] + "\n")
            print(item["content"] or item["summary"] or "(no text in the feed; open the link)")
        return 0

    if command == "read":
        if args.ids:
            count = store.mark_read(args.ids)
        elif args.all:
            count = store.mark_read(None, feed=_feed_id(store, args.feed), group=args.group)
        else:
            print("Give item ids or --all.", file=sys.stderr)
            return 1
        print(f"Marked {count} read.")
        return 0

    if command == "digest":
        if args.scan:
            scan_feeds(store, config=config)
        # Never more than the limit; what does not fit waits for the next digest. With interests set
        # (and the model installed) the best matches come first and the rest is left out.
        chosen, kept_total, skipped_ids = digest_mod.select_items(
            store,
            group=args.group,
            limit=args.limit,
            by_interests=not args.all,
            threshold=float(config["interest_threshold"]),
        )
        text, shown = digest_mod.format_digest(chosen, total_pending=kept_total, max_chars=args.max_chars, skipped=len(skipped_ids))
        if text:
            sys.stdout.write(text)
            if not args.peek:
                store.mark_delivered([*shown, *skipped_ids])
        elif skipped_ids and not args.peek:
            store.mark_delivered(skipped_ids)  # nothing relevant: stay silent, but do not pile up
        return 0

    if command == "schedule":
        return _schedule(args)

    print(f"Unknown command: {command}", file=sys.stderr)
    return 1


def _schedule(args) -> int:
    from cron.jobs import create_job
    from hermes_constants import get_hermes_home

    scripts = get_hermes_home() / "scripts"
    scripts.mkdir(parents=True, exist_ok=True)
    script = scripts / SCRIPT_NAME
    arg_text = f"--limit {int(args.limit)}" + (f" --group {json_quote(args.group)}" if args.group else "")
    root = str(Path(__file__).resolve().parents[2])
    script.write_text(feeds_script_source(arg_text, root), encoding="utf-8")
    job = create_job(prompt=args.prompt, schedule=args.schedule, name=args.name, deliver=args.deliver, script=SCRIPT_NAME)
    print(f"Created cron job {job['id']} ({args.schedule}) → {args.deliver}. It runs {script}")
    print("Nothing is sent when there are no new items. Try it now: hermes cron run " + str(job["id"]))
    return 0


def json_quote(value: str) -> str:
    import shlex

    return shlex.quote(value)
