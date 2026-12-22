"""Feeds plugin: parsing, safe fetching, OPML, the store, scanning, and the digest."""

from __future__ import annotations

import time
import urllib.error
from types import SimpleNamespace

import pytest

from plugins.feeds import digest as digest_mod
from plugins.feeds.fetch import FetchError, FetchResult, check_url, discover_feed_urls, fetch
from plugins.feeds.opml import build_opml, parse_opml
from plugins.feeds.parser import Entry, FeedParseError, html_to_text, parse_date, parse_feed
from plugins.feeds.scan import scan_feeds
from plugins.feeds.store import FeedNotFound, FeedStore

RSS = b"""<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel><title>Blog &amp; Co</title><link>https://ex.com/</link>
<item><title>Hello &lt;b&gt;World&lt;/b&gt;</title><link>https://ex.com/a</link><guid isPermaLink="false">g1</guid>
<pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;Short &amp;amp; sweet&lt;/p&gt;</description>
<content:encoded><![CDATA[<p>Full <i>body</i></p><script>evil()</script>]]></content:encoded><dc:creator>Ann</dc:creator></item>
<item><title>Second</title><link>https://ex.com/b</link></item>
</channel></rss>"""

ATOM = b"""<feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Site</title><link href="https://a.com" rel="alternate"/>
<entry><id>tag:1</id><title>T1</title><link rel="alternate" href="https://a.com/1"/><updated>2026-12-20T09:00:00Z</updated>
<summary>S1</summary><author><name>Bob</name></author></entry></feed>"""


def entry_feed(*guids: str) -> bytes:
    items = "".join(f"<item><title>Item {g}</title><link>https://ex.com/{g}</link><guid>{g}</guid></item>" for g in guids)
    return f'<rss version="2.0"><channel><title>F</title>{items}</channel></rss>'.encode()


@pytest.fixture()
def store(tmp_path):
    s = FeedStore(tmp_path / "feeds.db")
    yield s
    s.close()


# -- parser ---------------------------------------------------------------------------------------

class TestParser:
    def test_rss_fields_are_clean_text(self):
        feed = parse_feed(RSS)
        first = feed.entries[0]
        assert (feed.title, feed.site_url) == ("Blog & Co", "https://ex.com/")
        assert (first.guid, first.title, first.url, first.author) == ("g1", "Hello World", "https://ex.com/a", "Ann")
        assert first.summary == "Short & sweet"
        assert first.content == "Full body"  # tags gone, <script> dropped with its code
        assert first.published == parse_date("Mon, 21 Dec 2026 10:00:00 GMT")

    def test_an_item_without_guid_or_date_still_gets_a_key_and_a_time(self):
        feed = parse_feed(RSS, now=1000.0)
        second = feed.entries[1]
        assert second.guid == "https://ex.com/b" and second.published == 1000.0

    def test_atom(self):
        feed = parse_feed(ATOM)
        entry = feed.entries[0]
        assert (feed.title, entry.guid, entry.url, entry.author, entry.summary) == ("Atom Site", "tag:1", "https://a.com/1", "Bob", "S1")

    def test_duplicate_guids_in_one_document_collapse(self):
        assert len(parse_feed(entry_feed("x", "x", "y")).entries) == 2

    @pytest.mark.parametrize(
        "body",
        [b"<html><body>hi</body></html>", b"<!DOCTYPE html><html></html>", b"not xml at all", b"<root/>", b"<rss><nochannel/></rss>"],
    )
    def test_things_that_are_not_feeds_are_refused(self, body):
        with pytest.raises(FeedParseError):
            parse_feed(body)

    def test_entity_declarations_are_refused(self):
        bomb = b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><rss><channel><title>&b;</title></channel></rss>'
        with pytest.raises(FeedParseError, match="entities"):
            parse_feed(bomb)

    def test_dates(self):
        assert parse_date("2026-12-20T09:00:00Z") == parse_date("Sun, 20 Dec 2026 09:00:00 +0000")
        assert parse_date("2026-12-20") is not None
        assert parse_date("yesterday-ish") is None and parse_date("") is None

    def test_html_to_text_keeps_paragraphs_and_drops_markup(self):
        assert html_to_text("<p>One</p><p>Two &amp; three</p><style>x{}</style>") == "One\n\nTwo & three"
        assert html_to_text("plain text") == "plain text"
        assert html_to_text("x" * 100, limit=10) == "x" * 10


