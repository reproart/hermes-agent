"""The weekly copy, and getting things back from it."""

import json
import os
import sqlite3
import time
import zipfile
from datetime import datetime
from pathlib import Path

import pytest
import yaml

from hermes_cli import auto_backup, backup
from hermes_cli.main import cmd_import


@pytest.fixture
def root(tmp_path, monkeypatch):
    home = tmp_path / "user"
    root = home / ".hermes"
    root.mkdir(parents=True)
    monkeypatch.setattr(Path, "home", lambda: home)
    monkeypatch.setenv("HERMES_HOME", str(root))
    (root / "config.yaml").write_text("# mine\nmodel: {default: m}\n", encoding="utf-8")
    (root / ".env").write_text("KEY=1\n", encoding="utf-8")
    write_db(root / "state.db", "before")
    return root


@pytest.fixture
def notes(root):
    folder = root.parent / "Notes"
    (folder / "Дом").mkdir(parents=True)
    (folder / "Дом" / "План.md").write_text("старый план", encoding="utf-8")
    (folder / "photo.jpg").write_bytes(b"jpg")
    (folder / ".hidden.md").write_text("x", encoding="utf-8")
    (folder / "film.mov").write_bytes(b"mov")
    use_notes(root, folder)
    return folder


def write_db(path, value):
    with sqlite3.connect(path) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE IF NOT EXISTS t (v TEXT)")
        db.execute("DELETE FROM t")
        db.execute("INSERT INTO t VALUES (?)", (value,))
    db.close()


def read_db(path):
    db = sqlite3.connect(path)
    try:
        return db.execute("SELECT v FROM t").fetchone()[0]
    finally:
        db.close()


def use_notes(home, *folders):
    with open(home / "config.yaml", "a", encoding="utf-8") as config:
        config.write(yaml.safe_dump({"semantic_search": {"folders": [str(f) for f in folders]}}))


def names(archive):
    with zipfile.ZipFile(archive) as zf:
        return set(zf.namelist())


def test_a_copy_holds_the_data_and_the_notes_but_not_what_is_rebuilt(root, notes):
    for path in ("models/big/model.bin", "logs/agent.log", "profiles/work/semantic/index.npz", "profiles/work/memories/USER.md",
                 "skills/mine/cache/data.json", "skills/x/hermes-agent/SKILL.md"):
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_text("x", encoding="utf-8")

    path = auto_backup.create()

    held = names(path)
    assert {"config.yaml", ".env", "state.db", "profiles/work/memories/USER.md", "skills/mine/cache/data.json",
            "skills/x/hermes-agent/SKILL.md"} <= held
    assert {n for n in held if n.startswith(backup.NOTES_DIR)} == {
        "notes-folders/1-Notes/Дом/План.md", "notes-folders/1-Notes/photo.jpg"}
    assert not any(n.startswith(("models/", "logs/", "profiles/work/semantic/", "backups/")) for n in held)
    assert path.stat().st_mode & 0o077 == 0
    [copy] = auto_backup.copies()
    assert (copy["path"], copy["kind"], copy["notes"], copy["left_out"]) == (str(path), "hermes-auto", 2, 0)


def test_notes_folders_of_all_profiles_count_once_and_broad_ones_never(root, notes):
    work = root / "profiles" / "work"
    work.mkdir(parents=True)
    use_notes(work, notes / "Дом", notes, root.parent, root / "skills", "/")
    assert auto_backup.note_folders() == [notes]


def test_a_missing_folder_is_an_error_and_is_not_created(root):
    disk = root.parent / "Disk"
    disk.mkdir()
    auto_backup.save_settings(folder=str(disk))
    assert (root / "config.yaml").read_text(encoding="utf-8").startswith("# mine\n")
    disk.rmdir()

    with pytest.raises(auto_backup.BackupError) as failure:
        auto_backup.create()

    assert failure.value.code == "folder" and not disk.exists()
    assert auto_backup.overview()["last_error"]["code"] == "folder"
    assert not auto_backup.is_due()
    assert auto_backup.is_due(time.time() + auto_backup.RETRY + 1)


def test_no_half_written_copy_is_left_behind(root, monkeypatch):
    def fail(*_args):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(backup, "_add_file", fail)
    with pytest.raises(auto_backup.BackupError) as failure:
        auto_backup.create()
    assert failure.value.code == "space"
    assert auto_backup.copies() == [] and not list((root / "backups").glob("*.part"))
    assert not auto_backup.is_running()


def test_weekly_rhythm(root):
    assert auto_backup.is_due()
    auto_backup.create()
    assert not auto_backup.is_due()
    assert auto_backup.is_due(time.time() + auto_backup.EVERY)
    auto_backup.save_settings(weekly=False)
    assert not auto_backup.is_due(time.time() + auto_backup.EVERY)


def test_only_one_copy_at_a_time(root):
    with auto_backup._alone(), pytest.raises(auto_backup.BackupError) as failure:
        auto_backup.create()
    assert failure.value.code == "busy"
    # Someone else's running copy is no failure of ours.
    assert auto_backup.overview()["last_error"] is None


