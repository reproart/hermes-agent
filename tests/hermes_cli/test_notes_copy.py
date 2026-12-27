"""The copy of the notes folders kept on another computer (for training a model on the notes there)."""

import os
import shutil
import subprocess
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

from hermes_cli import notes_copy


@pytest.fixture
def root(tmp_path, monkeypatch):
    home = tmp_path / "user"
    root = home / ".hermes"
    root.mkdir(parents=True)
    monkeypatch.setattr(Path, "home", lambda: home)
    monkeypatch.setenv("HERMES_HOME", str(root))
    (root / "config.yaml").write_text("# mine\nmodel: {default: m}\n", encoding="utf-8")
    return root


def use_notes(root, *folders):
    with open(root / "config.yaml", "a", encoding="utf-8") as config:
        config.write(yaml.safe_dump({"semantic_search": {"folders": [str(f) for f in folders]}}))


@pytest.fixture
def notes(root):
    folder = root.parent / "Notes"
    (folder / "Дом" / ".learn").mkdir(parents=True)
    (folder / "Дом" / "План.md").write_text("план", encoding="utf-8")
    (folder / "Дом" / ".learn" / "План.md.json").write_text('{"questions": []}', encoding="utf-8")
    (folder / "Дом" / "План.md.backup").write_text("old", encoding="utf-8")
    (folder / ".Trash").mkdir()
    (folder / ".Trash" / "gone.md").write_text("x", encoding="utf-8")
    (folder / ".Счётчики.md.icloud").write_text("placeholder", encoding="utf-8")
    os.utime(folder / "Дом" / "План.md", (1_800_000_000, 1_800_000_000))
    use_notes(root, folder)
    return folder


def test_settings_default_to_off_and_keep_the_users_config(root):
    assert notes_copy.settings() == {"target": "", "every_hours": 6}
    notes_copy.save_settings(target="andrew@192.168.0.248:.cache/gb10-train/notes/library", every_hours=3)
    assert notes_copy.settings() == {"target": "andrew@192.168.0.248:.cache/gb10-train/notes/library", "every_hours": 3}
    assert (root / "config.yaml").read_text(encoding="utf-8").startswith("# mine")


@pytest.mark.parametrize(
    "target",
    ["spark:notes; rm -rf ~", "spark:my notes", "relative/folder", "user@host:$(id)", "ftp://host/x"],
)
def test_a_target_a_remote_shell_could_misread_is_refused(root, target):
    with pytest.raises(notes_copy.CopyError) as err:
        notes_copy.save_settings(target=target)
    assert err.value.code == "target"
    assert notes_copy.settings()["target"] == ""


def test_hours_out_of_range_are_refused(root):
    with pytest.raises(notes_copy.CopyError):
        notes_copy.save_settings(every_hours=0)


def test_plan_one_folder_goes_into_the_target_several_each_into_its_own(tmp_path):
    a, b = tmp_path / "Notes", tmp_path / "Work"
    one = notes_copy.plan("andrew@spark:.cache/lib/", [a])
    assert one[0] == [*notes_copy.SSH, "andrew@spark", "mkdir", "-p", "--", ".cache/lib"]
    assert one[1][:3] == ["rsync", "-a", "--delete"] and one[1][-2:] == [f"{a}/", "andrew@spark:.cache/lib/"]
    assert "--include" in one[1] and ".learn/" in one[1] and "*.backup" in one[1]
    two = notes_copy.plan("/Volumes/share/lib", [a, b])
    assert [c[-1] for c in two if c[0] == "rsync"] == ["/Volumes/share/lib/Notes/", "/Volumes/share/lib/Work/"]


def test_copy_runs_the_plan_and_records_success(root, notes, monkeypatch):
    notes_copy.save_settings(target="andrew@spark:lib")
    ran = []
    monkeypatch.setattr(notes_copy.shutil, "which", lambda name: "/usr/bin/" + name)
    out = notes_copy.copy(run=lambda cmd, **kw: ran.append(cmd) or SimpleNamespace(returncode=0, stdout="", stderr=""))
    assert out["folders"] == 1 and [c[0] for c in ran] == ["ssh", "rsync"]
    state = notes_copy.overview()
    assert state["last_error"] is None and state["last_success_at"] and state["running"] is False