# -- fetch ----------------------------------------------------------------------------------------

class TestFetchSafety:
    @pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)", "http://", "example.com/feed"])
    def test_only_http_urls(self, url):
        with pytest.raises(FetchError):
            check_url(url)

    @pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "10.1.2.3", "192.168.0.5", "169.254.169.254", "[::1]", "0.0.0.0"])
    def test_internal_addresses_are_refused(self, host):
        with pytest.raises(FetchError, match="internal"):
            check_url(f"http://{host}/feed.xml")

    def test_internal_addresses_can_be_allowed_by_the_user(self):
        assert check_url("http://127.0.0.1:8080/f.xml", allow_private=True)

    def test_a_public_literal_address_passes(self):
        assert check_url("https://93.184.216.34/feed")

    def test_the_body_size_is_capped(self, monkeypatch):
        import plugins.feeds.fetch as fetch_mod

        monkeypatch.setattr(fetch_mod, "MAX_BYTES", 100)

        class Resp:
            headers = {}

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self, n):
                return b"x" * n

            def geturl(self):
                return "https://93.184.216.34/f"

        opener = SimpleNamespace(open=lambda req, timeout: Resp())
        with pytest.raises(FetchError, match="larger"):
            fetch("https://93.184.216.34/f", opener=opener)

    def test_conditional_get_sends_validators_and_reads_304(self):
        seen = {}

        def open_(req, timeout):
            seen.update({k.lower(): v for k, v in req.header_items()})
            raise urllib.error.HTTPError(req.full_url, 304, "Not Modified", {}, None)

        result = fetch("https://93.184.216.34/f", etag='"abc"', last_modified="Mon, 01 Jan 2026 00:00:00 GMT", opener=SimpleNamespace(open=open_))
        assert result.status == 304 and result.etag == '"abc"'
        assert seen["if-none-match"] == '"abc"' and seen["if-modified-since"].startswith("Mon")

    def test_http_errors_become_fetch_errors(self):
        def open_(req, timeout):
            raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)

        with pytest.raises(FetchError, match="404"):
            fetch("https://93.184.216.34/f", opener=SimpleNamespace(open=open_))

    def test_feed_links_are_discovered_from_a_page(self):
        html = '<head><base href="https://ex.com/blog/"><link rel="alternate" type="application/rss+xml" href="feed.xml">' \
               '<link rel="alternate" type="application/atom+xml" href="/atom">' \
               '<link rel="stylesheet" href="s.css"><link rel="alternate" type="text/html" href="/x"></head>'
        assert discover_feed_urls(html, "https://ex.com/") == ["https://ex.com/blog/feed.xml", "https://ex.com/atom"]


# -- opml -----------------------------------------------------------------------------------------

class TestOpml:
    def test_round_trip_keeps_titles_urls_and_groups(self):
        feeds = [
            {"url": "https://a/x.xml", "title": "A & B", "group": ""},
            {"url": "https://b/y", "title": "Tech", "group": "News"},
            {"url": "https://c/z", "title": "More", "group": "News"},
        ]
        assert parse_opml(build_opml(feeds).encode()) == feeds

    def test_nested_folders_use_the_innermost_folder_name(self):
        xml = b'<opml><body><outline text="Outer"><outline text="Inner"><outline text="F" xmlUrl="https://f/x"/></outline></outline></body></opml>'
        assert parse_opml(xml) == [{"url": "https://f/x", "title": "F", "group": "Inner"}]

    @pytest.mark.parametrize("data", [b"<rss/>", b"garbage", b'<?xml version="1.0"?><!DOCTYPE o [<!ENTITY a "b">]><opml><body/></opml>'])
    def test_bad_files_raise_value_error(self, data):
        with pytest.raises(ValueError):
            parse_opml(data)


