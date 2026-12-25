"""The search beside a chat (plugins/lookup), with a web page server of its own."""

from __future__ import annotations

import http.server
import json
import threading

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from plugins.lookup import pages
from plugins.lookup.dashboard.plugin_api import router
from tools import web_tools

ARTICLE = "<html><body><nav><a href='/'>Menu</a></nav><article><h1>NVFP4</h1>" + "<p>" + "A four-bit format for weights. " * 9 + "</p>" * 1
PAGES = {
    "/article": ("text/html", ARTICLE + ("<p>" + "More about it. " * 30 + "</p>") * 12 + "</article></body></html>"),
    "/scripts": ("text/html", "<html><body><div id=app></div><nav><a href='/'>Menu</a></nav></body></html>"),
    "/file.zip": ("application/zip", "PK"),
}


@pytest.fixture
def site(monkeypatch):
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            kind, text = PAGES.get(self.path, ("", ""))
            self.send_response(200 if kind else 404)
            self.send_header("Content-Type", kind)
            self.end_headers()
            self.wfile.write(text.encode())

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    # The guard against private addresses is tested with the feeds; this server lives on one.
    monkeypatch.setattr("plugins.feeds.fetch._blocked_address", lambda _address: False)
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(router, prefix="/l")
    return TestClient(app)


def service(monkeypatch, content=""):
    asked = []

    async def extract(urls, use_llm_processing=True, **_kw):
        asked.append((urls, use_llm_processing))
        return json.dumps({"results": [{"content": content}]} if content else {"success": False, "error": "no provider"})

    monkeypatch.setattr(web_tools, "web_extract_tool", extract)
    return asked


def test_a_page_is_read_here_and_cut_between_paragraphs(site, client, monkeypatch):
    asked = service(monkeypatch)
    page = client.post("/l/page", json={"url": f"{site}/article"}).json()
    assert "four-bit format" in page["text"] and "Menu" not in page["text"] and page["more"]
    assert len(page["text"]) <= pages.EXCERPT and page["text"].endswith("More about it.") and asked == []


def test_the_service_reads_what_scripts_draw_and_without_a_model(site, client, monkeypatch):
    asked = service(monkeypatch, "Drawn by scripts. " * 20)
    page = client.post("/l/page", json={"url": f"{site}/scripts"}).json()
    assert page["text"].startswith("Drawn by scripts") and asked == [([f"{site}/scripts"], False)]


@pytest.mark.parametrize("path", ["/scripts", "/file.zip", "/nothing"])
def test_a_page_without_text_says_so(site, client, monkeypatch, path):
    service(monkeypatch)
    assert client.post("/l/page", json={"url": site + path}).json() == {"text": "", "more": False}


def test_only_the_web(client, monkeypatch):
    service(monkeypatch)
    assert client.post("/l/page", json={"url": "file:///etc/passwd"}).status_code == 400
    # A private address is not read by our own reader.
    assert client.post("/l/page", json={"url": "http://127.0.0.1:9/x"}).json()["text"] == ""


def test_results_are_tidy(client, monkeypatch):
    hits = [
        {"title": "A\n  b", "url": "https://a.com", "description": "one\n\n two"}, {"title": "Again", "url": "https://a.com"},
        {"title": "Bad", "url": "javascript:alert(1)"},
    ]
    asked = []
    monkeypatch.setattr(web_tools, "web_search_tool", lambda q, n: asked.append(q) or json.dumps({"success": True, "data": {"web": hits}}))
    found = client.post("/l/search", json={"query": " NVFP4\n format "}).json()["results"]
    assert [hit["url"] for hit in found] == ["https://a.com"] and asked == ["NVFP4 format"]
    assert client.post("/l/search", json={"query": "  "}).json()["results"] == [] and len(asked) == 1


def test_no_provider_and_a_failing_one_are_told_apart(client, monkeypatch):
    monkeypatch.setattr(web_tools, "web_search_tool", lambda q, n: json.dumps({"success": False, "error": "quota"}))
    monkeypatch.setattr(web_tools, "check_web_api_key", lambda: False)
    assert client.post("/l/search", json={"query": "x"}).json()["detail"]["code"] == "setup"
    monkeypatch.setattr(web_tools, "check_web_api_key", lambda: True)
    assert client.post("/l/search", json={"query": "x"}).json()["detail"] == {"code": "failed", "message": "quota"}
