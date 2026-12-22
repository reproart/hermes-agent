"""Fetching feeds safely: http(s) only, no private addresses, size and time limits, conditional GET."""

from __future__ import annotations

import ipaddress
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import List, Optional

MAX_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 5
USER_AGENT = "Hermes-Feeds/1.0 (+https://github.com/reproart/hermes-agent)"
ACCEPT = "application/atom+xml, application/rss+xml, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5"


class FetchError(Exception):
    """The feed could not be fetched (the message is meant for the user)."""


@dataclass
class FetchResult:
    status: int  # 200 or 304
    body: bytes = b""
    etag: str = ""
    last_modified: str = ""
    final_url: str = ""
    content_type: str = ""


def _blocked_address(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address.split("%", 1)[0])
    except ValueError:
        return True
    if getattr(ip, "ipv4_mapped", None):
        ip = ip.ipv4_mapped
    return (
        ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified
    )


def check_url(url: str, *, allow_private: bool = False) -> str:
    """Return *url* if it may be fetched, else raise FetchError.

    Only http/https; the host must not resolve to a loopback, private, link-local or otherwise
    internal address (a feed list must not become a way to probe the user's network), unless the
    user turned ``feeds.allow_private_hosts`` on. Checked again for every redirect.
    """
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise FetchError("Only http:// and https:// addresses can be fetched.")
    if allow_private:
        return url.strip()
    try:
        infos = socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise FetchError(f"Cannot resolve {parsed.hostname}: {exc}") from exc
    for info in infos:
        if _blocked_address(info[4][0]):
            raise FetchError(f"{parsed.hostname} points to an internal address; refused (set feeds.allow_private_hosts to allow).")
    return url.strip()


class _GuardedRedirects(urllib.request.HTTPRedirectHandler):
    max_redirections = MAX_REDIRECTS

    def __init__(self, allow_private: bool):
        self._allow_private = allow_private

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        try:
            check_url(newurl, allow_private=self._allow_private)
        except FetchError as exc:
            raise urllib.error.URLError(f"redirect refused: {exc}") from exc
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(
    url: str,
    *,
    etag: str = "",
    last_modified: str = "",
    timeout: float = 15,
    allow_private: bool = False,
    accept: str = ACCEPT,
    max_bytes: int = MAX_BYTES,
    opener: Optional[urllib.request.OpenerDirector] = None,
) -> FetchResult:
    """GET *url* (conditionally when the validators from the last fetch are given)."""
    check_url(url, allow_private=allow_private)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept, "Accept-Encoding": "identity"})
    if etag:
        request.add_header("If-None-Match", etag)
    if last_modified:
        request.add_header("If-Modified-Since", last_modified)
    opener = opener or urllib.request.build_opener(_GuardedRedirects(allow_private))
    try:
        with opener.open(request, timeout=timeout) as response:
            declared = response.headers.get("Content-Length")
            limit_mb = max(1, max_bytes // (1024 * 1024))
            if declared and declared.isdigit() and int(declared) > max_bytes:
                raise FetchError(f"The page is larger than {limit_mb} MB.")
            body = response.read(max_bytes + 1)
            if len(body) > max_bytes:
                raise FetchError(f"The page is larger than {limit_mb} MB.")
            return FetchResult(
                status=200,
                body=body,
                content_type=response.headers.get("Content-Type", "") or "",
                etag=response.headers.get("ETag", "") or "",
                last_modified=response.headers.get("Last-Modified", "") or "",
                final_url=response.geturl(),
            )
    except urllib.error.HTTPError as exc:
        if exc.code == 304:
            return FetchResult(status=304, etag=etag, last_modified=last_modified, final_url=url)
        raise FetchError(f"HTTP {exc.code} {exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise FetchError(f"Network error: {exc.reason}") from exc
    except (TimeoutError, socket.timeout) as exc:
        raise FetchError("Timed out.") from exc
    except OSError as exc:
        raise FetchError(f"Network error: {exc}") from exc


# -- discovery ---------------------------------------------------------------------------------

class _LinkFinder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links: List[str] = []
        self.base = ""

    def handle_starttag(self, tag, attrs):
        data = {k.lower(): (v or "") for k, v in attrs}
        if tag == "base" and data.get("href"):
            self.base = data["href"]
        elif tag == "link" and "alternate" in data.get("rel", "").lower():
            kind = data.get("type", "").lower()
            if ("rss" in kind or "atom" in kind) and data.get("href"):
                self.links.append(data["href"])


def discover_feed_urls(html: str, page_url: str) -> List[str]:
    """Feed addresses a web page advertises with <link rel="alternate" type="application/rss+xml">."""
    finder = _LinkFinder()
    try:
        finder.feed(html[:500_000])
    except Exception:  # noqa: BLE001
        pass
    base = urllib.parse.urljoin(page_url, finder.base) if finder.base else page_url
    seen: List[str] = []
    for href in finder.links:
        absolute = urllib.parse.urljoin(base, href)
        if absolute not in seen:
            seen.append(absolute)
    return seen


_CHARSET = re.compile(rb"""charset\s*=\s*["']?([A-Za-z0-9_.:-]+)""", re.I)


def decode_body(body: bytes, content_type: str = "") -> str:
    """Text of an HTTP body: the charset of the header, else of a <meta>, else UTF-8 (never raises)."""
    header = re.search(r"charset\s*=\s*[\"']?([A-Za-z0-9_.:-]+)", content_type or "", re.I)
    meta = _CHARSET.search(body[:4096])
    for name in (header.group(1) if header else "", meta.group(1).decode("ascii", "ignore") if meta else "", "utf-8"):
        if not name:
            continue
        try:
            return body.decode(name, errors="replace")
        except LookupError:
            continue
    return body.decode("utf-8", errors="replace")
