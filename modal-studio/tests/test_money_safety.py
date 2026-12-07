"""Money-safety regressions: duplicate submits, stuck jobs and cancel semantics."""

import time

import pytest
from fastapi.testclient import TestClient

from studio import config, registry
from studio.api import Runtime, create_app
from studio.store import MemoryStore


def make_client(tmp_path, monkeypatch, *, mode="test", auth_key="", spawn=None, cancel=None):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    config.ensure_dirs()
    store = MemoryStore()
    runtime = Runtime(
        store=store,
        spawn=spawn or (lambda job_id: "fc-test"),
        mode=mode,
        auth_key=auth_key,
        cancel=cancel,
    )
    return TestClient(create_app(runtime)), store


def submit(client, key=None, model_id="h3-image-quick", params=None, headers=None):
    body = {"model_id": model_id, "params": params or {"prompt": "test"}}
    if key is not None:
        body["meta"] = {"idempotencyKey": key}
    return client.post("/api/jobs", json=body, headers=headers or {})


def test_identical_retries_buy_one_job(tmp_path, monkeypatch):
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, spawn=lambda job_id: spawned.append(job_id) or "fc-test")
    first = submit(client, key="sha256-same-request")
    assert first.status_code == 200
    job = first.json()
    assert job["idempotency_key"] == "sha256-same-request"
    assert job["meta"]["idempotencyKey"] == "sha256-same-request"
    second = submit(client, key="sha256-same-request")
    assert second.status_code == 200
    assert second.json()["id"] == job["id"]
    assert second.json()["deduplicated"] is True
    assert spawned == [job["id"]]
    assert len(store.list(20)) == 1


def test_concurrent_style_retry_after_submit_returns_same_job(tmp_path, monkeypatch):
    spawned = []
    client, _ = make_client(tmp_path, monkeypatch, spawn=lambda job_id: spawned.append(job_id) or "fc-test")
    for _index in range(3):
        response = submit(client, key="retry-key")
        assert response.status_code == 200
    assert len(spawned) == 1


def test_submit_without_key_still_creates_one_job_per_request(tmp_path, monkeypatch):
    spawned = []
    client, _ = make_client(tmp_path, monkeypatch, spawn=lambda job_id: spawned.append(job_id) or "fc-test")
    ids = {submit(client).json()["id"] for _index in range(2)}
    assert len(ids) == 2
    assert len(spawned) == 2


def test_done_job_is_deduplicated_within_ttl_only(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "IDEMPOTENCY_DONE_TTL_SECONDS", 600)
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, spawn=lambda job_id: spawned.append(job_id) or "fc-test")
    job = submit(client, key="done-key").json()
    store.update(job["id"], status="done", stage="Готово", progress=1.0, finished_at=time.time(), cost_usd=0.01, outputs=[])
    again = submit(client, key="done-key")
    assert again.json()["id"] == job["id"]
    assert again.json()["deduplicated"] is True
    assert len(spawned) == 1
    # An old finished job must not block a deliberate second generation.
    store.update(job["id"], finished_at=time.time() - 900)
    fresh = submit(client, key="done-key")
    assert fresh.status_code == 200
    assert fresh.json()["id"] != job["id"]
    assert len(spawned) == 2


def test_failed_or_canceled_job_is_retried_as_a_new_job(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DAILY_CAP_USD", 5.0)
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, spawn=lambda job_id: spawned.append(job_id) or "fc-test")
    for terminal in ("error", "canceled"):
        key = f"retry-after-{terminal}"
        job = submit(client, key=key).json()
        store.update(job["id"], status=terminal, finished_at=time.time())
        retried = submit(client, key=key)
        assert retried.status_code == 200
        assert retried.json()["id"] != job["id"]
    assert len(spawned) == 4


def test_same_key_for_another_model_is_a_new_request(tmp_path, monkeypatch):
    spawned = []
    client, _ = make_client(tmp_path, monkeypatch, spawn=lambda job_id: spawned.append(job_id) or "fc-test")
    first = submit(client, key="mixed")
    assert first.status_code == 200
    response = submit(client, key="mixed", model_id="qwen3-tts", params={"tts_text": "hello"})
    assert response.status_code == 200
    assert response.json()["id"] != first.json()["id"]
    same_model = submit(client, key="mixed")
    assert same_model.json()["id"] == first.json()["id"]
    assert len(spawned) == 2