# -- store ----------------------------------------------------------------------------------------

class TestStore:
    def test_adding_the_same_url_twice_returns_the_existing_feed(self, store):
        first = store.add_feed("https://a/x", title="A")
        again = store.add_feed("https://a/x ", title="Other")
        assert first["created"] and not again["created"] and again["id"] == first["id"]

    def test_feeds_are_found_by_id_url_or_title(self, store):
        feed = store.add_feed("https://a/x", title="My Blog")
        assert {store.find_feed(ref)["id"] for ref in (feed["id"], str(feed["id"]), "https://a/x", "my blog")} == {feed["id"]}
        with pytest.raises(FeedNotFound):
            store.find_feed("nope")

    def test_an_ambiguous_title_asks_for_an_id(self, store):
        store.add_feed("https://a/1", title="Same")
        store.add_feed("https://a/2", title="Same")
        with pytest.raises(FeedNotFound, match="several"):
            store.find_feed("Same")

    def test_removing_a_feed_removes_its_items(self, store):
        feed = store.add_feed("https://a/x")
        store.add_items(feed["id"], parse_feed(entry_feed("1", "2")).entries)
        store.remove_feed(feed["id"])
        assert store.list_items() == []

    def test_items_are_deduplicated_per_feed(self, store):
        a, b = store.add_feed("https://a/x"), store.add_feed("https://b/x")
        entries = parse_feed(entry_feed("1", "2")).entries
        assert store.add_items(a["id"], entries) == 2
        assert store.add_items(a["id"], entries) == 0
        assert store.add_items(b["id"], entries) == 2  # same guid in another feed is a different item

    def test_baseline_items_are_born_delivered_and_read(self, store):
        feed = store.add_feed("https://a/x")
        store.add_items(feed["id"], parse_feed(entry_feed("1")).entries, baseline=True)
        assert store.pending_items() == [] and store.list_items(unread=True) == []

    def test_pending_then_delivered_then_gone_from_pending(self, store):
        feed = store.add_feed("https://a/x", group="G")
        store.add_items(feed["id"], parse_feed(entry_feed("1", "2", "3")).entries)
        pending = store.pending_items(limit=2)
        assert len(pending) == 2 and store.pending_count() == 3
        store.mark_delivered(i["id"] for i in pending)
        assert store.pending_count() == 1
        assert store.pending_count("nothing") == 0 and store.pending_count("g") == 1

    def test_mark_read_by_ids_and_all(self, store):
        feed = store.add_feed("https://a/x")
        store.add_items(feed["id"], parse_feed(entry_feed("1", "2", "3")).entries)
        ids = [i["id"] for i in store.list_items()]
        store.mark_read(ids[:1])
        assert len(store.list_items(unread=True)) == 2
        assert store.mark_read(None, feed=feed["id"]) == 2
        assert store.list_items(unread=True) == []

    def test_prune_keeps_undelivered_items_whatever_their_age(self, store):
        feed = store.add_feed("https://a/x")
        old = parse_feed(entry_feed("old")).entries
        old[0].published = time.time() - 400 * 86400
        store.add_items(feed["id"], old, now=time.time() - 400 * 86400)
        store.prune(retention_days=90, max_per_feed=200)
        assert store.pending_count() == 1  # never delivered: kept
        store.mark_delivered([i["id"] for i in store.list_items()])
        store.prune(retention_days=90, max_per_feed=200)
        assert store.list_items() == []

    def test_prune_caps_delivered_items_per_feed(self, store):
        feed = store.add_feed("https://a/x")
        store.add_items(feed["id"], parse_feed(entry_feed(*map(str, range(10)))).entries, baseline=True)
        store.prune(retention_days=9999, max_per_feed=4)
        assert len(store.list_items(limit=100)) == 4


# -- scan -----------------------------------------------------------------------------------------

