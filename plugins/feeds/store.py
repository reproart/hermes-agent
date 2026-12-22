"""The feed list and the items fetched from it (SQLite, one file per profile)."""

from __future__ import annotations

import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from .parser import Entry

SCHEMA = """
CREATE TABLE IF NOT EXISTS feeds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '',
    site_url TEXT NOT NULL DEFAULT '',
    group_name TEXT NOT NULL DEFAULT '',
    etag TEXT NOT NULL DEFAULT '',
    last_modified TEXT NOT NULL DEFAULT '',
    added_at REAL NOT NULL,
    last_checked REAL,
    last_ok REAL,
    error TEXT NOT NULL DEFAULT '',
    error_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    feed_id INTEGER NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
    guid TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '',
    published REAL NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    fetched_at REAL NOT NULL,
    delivered INTEGER NOT NULL DEFAULT 0,
    read INTEGER NOT NULL DEFAULT 0,
    article TEXT NOT NULL DEFAULT '',
    article_state TEXT NOT NULL DEFAULT '',
    vec BLOB,
    vec_tag TEXT NOT NULL DEFAULT '',
    UNIQUE(feed_id, guid)
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS items_pending ON items(delivered, published);
CREATE INDEX IF NOT EXISTS items_feed ON items(feed_id, published);
"""


class FeedNotFound(KeyError):
    """No feed matches the reference."""


def default_db_path() -> Path:
    from hermes_constants import get_hermes_home

    return get_hermes_home() / "feeds.db"


def feed_dbs() -> List[Tuple[str, Path]]:
    """``(profile name, feeds.db path)`` of every profile that has a feed list."""
    from hermes_cli import profiles

    homes = [("default", profiles._get_default_hermes_home())]
    root = profiles._get_profiles_root()
    if root.is_dir():
        homes += [(entry.name, entry) for entry in sorted(root.iterdir()) if entry.is_dir() and entry.name != "default"]
    return [(name, home / "feeds.db") for name, home in homes if (home / "feeds.db").is_file()]


