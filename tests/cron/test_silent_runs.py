"""A run with nothing to report is marked, so that the desktop app does not announce it."""

import pytest

from cron import jobs, scheduler


@pytest.fixture
def job(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs, "CRON_DIR", tmp_path)
    monkeypatch.setattr(jobs, "JOBS_FILE", tmp_path / "jobs.json")
    monkeypatch.setattr(jobs, "OUTPUT_DIR", tmp_path / "output")
    return jobs.create_job(prompt="news", schedule="every 1h", deliver="local")


@pytest.mark.parametrize(
    "result, silent, status",
    [
        ((True, "doc", "Two new items", None), False, "ok"),
        ((True, "doc", "[SILENT]", None), True, "ok"),
        ((True, "doc", "", None), False, "error"),
        ((False, "doc", "", "boom"), False, "error"),
    ],
)
def test_only_a_run_with_nothing_to_report_is_silent(job, monkeypatch, result, silent, status):
    monkeypatch.setattr(scheduler, "run_job", lambda _job: result)
    scheduler.run_one_job(job)
    after = jobs.get_job(job["id"])
    assert (after["last_silent"], after["last_status"]) == (silent, status)