def fake_fetcher(bodies):
    calls = []

    def fetcher(url, **kwargs):
        calls.append((url, kwargs))
        body = bodies[url]
        if isinstance(body, Exception):
            raise body
        if body == 304:
            return FetchResult(status=304, etag=kwargs.get("etag", ""), last_modified=kwargs.get("last_modified", ""))
        return FetchResult(status=200, body=body, etag='"v1"', last_modified="Mon, 01 Jan 2026 00:00:00 GMT", final_url=url)

    fetcher.calls = calls
    return fetcher


class TestScan:
    def test_the_first_fetch_is_a_baseline_and_later_ones_report_only_new_items(self, store):
        feed = store.add_feed("https://a/x")
        first = scan_feeds(store, fetcher=fake_fetcher({"https://a/x": entry_feed("1", "2")}))
        assert first.new_total == 0 and store.pending_count() == 0  # nothing floods the first digest
        assert store.find_feed(feed["id"])["title"] == "F"  # title learned from the feed

        second = scan_feeds(store, fetcher=fake_fetcher({"https://a/x": entry_feed("1", "2", "3")}))
        assert second.new_total == 1 and store.pending_count() == 1

    def test_validators_are_stored_and_sent_next_time(self, store):
        store.add_feed("https://a/x")
        scan_feeds(store, fetcher=fake_fetcher({"https://a/x": entry_feed("1")}))
        fetcher = fake_fetcher({"https://a/x": 304})
        report = scan_feeds(store, fetcher=fetcher)
        assert fetcher.calls[0][1]["etag"] == '"v1"' and report.feeds[0].status == "not_modified"

    def test_one_broken_feed_does_not_stop_the_others(self, store):
        store.add_feed("https://good/x")
        bad = store.add_feed("https://bad/x")
        html = store.add_feed("https://html/x")
        report = scan_feeds(
            store,
            fetcher=fake_fetcher({"https://good/x": entry_feed("1"), "https://bad/x": FetchError("HTTP 500"), "https://html/x": b"<html></html>"}),
        )
        statuses = {r.id: r.status for r in report.feeds}
        assert sorted(statuses.values()) == ["error", "error", "ok"]
        assert store.find_feed(bad["id"])["error"] == "HTTP 500" and store.find_feed(bad["id"])["error_count"] == 1
        assert "HTML" in store.find_feed(html["id"])["error"]

    def test_a_good_fetch_clears_the_error(self, store):
        feed = store.add_feed("https://a/x")
        scan_feeds(store, fetcher=fake_fetcher({"https://a/x": FetchError("down")}))
        scan_feeds(store, fetcher=fake_fetcher({"https://a/x": entry_feed("1")}))
        assert store.find_feed(feed["id"])["error"] == "" and store.find_feed(feed["id"])["error_count"] == 0

    def test_a_fetch_that_raises_something_unexpected_is_reported_not_raised(self, store):
        store.add_feed("https://a/x")
        report = scan_feeds(store, fetcher=fake_fetcher({"https://a/x": RuntimeError("boom")}))
        assert report.feeds[0].status == "error" and "boom" in report.feeds[0].error

    def test_scanning_only_the_named_feeds(self, store):
        store.add_feed("https://a/x", title="A")
        store.add_feed("https://b/x", title="B")
        fetcher = fake_fetcher({"https://a/x": entry_feed("1")})
        scan_feeds(store, ["A"], fetcher=fetcher)
        assert [c[0] for c in fetcher.calls] == ["https://a/x"]


# -- digest ---------------------------------------------------------------------------------------

def items(n, group="", feed="Feed", summary=""):
    return [
        {"id": i, "title": f"Title {i}", "url": f"https://ex.com/{i}", "summary": summary, "published": 1_700_000_000 + i, "group_name": group, "feed_title": feed}
        for i in range(1, n + 1)
    ]