class FeedStore:
    def __init__(self, path: Optional[Path] = None):
        self.path = Path(path) if path else default_db_path()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.path), check_same_thread=False, timeout=10)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys=ON")
        try:
            self._conn.execute("PRAGMA journal_mode=WAL")
        except sqlite3.DatabaseError:
            pass
        self._conn.executescript(SCHEMA)
        self._migrate()

    def _migrate(self) -> None:
        """Add the columns an older feeds.db lacks (the list is per user; never rebuild it)."""
        have = {row[1] for row in self._conn.execute("PRAGMA table_info(items)").fetchall()}
        for column, ddl in (
            ("article", "TEXT NOT NULL DEFAULT ''"),
            ("article_state", "TEXT NOT NULL DEFAULT ''"),
            ("vec", "BLOB"),
            ("vec_tag", "TEXT NOT NULL DEFAULT ''"),
        ):
            if column not in have:
                self._conn.execute(f"ALTER TABLE items ADD COLUMN {column} {ddl}")
        self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # -- settings kept with the list (the user's interests) ---------------------------------------

    def get_meta(self, key: str, default: str = "") -> str:
        with self._lock:
            row = self._conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default

    def set_meta(self, key: str, value: str) -> None:
        with self._lock:
            if value:
                self._conn.execute("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))
            else:
                self._conn.execute("DELETE FROM meta WHERE key = ?", (key,))
            self._conn.commit()

    # -- feeds ----------------------------------------------------------------------------------

    def add_feed(self, url: str, title: str = "", group: str = "", site_url: str = "") -> Dict[str, Any]:
        """Add a feed; the same URL twice is not an error: the existing row is returned (``created`` False)."""
        url = url.strip()
        with self._lock:
            row = self._conn.execute("SELECT * FROM feeds WHERE url = ?", (url,)).fetchone()
            if row:
                return {**dict(row), "created": False}
            cursor = self._conn.execute(
                "INSERT INTO feeds (url, title, site_url, group_name, added_at) VALUES (?, ?, ?, ?, ?)",
                (url, title.strip(), site_url.strip(), group.strip(), time.time()),
            )
            self._conn.commit()
            return {**dict(self._conn.execute("SELECT * FROM feeds WHERE id = ?", (cursor.lastrowid,)).fetchone()), "created": True}

    def find_feed(self, ref: Any) -> Dict[str, Any]:
        """A feed by id, exact URL, or title (case-insensitive; must be unique)."""
        text = str(ref).strip()
        with self._lock:
            if text.isdigit():
                row = self._conn.execute("SELECT * FROM feeds WHERE id = ?", (int(text),)).fetchone()
                if row:
                    return dict(row)
            row = self._conn.execute("SELECT * FROM feeds WHERE url = ?", (text,)).fetchone()
            if row:
                return dict(row)
            rows = self._conn.execute("SELECT * FROM feeds WHERE lower(title) = lower(?)", (text,)).fetchall()
        if len(rows) == 1:
            return dict(rows[0])
        if len(rows) > 1:
            raise FeedNotFound(f'"{text}" matches several feeds; use its id.')
        raise FeedNotFound(f'No feed "{text}".')

    def list_feeds(self, group: str = "") -> List[Dict[str, Any]]:
        sql = (
            "SELECT f.*, "
            "(SELECT COUNT(*) FROM items i WHERE i.feed_id = f.id) AS item_count, "
            "(SELECT COUNT(*) FROM items i WHERE i.feed_id = f.id AND i.read = 0) AS unread, "
            "(SELECT COUNT(*) FROM items i WHERE i.feed_id = f.id AND i.delivered = 0) AS pending "
            "FROM feeds f"
        )
        params: tuple = ()
        if group:
            sql += " WHERE lower(f.group_name) = lower(?)"
            params = (group,)
        sql += " ORDER BY lower(f.group_name), lower(CASE WHEN f.title = '' THEN f.url ELSE f.title END)"
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, params).fetchall()]

    def remove_feed(self, ref: Any) -> Dict[str, Any]:
        feed = self.find_feed(ref)
        with self._lock:
            self._conn.execute("DELETE FROM feeds WHERE id = ?", (feed["id"],))
            self._conn.commit()
        return feed

    def update_feed(self, ref: Any, *, title: Optional[str] = None, group: Optional[str] = None) -> Dict[str, Any]:
        feed = self.find_feed(ref)
        with self._lock:
            if title is not None:
                self._conn.execute("UPDATE feeds SET title = ? WHERE id = ?", (title.strip(), feed["id"]))
            if group is not None:
                self._conn.execute("UPDATE feeds SET group_name = ? WHERE id = ?", (group.strip(), feed["id"]))
            self._conn.commit()
        return self.find_feed(feed["id"])

    def record_fetch(
        self,
        feed_id: int,
        *,
        etag: str = "",
        last_modified: str = "",
        title: str = "",
        site_url: str = "",
        error: str = "",
    ) -> None:
        now = time.time()
        with self._lock:
            if error:
                self._conn.execute(
                    "UPDATE feeds SET last_checked = ?, error = ?, error_count = error_count + 1 WHERE id = ?",
                    (now, error[:500], feed_id),
                )
            else:
                self._conn.execute(
                    "UPDATE feeds SET last_checked = ?, last_ok = ?, error = '', error_count = 0, etag = ?, last_modified = ?, "
                    "title = CASE WHEN title = '' THEN ? ELSE title END, "
                    "site_url = CASE WHEN site_url = '' THEN ? ELSE site_url END WHERE id = ?",
                    (now, now, etag, last_modified, title, site_url, feed_id),
                )
            self._conn.commit()

    # -- items ----------------------------------------------------------------------------------

    def item_count(self, feed_id: int) -> int:
        with self._lock:
            return int(self._conn.execute("SELECT COUNT(*) FROM items WHERE feed_id = ?", (feed_id,)).fetchone()[0])

    def add_items(self, feed_id: int, entries: Sequence[Entry], *, baseline: bool = False, now: Optional[float] = None) -> int:
        """Store entries not seen before; returns how many were new. With ``baseline`` they are filed
        as already delivered and read (the first fetch of a feed must not flood the first digest)."""
        now = now if now is not None else time.time()
        new = 0
        with self._lock:
            for entry in entries:
                cursor = self._conn.execute(
                    "INSERT OR IGNORE INTO items (feed_id, guid, title, url, author, published, summary, content, fetched_at, delivered, read) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (feed_id, entry.guid, entry.title, entry.url, entry.author, entry.published, entry.summary, entry.content, now, int(baseline), int(baseline)),
                )
                new += cursor.rowcount
                if not cursor.rowcount:
                    # Already stored: take the feed's current text (it gets edited, and older versions of
                    # this program read it differently) but never touch the read/delivered state.
                    self._conn.execute(
                        "UPDATE items SET title = ?, url = ?, author = ?, summary = ?, content = ?, "
                        "vec = CASE WHEN title != ? OR summary != ? THEN NULL ELSE vec END WHERE feed_id = ? AND guid = ?",
                        (entry.title, entry.url, entry.author, entry.summary, entry.content, entry.title, entry.summary, feed_id, entry.guid),
                    )
            self._conn.commit()
        return new

    def prune(self, retention_days: int, max_per_feed: int) -> int:
        """Drop read items older than the retention window and keep at most ``max_per_feed`` per feed
        (never an item that has not been delivered yet)."""
        cutoff = time.time() - retention_days * 86400
        removed = 0
        with self._lock:
            removed += self._conn.execute("DELETE FROM items WHERE delivered = 1 AND published < ? AND fetched_at < ?", (cutoff, cutoff)).rowcount
            for row in self._conn.execute("SELECT id FROM feeds").fetchall():
                removed += self._conn.execute(
                    "DELETE FROM items WHERE feed_id = ? AND delivered = 1 AND id NOT IN "
                    "(SELECT id FROM items WHERE feed_id = ? ORDER BY published DESC, id DESC LIMIT ?)",
                    (row["id"], row["id"], max_per_feed),
                ).rowcount
            self._conn.commit()
        return removed

    def _item_query(self, where: List[str], params: List[Any], limit: int, order: str) -> List[Dict[str, Any]]:
        sql = (
            "SELECT i.*, f.title AS feed_title, f.group_name AS group_name, f.site_url AS site_url "
            "FROM items i JOIN feeds f ON f.id = i.feed_id"
        )
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += f" ORDER BY {order} LIMIT ?"
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, [*params, limit]).fetchall()]

    @staticmethod
    def _filters(feed: Optional[int], group: str, since: Optional[float]):
        where: List[str] = []
        params: List[Any] = []
        if feed is not None:
            where.append("i.feed_id = ?")
            params.append(feed)
        if group:
            where.append("lower(f.group_name) = lower(?)")
            params.append(group)
        if since is not None:
            where.append("i.published >= ?")
            params.append(since)
        return where, params

    def pending_items(self, *, limit: int = 40, feed: Optional[int] = None, group: str = "", since: Optional[float] = None) -> List[Dict[str, Any]]:
        """Items no digest has shown yet, newest first."""
        where, params = self._filters(feed, group, since)
        where.insert(0, "i.delivered = 0")
        return self._item_query(where, params, limit, "i.published DESC, i.id DESC")

    def pending_count(self, group: str = "") -> int:
        sql = "SELECT COUNT(*) FROM items i JOIN feeds f ON f.id = i.feed_id WHERE i.delivered = 0"
        params: tuple = ()
        if group:
            sql += " AND lower(f.group_name) = lower(?)"
            params = (group,)
        with self._lock:
            return int(self._conn.execute(sql, params).fetchone()[0])

    def list_items(
        self, *, unread: bool = False, limit: int = 30, feed: Optional[int] = None, group: str = "", since: Optional[float] = None
    ) -> List[Dict[str, Any]]:
        where, params = self._filters(feed, group, since)
        if unread:
            where.insert(0, "i.read = 0")
        return self._item_query(where, params, limit, "i.published DESC, i.id DESC")

    def get_item(self, item_id: int) -> Optional[Dict[str, Any]]:
        rows = self._item_query(["i.id = ?"], [item_id], 1, "i.id")
        return rows[0] if rows else None

    # -- cached embedding vectors (so ranking and search do not re-embed every item every time) ----

    def items_missing_vectors(self, tag: str, *, limit: int = 500) -> List[Dict[str, Any]]:
        """Newest items that have no vector made by the model ``tag`` (title and summary only)."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, title, summary FROM items WHERE vec IS NULL OR vec_tag != ? ORDER BY published DESC, id DESC LIMIT ?",
                (tag, int(limit)),
            ).fetchall()
        return [dict(r) for r in rows]

    def set_vectors(self, pairs: Iterable[Any], tag: str) -> None:
        """``[(item_id, float32 bytes)]``."""
        with self._lock:
            self._conn.executemany("UPDATE items SET vec = ?, vec_tag = ? WHERE id = ?", [(blob, tag, int(i)) for i, blob in pairs])
            self._conn.commit()

    def get_vectors(self, ids: Sequence[int], tag: str) -> Dict[int, bytes]:
        found: Dict[int, bytes] = {}
        ids = [int(i) for i in ids]
        with self._lock:
            for start in range(0, len(ids), 500):
                chunk = ids[start : start + 500]
                marks = ",".join("?" * len(chunk))
                for row in self._conn.execute(
                    f"SELECT id, vec FROM items WHERE id IN ({marks}) AND vec IS NOT NULL AND vec_tag = ?", [*chunk, tag]
                ).fetchall():
                    found[row["id"]] = row["vec"]
        return found

    def count_without_vectors(self, tag: str) -> int:
        with self._lock:
            return int(self._conn.execute("SELECT COUNT(*) FROM items WHERE vec IS NULL OR vec_tag != ?", (tag,)).fetchone()[0])

    def set_article(self, item_id: int, text: str, state: str) -> None:
        """Keep the page text fetched for an item (``state``: 'ok' or 'failed', so a dead link is tried once)."""
        with self._lock:
            self._conn.execute("UPDATE items SET article = ?, article_state = ? WHERE id = ?", (text, state, int(item_id)))
            self._conn.commit()

    def mark_delivered(self, ids: Iterable[int]) -> None:
        ids = [int(i) for i in ids]
        if not ids:
            return
        with self._lock:
            self._conn.executemany("UPDATE items SET delivered = 1 WHERE id = ?", [(i,) for i in ids])
            self._conn.commit()

    def mark_read(self, ids: Optional[Iterable[int]] = None, *, feed: Optional[int] = None, group: str = "") -> int:
        """Mark items read: the given ids, or everything (optionally of one feed/group)."""
        with self._lock:
            if ids is not None:
                ids = [int(i) for i in ids]
                self._conn.executemany("UPDATE items SET read = 1 WHERE id = ?", [(i,) for i in ids])
                count = len(ids)
            else:
                where, params = ["read = 0"], []
                if feed is not None:
                    where.append("feed_id = ?")
                    params.append(feed)
                if group:
                    where.append("feed_id IN (SELECT id FROM feeds WHERE lower(group_name) = lower(?))")
                    params.append(group)
                count = self._conn.execute(f"UPDATE items SET read = 1 WHERE {' AND '.join(where)}", params).rowcount
            self._conn.commit()
        return count