def test_old_copies_go_but_todays_never_push_out_older_weeks(root):
    folder = root / "backups"
    folder.mkdir()

    def add(days_ago):
        stamp = datetime.fromtimestamp(time.time() - days_ago * 86400).strftime(auto_backup._STAMP)
        (folder / f"hermes-auto-{stamp}.zip").write_bytes(b"")

    for days_ago in (0.1, 0.2, 0.3, 0.4, 0.5):
        add(days_ago)
    auto_backup._prune(folder, "hermes-auto")
    assert len(auto_backup.copies()) == 5

    for days_ago in (7.5, 14.5):
        add(days_ago)
    mine = folder / "hermes-auto-mine.zip"
    mine.write_bytes(b"")
    auto_backup._prune(folder, "hermes-auto")
    assert len(auto_backup.copies()) == 5 and mine.exists()


def test_notes_come_back_without_touching_what_is_there(root, notes):
    (notes / "same.md").write_text("то же", encoding="utf-8")
    (notes / "gone.md").write_text("удалена", encoding="utf-8")
    archive = auto_backup.create()
    (notes / "gone.md").unlink()
    (notes / "Дом" / "План.md").write_text("новый план", encoding="utf-8")

    result = auto_backup.restore_notes(archive)

    assert (result["restored"], result["unchanged"], result["aside"]) == (1, 2, 1)
    assert (notes / "gone.md").read_text(encoding="utf-8") == "удалена"
    assert (notes / "Дом" / "План.md").read_text(encoding="utf-8") == "новый план"
    older = Path(result["aside_folder"]) / "1-Notes" / "Дом" / "План.md"
    assert older.read_text(encoding="utf-8") == "старый план"


def test_notes_paths_cannot_leave_their_folder(root, notes, tmp_path):
    archive = tmp_path / "evil.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr(backup.MANIFEST_NAME, json.dumps({"notes": [{"folder": str(notes), "inside": "notes-folders/1-Notes"}]}))
        zf.writestr("notes-folders/1-Notes/../../out.md", "x")
    with pytest.raises(auto_backup.BackupError):
        auto_backup.restore_notes(archive)
    assert not (notes.parent.parent / "out.md").exists() and not (notes.parent / "out.md").exists()


def restore(archive, **over):
    from argparse import Namespace

    cmd_import(Namespace(zipfile=str(archive), force=True, safely=True, **over))


def test_restoring_under_an_open_database_keeps_it_whole(root, notes):
    archive = auto_backup.create()
    write_db(root / "state.db", "after")
    open_elsewhere = sqlite3.connect(root / "state.db")
    assert open_elsewhere.execute("SELECT v FROM t").fetchone()[0] == "after"

    restore(archive)

    assert open_elsewhere.execute("SELECT v FROM t").fetchone()[0] == "before"
    open_elsewhere.close()
    assert read_db(root / "state.db") == "before"
    assert not (root / backup.NOTES_DIR).exists() and not (root / backup.MANIFEST_NAME).exists()
    # The way back.
    safety = next(c for c in auto_backup.copies() if c["kind"] == "before-restore")
    restore(safety["path"])
    assert read_db(root / "state.db") == "after"


def test_the_copy_being_restored_is_not_cleaned_away(root):
    first = auto_backup.make_safety_copy(Path())
    write_db(root / "state.db", "after")
    for _ in range(auto_backup.SAFETY_KEEP - 1):
        auto_backup.make_safety_copy(Path())
    restore(first)
    assert read_db(root / "state.db") == "before"


def test_a_damaged_database_is_replaced(root):
    archive = auto_backup.create()
    (root / "state.db").write_bytes(b"garbage" * 1000)
    from argparse import Namespace

    cmd_import(Namespace(zipfile=str(archive), force=True))
    assert read_db(root / "state.db") == "before"


def test_running_gateways_stop_first_and_start_again(root, monkeypatch):
    from hermes_cli import gateway

    running = [gateway.ProfileGatewayProcess(profile=p, path=root, pid=n) for p, n in (("default", 11), ("work", 12))]
    calls = []

    def run(command, **_kwargs):
        calls.append(command[command.index("hermes_cli.main") + 1:])
        if command[-1] == "stop":
            running[:] = [r for r in running if (r.profile == "work") != ("work" in command)]
        return type("Done", (), {"returncode": 0})

    monkeypatch.setattr(gateway, "find_profile_gateway_processes", lambda: list(running))
    monkeypatch.setattr(gateway, "_get_service_pids", lambda: {11})
    monkeypatch.setattr(gateway, "launch_detached_profile_gateway_restart", lambda *a: calls.append(a))
    monkeypatch.setattr(auto_backup.subprocess, "run", run)

    with pytest.raises(SystemExit):
        restore(root / "missing.zip")

    assert calls == [["gateway", "stop"], ["--profile", "work", "gateway", "stop"], ["gateway", "start"], ("work", 12)]


def test_api(root, notes):
    from starlette.testclient import TestClient

    from hermes_cli.web_server import _SESSION_HEADER_NAME, _SESSION_TOKEN, app

    client = TestClient(app)
    client.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    assert client.get("/api/backup").json()["note_folders"] == [str(notes)]
    assert client.put("/api/backup", json={"folder": str(root / "nope")}).status_code == 400
    assert client.put("/api/backup", json={"weekly": False}).json()["weekly"] is False

    assert client.post("/api/backup/run").json() == {"ok": True}
    deadline = time.time() + 15
    while not (copies := client.get("/api/backup").json()["copies"]) and time.time() < deadline:
        time.sleep(0.05)
    os.unlink(notes / "photo.jpg")
    assert client.post("/api/backup/restore-notes", json={"archive": copies[0]["path"]}).json()["restored"] == 1
    assert client.post("/api/backup/restore-notes", json={"archive": str(notes / "nope.zip")}).status_code == 400