class TestDigest:
    def test_nothing_new_is_an_empty_string_so_cron_skips_the_model(self):
        assert digest_mod.format_digest([], total_pending=0) == ("", [])

    def test_groups_feeds_and_keeps_links(self):
        text, ids = digest_mod.format_digest(items(2, group="News", feed="BBC"), total_pending=2)
        assert "### News / BBC" in text and "https://ex.com/1" in text and "**Title 2**" in text
        assert sorted(ids) == [1, 2]

    def test_long_summaries_are_cut(self):
        text, _ = digest_mod.format_digest(items(1, summary="word " * 500), total_pending=1)
        assert len(text) < 1000 and "…" in text

    def test_the_size_cap_leaves_the_rest_pending_and_says_so(self):
        many = [{**i, "feed_title": f"Feed {i['id']}"} for i in items(40, summary="x" * 400)]
        text, ids = digest_mod.format_digest(many, total_pending=40, max_chars=3000)
        assert len(text) <= 3000 + 400 and 0 < len(ids) < 40
        assert f"{40 - len(ids)} not shown" in text

    def test_more_pending_than_the_limit_is_mentioned(self):
        text, ids = digest_mod.format_digest(items(3), total_pending=10)
        assert len(ids) == 3 and "7 not shown" in text


# -- cli ------------------------------------------------------------------------------------------

class TestCli:
    @pytest.fixture()
    def run(self, tmp_path, monkeypatch, capsys):
        monkeypatch.setenv("HERMES_HOME", str(tmp_path))
        from plugins.feeds import cli

        def go(**kw):
            code = cli.feeds_command(SimpleNamespace(**kw))
            out = capsys.readouterr()
            return code, out.out, out.err

        return go

    def test_import_list_export_remove(self, run, tmp_path):
        opml = tmp_path / "in.opml"
        opml.write_text(build_opml([{"url": "https://a/x", "title": "A", "group": "G"}, {"url": "ftp://bad/x", "title": "Bad", "group": ""}]))
        code, out, _ = run(feeds_command="import", file=str(opml), group="")
        assert code == 0 and "Imported 1 feeds" in out and "1 skipped" in out
        assert run(feeds_command="list", group="")[1].count("[") == 1
        exported = tmp_path / "out.opml"
        run(feeds_command="export", file=str(exported))
        assert parse_opml(exported.read_bytes())[0]["url"] == "https://a/x"
        assert run(feeds_command="remove", feed="A")[0] == 0
        assert "No feeds yet" in run(feeds_command="list", group="")[1]

    def test_an_unknown_feed_is_an_error_message_not_a_traceback(self, run):
        code, _, err = run(feeds_command="remove", feed="ghost")
        assert code == 1 and "ghost" in err

    def test_digest_prints_new_items_once(self, run, tmp_path, monkeypatch):
        from plugins.feeds.store import FeedStore

        store = FeedStore()
        feed = store.add_feed("https://a/x", title="Blog")
        store.add_items(feed["id"], parse_feed(entry_feed("1", "2")).entries)
        store.close()
        common = dict(feeds_command="digest", scan=False, limit=10, max_chars=5000, group="", peek=False, all=False)
        peek = run(**{**common, "peek": True})[1]
        first = run(**common)[1]
        second = run(**common)[1]
        assert "Item 1" in peek and peek == first  # peek does not consume
        assert "Item 2" in first and second == ""  # consumed; silent when nothing is new

    def test_the_cron_script_is_valid_python_and_carries_its_options(self):
        from plugins.feeds.cli import feeds_script_source

        source = feeds_script_source("--limit 20 --group 'My News'")
        compile(source, "feeds_digest.py", "exec")
        assert "--limit 20 --group 'My News'" in source