def test_stale_running_job_is_closed_with_its_cost(tmp_path, monkeypatch):
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, spawn=lambda job_id: spawned.append(job_id) or "fc-test")
    job = submit(client).json()
    monkeypatch.setattr(config, "STALE_JOB_GRACE_SECONDS", 60)
    started = time.time() - 2000
    store.update(job["id"], status="running", started_at=started, stage="Генерация", gpu_seconds=0.0)
    before = store.committed_today()
    assert before == job["cost_limit_usd"]
    polled = client.get(f"/api/jobs/{job['id']}")
    assert polled.status_code == 200
    closed = polled.json()
    assert closed["status"] == "error"
    assert "остановлена сервером" in closed["error"]
    assert closed["cost_usd"] > 0
    assert closed["cost_usd"] <= closed["cost_limit_usd"]
    assert closed["gpu_seconds"] > 0
    assert store.committed_today() == pytest.approx(closed["cost_usd"])
    # The remote call cannot be cancelled anymore; the row is terminal and stable.
    assert client.post(f"/api/jobs/{job['id']}/cancel").json()["status"] == "error"


def test_stale_reservation_does_not_block_the_daily_cap(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch)
    monkeypatch.setattr(config, "DAILY_CAP_USD", 0.4)
    monkeypatch.setattr(config, "STALE_JOB_GRACE_SECONDS", 60)
    now = time.time()
    store.put(
        {
            "id": "stale-job",
            "model_id": "h3-image-quick",
            "status": "running",
            "gpu": "A100-80GB",
            "created_at": now - 200,
            "started_at": now - 200,
            "timeout_seconds": 60,
            "cost_limit_usd": 5.0,
            "cost_estimate": 3.0,
            "cost_usd": 0.0,
        }
    )
    blocked = submit(client)
    assert blocked.status_code == 200, blocked.json()
    assert store.get("stale-job")["status"] == "error"


def test_cancel_after_done_returns_the_done_job(tmp_path, monkeypatch):
    canceled = []
    client, store = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    job = submit(client).json()
    store.update(job["id"], status="done", finished_at=time.time(), outputs=[])
    response = client.post(f"/api/jobs/{job['id']}/cancel")
    assert response.status_code == 200
    assert response.json()["status"] == "done"
    assert canceled == []


def test_cancel_retries_with_the_gpu_function_call_after_cpu_handoff(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    config.ensure_dirs()
    store = MemoryStore()

    def cancel(function_call_id):
        calls.append(function_call_id)
        current = store.list(20)[0]
        if function_call_id == "fc-cpu-preprocess":
            store.update(current["id"], modal_function_call_id="fc-gpu-lipsync")
            raise RuntimeError("already finished")
        assert function_call_id == "fc-gpu-lipsync"

    runtime = Runtime(store=store, spawn=lambda job_id: "fc-cpu-preprocess", mode="modal", auth_key="secret", cancel=cancel)
    client = TestClient(create_app(runtime))
    job = submit(client, model_id="h3-image-quick", params={"prompt": "test"}, headers={"X-Studio-Key": "secret"})
    assert job.status_code == 200
    job_id = job.json()["id"]
    response = client.post(f"/api/jobs/{job_id}/cancel", headers={"X-Studio-Key": "secret"})
    assert response.status_code == 200, response.json()
    assert response.json()["status"] == "canceled"
    assert calls == ["fc-cpu-preprocess", "fc-gpu-lipsync"]


def test_cancel_failure_still_reports_problem_without_lying(tmp_path, monkeypatch):
    def cancel(function_call_id):
        raise RuntimeError("control plane unavailable")

    client, store = make_client(tmp_path, monkeypatch, cancel=cancel)
    job = submit(client).json()
    response = client.post(f"/api/jobs/{job['id']}/cancel")
    assert response.status_code == 502
    assert store.get(job["id"])["cancel_requested"] is True
    assert store.get(job["id"])["status"] == "queued"
