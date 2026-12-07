"""Output ACK/expiry only affects versioned Gaziyav results."""

import os
import time
from types import SimpleNamespace

from fastapi.testclient import TestClient

from studio import config, result_retention
from studio.api import Runtime, create_app
from studio.store import DictStore, LocalDict


def test_complete_receipt_is_idempotent_and_purges_after_grace(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    monkeypatch.setattr(config, "RESULT_UNCLAIMED_TTL_SECONDS", 6000)
    monkeypatch.setattr(config, "RESULT_RECEIPT_GRACE_SECONDS", 120)

    clock = time.time()
    monkeypatch.setattr(result_retention, "time", SimpleNamespace(time=lambda: clock))
    store = DictStore("jobs", jobs=LocalDict())
    commits = []
    client = TestClient(create_app(Runtime(store=store, spawn=lambda _: None, commit=lambda: commits.append(True))))

    folder = config.OUT_DIR / "finished"
    legacy = config.OUT_DIR / "legacy"
    novel = config.OUT_DIR / "unclaimed-without-row"
    upload = tmp_path / "uploads" / "source.bin"
    for directory in (folder, legacy, novel, upload.parent):
        directory.mkdir(parents=True, exist_ok=True)
    upload.write_bytes(b"source")
    (folder / "first.png").write_bytes(b"first")
    (folder / "second.png").write_bytes(b"second")
    (legacy / "original.png").write_bytes(b"legacy")
    (novel / "result.png").write_bytes(b"unclaimed")
    result_retention.write_marker({"id": novel.name, "result_retention_policy": 1}, clock - 6100)
    for directory in (folder, legacy, novel):
        os.utime(directory, (clock - 200, clock - 200))

    outputs = [
        {"rel": "out/finished/first.png", "bytes": 5},
        {"rel": "out/finished/second.png", "bytes": 6},
    ]
    store.put({
        "id": folder.name, "status": "done", "result_retention_policy": 1,
        "created_at": clock - 2, "finished_at": clock - 1, "outputs": outputs,
    })
    store.put({"id": legacy.name, "status": "done", "finished_at": clock - 6100})
    receipt = f"/api/jobs/{folder.name}/result-receipt"

    assert client.post(receipt, json={"outputs": outputs[:1]}).status_code == 400
    accepted = client.post(receipt, json={"outputs": outputs})
    assert accepted.status_code == 200
    assert client.get(f"/api/files/{outputs[0]['rel']}").content == b"first"

    clock += 61
    assert client.post(receipt, json={"outputs": outputs}).json() == accepted.json()
    assert client.get("/api/stats").status_code == 200
    assert folder.exists()
    assert not novel.exists()
    clock += 61
    assert folder.exists()
    denied = client.get(f"/api/files/{outputs[0]['rel']}", headers={"Range": "bytes=0-1"})
    assert denied.status_code == 410
    assert denied.headers["Cache-Control"] == "private, no-store"
    assert client.get(f"/api/download/{outputs[1]['rel']}").status_code == 410
    assert client.get("/api/files/out//finished/first.png").status_code == 410
    assert client.get("/api/files/out/legacy/original.png").content == b"legacy"
    assert client.get("/api/stats").status_code == 200
    assert not folder.exists()
    assert client.get(f"/api/files/{outputs[0]['rel']}").status_code == 410
    assert client.get(f"/api/jobs/{folder.name}").json()["outputs"] == outputs
    assert legacy.exists()
    assert upload.exists()
    assert len(commits) == 2


def test_cold_web_containers_continue_past_old_unmanaged_output(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "OUT_DIR", tmp_path)
    monkeypatch.setattr(config, "RESULT_UNCLAIMED_TTL_SECONDS", 600)
    monkeypatch.setattr(config, "RESULT_RECEIPT_GRACE_SECONDS", 60)
    clock = time.time()
    shared = LocalDict()
    for n in range(34):
        folder = tmp_path / f"batch-{n:03d}"
        folder.mkdir()
        (folder / "clip.wav").write_bytes(b"paid result")
        os.utime(folder, (clock - 700, clock - 700))
    store = DictStore("jobs", jobs=shared)
    last = "batch-033"
    store.put({"id": last, "status": "done", "result_retention_policy": 1, "finished_at": clock - 650})
    first = result_retention.ResultRetention(store, None)
    first.sweep()
    assert (tmp_path / last / "clip.wav").exists()
    # Simulate scale-to-zero: both the web service and its store wrapper are rebuilt.
    second = result_retention.ResultRetention(DictStore("jobs", jobs=shared), None)
    second.sweep()
    assert not (tmp_path / last).exists()
    assert (tmp_path / "batch-000" / "clip.wav").read_bytes() == b"paid result"
    assert store.get(last)["status"] == "done"