class TestLinksInText:
    def test_a_feed_that_is_only_a_link_keeps_it(self):
        # Hacker News items are `<a href="…/item?id=1">Comments</a>`.
        assert html_to_text('<a href="https://news.ycombinator.com/item?id=1">Comments</a>') == "[Comments](https://news.ycombinator.com/item?id=1)"

    def test_links_inside_text_stay_inline_and_odd_ones_are_dropped(self):
        html = '<p>See <a href="https://a.com/x?q=(1)">the post</a>, <a href="javascript:evil()">bad</a> and <a name="x">anchor</a>.</p>'
        assert html_to_text(html) == "See [the post](https://a.com/x?q=(1%29), bad and anchor."

    def test_links_can_be_turned_off(self):
        assert html_to_text('<a href="https://a.com">x</a>', links=False) == "x"

    def test_titles_stay_plain_text(self):
        feed = parse_feed(b'<rss version="2.0"><channel><title>T</title><item><title>&lt;a href="https://a.com"&gt;Linked&lt;/a&gt; title</title><guid>1</guid></item></channel></rss>')
        assert feed.entries[0].title == "Linked title"

    def test_a_rescan_refreshes_the_text_of_stored_items_but_not_their_state(self, store):
        feed = store.add_feed("https://a/x")
        old = parse_feed(entry_feed("1")).entries
        store.add_items(feed["id"], old)
        store.mark_read([store.list_items()[0]["id"]])
        store.mark_delivered([store.list_items()[0]["id"]])
        newer = parse_feed(entry_feed("1")).entries
        newer[0].summary = "[Comments](https://news.ycombinator.com/item?id=1)"
        assert store.add_items(feed["id"], newer) == 0
        item = store.list_items()[0]
        assert item["summary"].startswith("[Comments]") and item["read"] == 1 and item["delivered"] == 1


PAGE = (
    "<html><head><title>T</title></head><body><nav><a href='/'>Home</a></nav><div id='c'><h1>Big story</h1>"
    "<p>This is the first paragraph of the story, long enough to count as real article text for the extractor.</p>"
    "<p>And here is a second paragraph with <a href='/more'>a link</a> that should stay a link in the output.</p></div>"
    "<footer><p>Copyright notice that should not appear in the extracted article text at all, honestly.</p></footer></body></html>"
)


