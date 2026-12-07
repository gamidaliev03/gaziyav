"""An expired download cleans only its own retained Modal result."""

import os
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace

from fastapi.testclient import TestClient

from studio import config, result_retention
from studio.api import Runtime, create_app
from studio.store import DictStore, LocalDict


NOW = 20_000
KEY = {"X-Studio-Key": "fixture-only"}


def make_client(tmp_path, monkeypatch, commit):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    monkeypatch.setattr(config, "RESULT_UNCLAIMED_TTL_SECONDS", 6000)
    monkeypatch.setattr(config, "RESULT_RECEIPT_GRACE_SECONDS", 120)
    monkeypatch.setattr(result_retention, "time", SimpleNamespace(time=lambda: NOW))
    store = DictStore("jobs", jobs=LocalDict())
    return TestClient(create_app(Runtime(
        store=store, spawn=lambda _: None, commit=commit, auth_key=KEY["X-Studio-Key"], mode="modal",
    ))), store


def add_result(store, job_id, *, retain=True):
    directory = config.OUT_DIR / job_id
    directory.mkdir(parents=True)
    (directory / "result.png").write_bytes(b"result")
    row = {
        "id": job_id, "status": "done", "created_at": NOW - 7100, "finished_at": NOW - 7000,
        "outputs": [{"rel": f"out/{job_id}/result.png", "bytes": 6}],
    }
    if retain:
        row["result_retention_policy"] = result_retention.RESULT_POLICY
    store.put(row)
    os.utime(directory, (NOW - 7000, NOW - 7000))
    return directory, row


def test_get_purges_only_the_expired_result_beyond_the_first_sweep_batch(tmp_path, monkeypatch):
    commits = []
    client, store = make_client(tmp_path, monkeypatch, lambda: commits.append(True))
    legacy = [add_result(store, f"older-{index:02d}", retain=False)[0] for index in range(32)]
    requested, row = add_result(store, "z-requested")
    unrelated, _ = add_result(store, "z-unrelated")
    receipt = {"received_at": NOW - 1000, "expires_at": NOW - 880}
    store.record_result_receipt(row["id"], receipt)
    local_copy = tmp_path / "editor-copy.png"
    local_copy.write_bytes(b"result")
    assert client.get("/api/stats", headers=KEY).status_code == 200
    assert requested.exists() and unrelated.exists()
    assert not commits

    rel = row["outputs"][0]["rel"]
    assert client.get(f"/api/files/{rel}").status_code == 401
    assert requested.exists()
    response = client.get(f"/api/files/{rel}", headers={**KEY, "Range": "bytes=0-2"})
    assert response.status_code == 410
    assert response.headers["Cache-Control"] == "private, no-store"
    assert not requested.exists()
    assert unrelated.exists() and all(directory.exists() for directory in legacy)
    assert local_copy.read_bytes() == b"result"
    assert client.get(f"/api/download/{rel}", headers=KEY).status_code == 410
    assert client.get(f"/api/jobs/{row['id']}", headers=KEY).json()["outputs"] == row["outputs"]
    assert store.get_result_receipt(row["id"]) == receipt
    assert len(commits) == 1


def test_another_get_retries_failed_commit_without_removing_the_directory_twice(tmp_path, monkeypatch):
    attempts = []
    removed = []
    rmtree = result_retention.shutil.rmtree

    def flaky_commit():
        attempts.append(True)
        if len(attempts) == 1:
            raise OSError("temporary volume failure")

    def remove(directory):
        removed.append(directory)
        return rmtree(directory)

    monkeypatch.setattr(result_retention.shutil, "rmtree", remove)
    client, store = make_client(tmp_path, monkeypatch, flaky_commit)
    directory, row = add_result(store, "expired")
    path = f"/api/download/{row['outputs'][0]['rel']}"

    assert client.get(path, headers=KEY).status_code == 410
    assert not directory.exists()
    assert len(attempts) == 1
    assert client.get(path, headers=KEY).status_code == 410
    assert client.get(path, headers=KEY).status_code == 410
    assert len(attempts) == 2
    assert removed == [directory]


def test_other_output_alias_cannot_delete_the_expired_directory(tmp_path, monkeypatch):
    commits = []
    client, store = make_client(tmp_path, monkeypatch, lambda: commits.append(True))
    expired, row = add_result(store, "expired")
    other, _ = add_result(store, "other", retain=False)
    (other / "link.png").symlink_to(expired / "result.png")
    (config.OUT_DIR / "alias").symlink_to(expired, target_is_directory=True)

    assert client.get("/api/files/out/other/link.png", headers=KEY).status_code == 410
    assert client.get("/api/files/out/alias/result.png", headers=KEY).status_code == 410
    assert expired.exists() and other.exists()
    assert not commits

    rel = row["outputs"][0]["rel"]
    assert client.get(f"/api/files/{rel}", headers=KEY).status_code == 410
    assert not expired.exists() and other.exists()
    assert len(commits) == 1


def test_get_retries_commit_when_only_the_marker_proved_expiry(tmp_path, monkeypatch):
    attempts = []

    def flaky_commit():
        attempts.append(True)
        if len(attempts) == 1:
            raise OSError("temporary volume failure")

    client, _ = make_client(tmp_path, monkeypatch, flaky_commit)
    folder = config.OUT_DIR / "pruned-job"
    folder.mkdir(parents=True)
    (folder / "result.png").write_bytes(b"result")
    result_retention.write_marker({"id": folder.name, "result_retention_policy": 1}, NOW - 7000)
    path = f"/api/files/out/{folder.name}/result.png"

    assert client.get(path, headers=KEY).status_code == 410
    assert not folder.exists()
    assert len(attempts) == 1
    assert client.get(path, headers=KEY).status_code == 410
    assert len(attempts) == 2
    assert client.get(path, headers=KEY).status_code == 404
    assert len(attempts) == 2


def test_expired_read_waits_for_sweep_commit_before_deleting(tmp_path, monkeypatch):
    commits = []
    commit_entered = Event()
    release_commit = Event()
    purge_entered = Event()

    def commit():
        commits.append(True)
        if len(commits) == 1:
            commit_entered.set()
            assert release_commit.wait(5)

    purge = result_retention.ResultRetention.purge_expired

    def observe_purge(retention, job_id):
        purge_entered.set()
        return purge(retention, job_id)

    monkeypatch.setattr(result_retention.ResultRetention, "purge_expired", observe_purge)
    client, store = make_client(tmp_path, monkeypatch, commit)
    swept, _ = add_result(store, "first")
    for index in range(31):
        add_result(store, f"older-{index:02d}", retain=False)
    requested, row = add_result(store, "z-requested")
    path = f"/api/files/{row['outputs'][0]['rel']}"

    with ThreadPoolExecutor(max_workers=2) as requests:
        sweep = requests.submit(client.get, "/api/stats", headers=KEY)
        try:
            assert commit_entered.wait(5)
            read = requests.submit(client.get, path, headers=KEY)
            assert purge_entered.wait(5)
            assert not swept.exists()
            assert requested.exists()
            assert len(commits) == 1
        finally:
            release_commit.set()
        assert sweep.result(timeout=5).status_code == 200
        assert read.result(timeout=5).status_code == 410
    assert not requested.exists()
    assert len(commits) == 2
