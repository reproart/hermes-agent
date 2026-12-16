"""Real-git check of the update fetch refspec on a tag-pinned checkout.

The desktop installer clones ``--depth 1 --branch <ref>``, which is
``--single-branch``: the remote's fetch refspec then covers only <ref>. A bare
``git fetch origin main`` on such a checkout never creates ``origin/main``, so
update checks compared against nothing ("latest version") and
``checkout -B main origin/main`` could not work. No mocks: real repos.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from hermes_cli.main import _tracking_refspec


def git(cwd: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=cwd, check=True, capture_output=True, text=True,
        env={"GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_SYSTEM": "/dev/null", "PATH": __import__("os").environ["PATH"],
             "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"},
    ).stdout.strip()


@pytest.fixture
def pinned_checkout(tmp_path: Path):
    origin = tmp_path / "origin"
    origin.mkdir()
    git(origin, "init", "-q", "-b", "main")
    (origin / "f").write_text("1")
    git(origin, "add", "f")
    git(origin, "commit", "-qm", "one")
    git(origin, "tag", "release-1")
    pinned = git(origin, "rev-parse", "HEAD")

    # A clone the way the installer makes it for a tag-stamped build.
    clone = tmp_path / "clone"
    git(tmp_path, "clone", "-q", "--depth", "1", "--branch", "release-1", f"file://{origin}", str(clone))

    # Upstream moves on after the app was built.
    (origin / "f").write_text("2")
    git(origin, "commit", "-qam", "two")
    return origin, clone, pinned


def test_bare_branch_fetch_does_not_create_the_tracking_ref(pinned_checkout) -> None:
    """The bug this guards: the unscoped-by-refspec fetch leaves nothing to compare to."""
    _, clone, _ = pinned_checkout

    git(clone, "fetch", "-q", "origin", "main")

    with pytest.raises(subprocess.CalledProcessError):
        git(clone, "rev-parse", "--verify", "--quiet", "origin/main")


def test_tracking_refspec_makes_origin_branch_resolvable_and_comparable(pinned_checkout) -> None:
    origin, clone, pinned = pinned_checkout

    git(clone, "fetch", "-q", "origin", _tracking_refspec("main"))

    assert git(clone, "rev-parse", "origin/main") == git(origin, "rev-parse", "main")
    # The pinned checkout is behind by exactly the new upstream commit...
    assert git(clone, "rev-list", "HEAD..origin/main", "--count") == "1"
    # ...and the update's `checkout -B main origin/main` now works from a detached HEAD.
    git(clone, "checkout", "-q", "-B", "main", "origin/main")
    assert git(clone, "rev-parse", "HEAD") == git(origin, "rev-parse", "main")
    assert git(clone, "rev-parse", "HEAD") != pinned


def test_refspec_is_scoped_to_one_branch() -> None:
    assert _tracking_refspec("main") == "+refs/heads/main:refs/remotes/origin/main"
    assert "*" not in _tracking_refspec("feature/x")