@pytest.mark.parametrize(
    "stderr,code",
    [
        ("andrew@spark: Permission denied (publickey,password).\nrsync: connection unexpectedly closed", "ssh"),
        ("ssh: Could not resolve hostname spark: nodename nor servname provided", "unreachable"),
        ("bash: rsync: command not found", "remote_rsync"),
        ("rsync error: some files could not be transferred (code 23)", "other"),
    ],
)
def test_a_failed_copy_is_recorded_with_a_code_the_app_can_explain(root, notes, monkeypatch, stderr, code):
    notes_copy.save_settings(target="andrew@spark:lib")
    monkeypatch.setattr(notes_copy.shutil, "which", lambda name: "/usr/bin/" + name)
    with pytest.raises(notes_copy.CopyError) as err:
        notes_copy.copy(run=lambda cmd, **kw: SimpleNamespace(returncode=255, stdout="", stderr=stderr))
    assert err.value.code == code
    assert notes_copy.read_state()["last_error"]["code"] == code


def test_nothing_to_copy_without_a_target_or_folders(root):
    with pytest.raises(notes_copy.CopyError) as err:
        notes_copy.copy()
    assert err.value.code == "target"
    notes_copy.save_settings(target="/tmp/x")
    with pytest.raises(notes_copy.CopyError) as err:
        notes_copy.copy()
    assert err.value.code == "folders"


def test_due_after_every_hours_and_retried_after_a_failure(root):
    assert notes_copy.is_due() is False  # off
    notes_copy.save_settings(target="/tmp/x", every_hours=6)
    assert notes_copy.is_due() is True  # never copied
    now = time.time()
    notes_copy._update_state(last_success_at=now - 3600, last_try_at=now - 3600)
    assert notes_copy.is_due(now) is False
    notes_copy._update_state(last_success_at=now - 7 * 3600, last_try_at=now - 600)  # failed 10 minutes ago
    assert notes_copy.is_due(now) is False
    assert notes_copy.is_due(now + notes_copy.RETRY) is True


@pytest.mark.skipif(shutil.which("rsync") is None, reason="rsync is not installed")
def test_a_real_local_copy_mirrors_notes_learn_files_and_dates_but_not_the_rest(root, notes, tmp_path):
    target = tmp_path / "spark" / "library"
    notes_copy.save_settings(target=str(target))
    (target / "stale.md").parent.mkdir(parents=True)
    (target / "stale.md").write_text("deleted on the Mac", encoding="utf-8")
    notes_copy.copy(run=subprocess.run)
    got = sorted(str(p.relative_to(target)) for p in target.rglob("*") if p.is_file())
    assert got == [".Счётчики.md.icloud", "Дом/.learn/План.md.json", "Дом/План.md"]
    assert int((target / "Дом" / "План.md").stat().st_mtime) == 1_800_000_000


@pytest.fixture
def client(monkeypatch, _isolate_hermes_home):
    try:
        from starlette.testclient import TestClient
    except ImportError:
        pytest.skip("fastapi/starlette not installed")
    import hermes_state
    from hermes_constants import get_hermes_home
    from hermes_cli.web_server import app, _SESSION_HEADER_NAME, _SESSION_TOKEN

    monkeypatch.setattr(hermes_state, "DEFAULT_DB_PATH", get_hermes_home() / "state.db")
    test_client = TestClient(app)
    test_client.headers[_SESSION_HEADER_NAME] = _SESSION_TOKEN
    return test_client


def test_endpoints_read_and_change_the_settings(client):
    got = client.get("/api/notes/copy")
    assert got.status_code == 200 and got.json()["target"] == "" and got.json()["running"] is False
    ok = client.put("/api/notes/copy", json={"target": "andrew@spark:lib", "every_hours": 12})
    assert ok.status_code == 200 and ok.json()["target"] == "andrew@spark:lib" and ok.json()["every_hours"] == 12
    assert client.put("/api/notes/copy", json={"target": "spark:a b"}).status_code == 400