class TestArticles:
    @pytest.fixture()
    def item(self, store):
        feed = store.add_feed("https://hn/f")
        store.add_items(feed["id"], [Entry(guid="1", title="Story", url="https://ex.com/story", published=1.0, summary="[Comments](https://hn/item?id=1)")])
        return store.list_items()[0]

    @staticmethod
    def fetcher(body=PAGE.encode(), content_type="text/html; charset=utf-8", error=None):
        calls = []

        def fetch_(url, **kwargs):
            calls.append((url, kwargs))
            if error:
                raise error
            return FetchResult(status=200, body=body, final_url=url, content_type=content_type)

        fetch_.calls = calls
        return fetch_

    def cfg(self, **over):
        return {"timeout_seconds": 5, "allow_private_hosts": False, "fetch_articles": True, **over}

    def test_a_title_and_link_item_gets_its_page_text_once(self, store, item):
        from plugins.feeds.service import ensure_article

        fetcher = self.fetcher()
        full = ensure_article(store, store.get_item(item["id"]), self.cfg(), fetcher=fetcher)
        assert "first paragraph of the story" in full["content"] and "[a link](https://ex.com/more)" in full["content"]
        assert "Copyright" not in full["content"] and "Home" not in full["content"]
        assert fetcher.calls[0][1]["max_bytes"] and "html" in fetcher.calls[0][1]["accept"]
        # opened again: served from the stored text, no second fetch
        again = ensure_article(store, store.get_item(item["id"]), self.cfg(), fetcher=fetcher)
        assert again["content"] == full["content"] and len(fetcher.calls) == 1

    def test_a_dead_link_is_tried_once_and_the_item_stays_as_it_was(self, store, item):
        from plugins.feeds.service import ensure_article

        fetcher = self.fetcher(error=FetchError("HTTP 404"))
        first = ensure_article(store, store.get_item(item["id"]), self.cfg(), fetcher=fetcher)
        ensure_article(store, store.get_item(item["id"]), self.cfg(), fetcher=fetcher)
        assert first["content"] == "[Comments](https://hn/item?id=1)" and len(fetcher.calls) == 1
        assert store.get_item(item["id"])["article_state"] == "failed"

    def test_pages_that_are_not_html_or_have_no_text_are_not_shown(self, store, item):
        from plugins.feeds.service import ensure_article

        pdf = ensure_article(store, store.get_item(item["id"]), self.cfg(), fetcher=self.fetcher(b"%PDF-1.4 ...", "application/pdf"))
        assert pdf["content"].startswith("[Comments]")
        assert store.get_item(item["id"])["article_state"] == "failed"

    def test_a_feed_that_already_carries_the_story_is_not_fetched(self, store):
        from plugins.feeds.service import ensure_article

        feed = store.add_feed("https://full/f")
        store.add_items(feed["id"], [Entry(guid="9", title="Full", url="https://ex.com/9", published=1.0, summary="x" * 50, content="long " * 200)])
        item = store.list_items(feed=feed["id"])[0]
        fetcher = self.fetcher()
        assert ensure_article(store, item, self.cfg(), fetcher=fetcher) is item and fetcher.calls == []

    def test_it_can_be_switched_off(self, store, item):
        from plugins.feeds.service import ensure_article

        fetcher = self.fetcher()
        ensure_article(store, store.get_item(item["id"]), self.cfg(fetch_articles=False), fetcher=fetcher)
        assert fetcher.calls == []

    def test_a_rescan_does_not_erase_the_fetched_text(self, store, item):
        from plugins.feeds.service import ensure_article

        ensure_article(store, store.get_item(item["id"]), self.cfg(), fetcher=self.fetcher())
        feed_id = item["feed_id"]
        assert store.add_items(feed_id, [Entry(guid="1", title="Story", url="https://ex.com/story", published=1.0, summary="[Comments](https://hn/item?id=1)")]) == 0
        assert "first paragraph" in store.get_item(item["id"])["article"]

    def test_an_old_database_gets_the_new_columns(self, tmp_path):
        import sqlite3

        path = tmp_path / "old.db"
        conn = sqlite3.connect(path)
        conn.executescript(
            "CREATE TABLE feeds (id INTEGER PRIMARY KEY, url TEXT UNIQUE, title TEXT DEFAULT '', site_url TEXT DEFAULT '', group_name TEXT DEFAULT '', "
            "etag TEXT DEFAULT '', last_modified TEXT DEFAULT '', added_at REAL, last_checked REAL, last_ok REAL, error TEXT DEFAULT '', error_count INTEGER DEFAULT 0);"
            "CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, feed_id INTEGER, guid TEXT, title TEXT, url TEXT DEFAULT '', author TEXT DEFAULT '', "
            "published REAL, summary TEXT DEFAULT '', content TEXT DEFAULT '', fetched_at REAL, delivered INTEGER DEFAULT 0, read INTEGER DEFAULT 0, UNIQUE(feed_id, guid));"
            "INSERT INTO feeds (id, url, added_at) VALUES (1, 'https://a/x', 0); INSERT INTO items (feed_id, guid, title, published, fetched_at) VALUES (1, 'g', 'Old', 5, 0);"
        )
        conn.commit()
        conn.close()
        old = FeedStore(path)
        assert old.list_items()[0]["article"] == "" and old.list_items()[0]["title"] == "Old"
        old.close()


class TestDecode:
    def test_charset_from_header_then_meta_then_utf8(self):
        from plugins.feeds.fetch import decode_body

        assert decode_body("привет".encode("cp1251"), "text/html; charset=windows-1251") == "привет"
        assert decode_body(b'<meta charset="iso-8859-1">caf\xe9') .endswith("café")
        assert decode_body("ok ✓".encode()) == "ok ✓"
        assert decode_body(b"x", "text/html; charset=nonsense") == "x"


def test_links_with_no_text_are_dropped():
    # Techmeme-style: an image-only link next to a real one.
    assert html_to_text('<a href="https://a.com/x"><img src="p.png"></a> <a href="https://b.com">Real</a> story') == "[Real](https://b.com) story"
