"""The readable-text extractor (stdlib only)."""

from __future__ import annotations

import pytest

from plugins.feeds.article import MAX_ARTICLE_CHARS, extract_article

P1 = "Apple ships a private CSS property that adds Liquid Glass effects to web content in recent Safari builds."
P2 = "The property is undocumented and only works inside WebKit based browsers on the newest operating systems."


def page(body: str, head: str = "") -> str:
    return f"<html><head>{head}</head><body>{body}</body></html>"


def test_prefers_the_article_element_over_surrounding_furniture():
    html = page(f"<header><p>Site name and a long tagline that is definitely not the story at all, it is chrome.</p></header>"
                f"<article><h1>Title</h1><p>{P1}</p><p>{P2}</p></article><footer><p>© 2026 the publisher of this page</p></footer>")
    text = extract_article(html)
    assert text.startswith("# Title") and P1 in text and P2 in text and "tagline" not in text and "publisher" not in text


def test_without_article_it_takes_the_block_with_the_most_paragraph_text():
    html = page(f'<div class="sidebar"><p>{P2} Subscribe to our newsletter now please.</p></div>'
                f'<div id="post"><p>{P1}</p><p>{P2}</p><p>{P1}</p></div><div id="menu"><a href="/a">A</a><a href="/b">B</a></div>')
    text = extract_article(html)
    assert text.count(P1) == 2 and "Subscribe" not in text


def test_keeps_structure_and_makes_links_absolute():
    html = page(f'<article><h2>Sub</h2><p>See <a href="/x?y=1">this page</a> and <strong>bold</strong>, <em>soft</em> and <code>code()</code>. {P1}</p>'
                f"<ul><li>one item of the list</li><li>two items of the list</li></ul><ol><li>first step</li><li>second step</li></ol>"
                f"<blockquote><p>A quote that is long enough to survive the extractor, said someone wise.</p></blockquote><pre>a = 1\nb = 2</pre></article>")
    text = extract_article(html, "https://ex.com/post/")
    assert "## Sub" in text and "[this page](https://ex.com/x?y=1)" in text and "**bold**" in text and "*soft*" in text and "`code()`" in text
    assert "- one item of the list" in text and "1. first step" in text and "2. second step" in text
    assert "> A quote that is long enough" in text and "```\na = 1\nb = 2\n```" in text


@pytest.mark.parametrize("href", ["javascript:alert(1)", "mailto:a@b.c", "#top", "data:text/html,x"])
def test_unsafe_or_empty_links_become_plain_text(href):
    text = extract_article(page(f'<article><p>{P1} <a href="{href}">click here</a> to go on.</p></article>'), "https://ex.com/")
    assert "click here" in text and "](" not in text.replace("](https://", "")


def test_scripts_styles_forms_and_hidden_blocks_never_appear():
    html = page(f'<article><p>{P1}</p><script>steal()</script><style>p{{}}</style><form><p>Sign up to our list with your email address please</p></form>'
                f'<div hidden><p>{P2} hidden</p></div><div class="share-buttons"><p>Share this post on all the social networks you know</p></div></article>')
    text = extract_article(html)
    assert P1 in text and not any(bad in text for bad in ("steal", "Sign up", "hidden", "Share this"))


def test_a_page_without_text_falls_back_to_its_description_or_nothing():
    assert extract_article(page('<div id="app"></div>', '<meta property="og:description" content="A short summary of the page">')) == "A short summary of the page"
    assert extract_article(page('<div id="app"></div>')) == ""


def test_broken_markup_and_huge_pages_are_survivable():
    assert P1 in extract_article(page(f"<article><p>{P1}<p>unclosed <b>bold <i>nest</article>"))
    long = page("<article>" + "".join(f"<p>{P1} {i}</p>" for i in range(2000)) + "</article>")
    out = extract_article(long)
    assert len(out) <= MAX_ARTICLE_CHARS + 5 and out.endswith("…")


def test_entities_and_nonbreaking_spaces_are_text():
    assert "Tom & Jerry" in extract_article(page(f"<article><p>{P1} Tom&nbsp;&amp;&nbsp;Jerry.</p></article>"))
