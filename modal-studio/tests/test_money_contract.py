"""Money contract: cancel, ambiguous submit, write races and the cost ledger.

The backend must never promise a stop it did not confirm, never let a second
GPU run be bought with the same idempotency key, and never lose a cancel flag,
a Function Call id, a terminal status or a billed cost in a write race.
"""

import threading
import time

import pytest
from fastapi.testclient import TestClient

from studio import config
from studio.api import Runtime, create_app
from studio.job_limits import SpawnRejected
from studio.store import DictStore, LocalDict


def make_client(
    tmp_path,
    monkeypatch,
    *,
    store=None,
    mode="modal",
    auth_key="secret",
    spawn=None,
    cancel=None,
):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    monkeypatch.setattr(config, "DAILY_CAP_USD", 5.0)
    config.ensure_dirs()
    store = store if store is not None else DictStore("jobs", jobs=LocalDict())
    runtime = Runtime(
        store=store,
        spawn=spawn or (lambda job_id: "fc-test"),
        mode=mode,
        auth_key=auth_key,
        cancel=cancel,
    )
    return TestClient(create_app(runtime)), store, runtime


def submit(client, key=None, model_id="h3-image-quick", params=None):
    body = {"model_id": model_id, "params": params or {"prompt": "test"}}
    if key is not None:
        body["meta"] = {"idempotencyKey": key}
    return client.post("/api/jobs", json=body, headers={"X-Studio-Key": "secret"})


def test_cancel_without_a_function_call_id_keeps_the_job_open(tmp_path, monkeypatch):
    canceled = []
    client, store, _ = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    job = submit(client, key="cancel-unknown").json()
    assert job["modal_function_call_id"] == "fc-test"
    # The id of the remote call is unknown (a lost handoff, a broken control
    # plane): the remote run may still be alive and billing.
    store.update(job["id"], modal_function_call_id=None)
    response = client.post(f"/api/jobs/{job['id']}/cancel", headers={"X-Studio-Key": "secret"})
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancel_requested"
    assert body["cancel_requested"] is True
    assert canceled == []
    # The job is not terminal: the retry follows the same job and never buys
    # a second GPU run.
    again = submit(client, key="cancel-unknown").json()
    assert again["id"] == job["id"]
    assert again["deduplicated"] is True


def test_confirmed_cancel_closes_the_job(tmp_path, monkeypatch):
    canceled = []
    client, store, _ = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    job = submit(client, key="cancel-confirmed").json()
    response = client.post(f"/api/jobs/{job['id']}/cancel", headers={"X-Studio-Key": "secret"})
    assert response.status_code == 200
    assert response.json()["status"] == "canceled"
    assert canceled == ["fc-test"]


def test_a_cancelled_running_job_is_billed_up_to_the_stop(tmp_path, monkeypatch):
    canceled = []
    client, store, _ = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    job = submit(client, key="cancel-billing").json()
    # The worker was on the GPU for a while before the cancel.
    store.update(job["id"], status="running", started_at=time.time() - 30, gpu="H100")
    response = client.post(f"/api/jobs/{job['id']}/cancel", headers={"X-Studio-Key": "secret"})
    assert response.status_code == 200
    assert response.json()["status"] == "canceled"
    # The elapsed GPU time is billed, so the reservation closes at the fact.
    assert response.json()["cost_usd"] > 0
    assert store.committed_today() == pytest.approx(response.json()["cost_usd"])
    assert store.stats()["spent_today_usd"] == pytest.approx(response.json()["cost_usd"])


def test_ambiguous_spawn_stays_open_and_blocks_a_second_run(tmp_path, monkeypatch):
    spawned = []

    def spawn(job_id):
        spawned.append(job_id)
        raise RuntimeError("Modal spawn не вернул Function Call ID")

    client, store, _ = make_client(tmp_path, monkeypatch, spawn=spawn)
    response = submit(client, key="ambiguous")
    assert response.status_code == 200
    job = response.json()
    assert job["status"] == "submit_unknown"
    assert job["error"] is None
    assert job["submit_error"]
    # The same key returns the same job and buys nothing.
    again = submit(client, key="ambiguous").json()
    assert again["id"] == job["id"]
    assert again["deduplicated"] is True
    assert len(spawned) == 1


def test_a_definite_spawn_failure_fails_the_job(tmp_path, monkeypatch):
    def spawn(job_id):
        raise SpawnRejected("Нет worker для задачи h3_image на GPU H100")

    client, store, _ = make_client(tmp_path, monkeypatch, spawn=spawn)
    response = submit(client, key="definite")
    assert response.status_code == 500
    assert store.list()[0]["status"] == "error"


def test_a_late_worker_write_cannot_erase_the_money_fields(tmp_path):
    store = DictStore("jobs", jobs=LocalDict())
    store.put(
        {
            "id": "job-1",
            "status": "queued",
            "model_id": "h3-image-quick",
            "created_at": time.time(),
            "gpu": "H100",
            "cost_limit_usd": 1.0,
            "cost_estimate": 0.5,
            "timeout_seconds": 600,
            "gpu_seconds": 0.0,
            "cost_usd": 0.0,
            "cancel_requested": False,
            "modal_function_call_id": None,
        }
    )
    store.update("job-1", cancel_requested=True, modal_function_call_id="fc-1")
    store.update("job-1", status="running", stage="Генерация", progress=0.5)
    store.update("job-1", status="done", cost_usd=0.42, gpu_seconds=12.0, finished_at=time.time())
    # A late worker write with a stale copy of the row.
    store.update("job-1", stage="Финализация", progress=0.9)
    job = store.get("job-1")
    assert job["cancel_requested"] is True
    assert job["modal_function_call_id"] == "fc-1"
    assert job["status"] == "done"
    assert job["cost_usd"] == 0.42
    # A late worker write cannot resurrect a finished job either.
    store.update("job-1", status="running")
    assert store.get("job-1")["status"] == "done"


def test_a_job_is_billed_exactly_once():
    store = DictStore("jobs", jobs=LocalDict())
    assert store.record_cost("job-1", 10.0, 0.25, ok=True) is True
    assert store.record_cost("job-1", 10.0, 0.25, ok=True) is False
    assert store.stats()["spent_today_usd"] == 0.25
    assert store.stats()["jobs"] == 1


def test_parallel_cost_recording_never_loses_an_update():
    store = DictStore("jobs", jobs=LocalDict())
    failures = []

    def worker(index):
        try:
            store.record_cost(f"job-{index}", 10.0, 0.01, ok=True)
        except Exception as exc:  # noqa: BLE001
            failures.append(exc)

    threads = [threading.Thread(target=worker, args=(index,)) for index in range(40)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert failures == []
    stats = store.stats()
    assert stats["jobs"] == 40
    assert stats["spent_today_usd"] == pytest.approx(0.4, abs=1e-6)
    assert stats["gpu_seconds"] == pytest.approx(400.0, abs=1e-6)


def test_a_stale_queued_job_is_closed_only_after_a_confirmed_cancel(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "STALE_JOB_GRACE_SECONDS", 0)
    canceled = []
    client, store, _ = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    job = submit(client).json()
    store.update(job["id"], created_at=time.time() - 3600, timeout_seconds=10)
    polled = client.get(f"/api/jobs/{job['id']}", headers={"X-Studio-Key": "secret"}).json()
    assert canceled == ["fc-test"]
    assert polled["status"] == "error"
    # The closed job is billed in the ledger as well.
    assert store.stats()["jobs"] == 1


def test_a_stale_queued_job_stays_open_when_the_cancel_is_not_confirmed(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "STALE_JOB_GRACE_SECONDS", 0)

    def cancel(function_call_id):
        raise RuntimeError("control plane unavailable")

    client, store, _ = make_client(tmp_path, monkeypatch, cancel=cancel)
    job = submit(client).json()
    store.update(job["id"], created_at=time.time() - 3600, timeout_seconds=10)
    polled = client.get(f"/api/jobs/{job['id']}", headers={"X-Studio-Key": "secret"}).json()
    assert polled["status"] == "cancel_requested"
    # The remote call may still take a GPU: the reservation stays held.
    assert store.committed_today() == pytest.approx(job["cost_limit_usd"])


def test_a_tbdub_job_announces_the_cpu_preprocessing_first(tmp_path, monkeypatch):
    client, store, _ = make_client(tmp_path, monkeypatch)
    (config.UPLOAD_DIR / "face.mp4").write_bytes(b"video")
    (config.UPLOAD_DIR / "voice.wav").write_bytes(b"audio")
    monkeypatch.setattr(
        "studio.api.asset_descriptor",
        lambda rel, path: {
            "rel": rel,
            "name": path.name,
            "duration": 5.0,
            **({"kind": "video", "width": 1280, "height": 720} if path.suffix == ".mp4" else {"kind": "audio", "channels": 1}),
        },
    )
    response = client.post(
        "/api/jobs",
        json={
            "model_id": "tbdub-teacher",
            "params": {"lipsync_steps": 30},
            "inputs": {
                "video": [{"rel": "uploads/face.mp4"}],
                "audio": [{"rel": "uploads/voice.wav"}],
            },
        },
        headers={"X-Studio-Key": "secret"},
    )
    assert response.status_code == 200, response.json()
    # The first stage must name the real first step: a CPU container.
    assert response.json()["stage"].startswith("TBDub CPU")


@pytest.mark.parametrize(("task", "prepare_weights"), [
    ("tbdub", False), ("tts", True), ("video", True), ("image", True),
])
def test_cancel_during_cpu_handoff_waits_for_the_gpu_call_id(tmp_path, monkeypatch, task, prepare_weights):
    canceled = []
    client, store, _ = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    store.put({
        "id": "cold-job",
        "status": "queued",
        "task": task,
        "prepare_weights": prepare_weights,
        "created_at": time.time(),
        "modal_function_call_id": "fc-cpu",
    })
    cancel_url = "/api/jobs/cold-job/cancel"
    headers = {"X-Studio-Key": "secret"}
    assert store.claim_tbdub_handoff("cold-job", "gpu")
    first = client.post(cancel_url, headers=headers).json()
    assert first["status"] == "cancel_requested"
    assert canceled == []

    store.update("cold-job", tbdub_gpu_call_id="fc-gpu")
    # POST /jobs can receive the initial spawn response after the CPU already
    # recorded the GPU call.
    store.update("cold-job", modal_function_call_id="fc-cpu")
    second = client.post(cancel_url, headers=headers).json()
    assert second["status"] == "canceled"
    assert canceled == ["fc-gpu"]


def test_progress_write_skips_readback_but_keeps_terminal_guard():
    class CountReads(LocalDict):
        def __init__(self):
            super().__init__()
            self.reads = []

        def get(self, key, default=None):
            self.reads.append(key)
            return super().get(key, default)

    data = CountReads()
    store = DictStore("jobs", jobs=data)
    store.put({"id": "job", "task": "tts", "status": "running", "prepare_weights": True})
    data.reads.clear()
    assert store.update("job", stage="loading")["stage"] == "loading"
    with_result = len(data.reads)
    data.reads.clear()
    assert store.update("job", stage="generating", return_job=False) is None
    assert len(data.reads) < with_result
    assert "job:terminal" in data.reads
    assert store.get("job")["stage"] == "generating"
    store.update("job", status="done", stage="saved")
    store.update("job", status="running", stage="late callback", return_job=False)
    assert store.get("job")["stage"] == "saved"


def test_cancel_before_tbdub_handoff_blocks_gpu_spawn(tmp_path, monkeypatch):
    canceled = []
    client, store, _ = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    store.put({
        "id": "tbdub-job",
        "status": "queued",
        "task": "tbdub",
        "created_at": time.time(),
        "modal_function_call_id": "fc-cpu",
    })
    response = client.post("/api/jobs/tbdub-job/cancel", headers={"X-Studio-Key": "secret"})
    assert response.json()["status"] == "canceled"
    assert canceled == ["fc-cpu"]
    assert not store.claim_tbdub_handoff("tbdub-job", "gpu")


def test_late_terminal_write_preserves_winning_status_outputs_and_cost():
    shared = LocalDict()
    api = DictStore("jobs", jobs=shared)
    worker = DictStore("jobs", jobs=shared)
    api.put({"id": "job", "status": "running", "stage": "Generating", "cost_usd": 0})
    worker.update("job", status="done", stage="Ready", progress=1, cost_usd=0.12, outputs=[{"rel": "out/frame.png"}])
    api.update("job", status="canceled", stage="Canceled", progress=0, cost_usd=0.01, outputs=[])
    row = api.get("job")
    assert (row["status"], row["stage"], row["progress"], row["cost_usd"]) == ("done", "Ready", 1, 0.12)
    assert row["outputs"] == [{"rel": "out/frame.png"}]


def test_concurrent_web_runtimes_cannot_spawn_the_same_retry_twice(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor

    barrier = threading.Barrier(2)
    shared = LocalDict()
    spawned = []

    class RacedStore(DictStore):
        def committed_today(self):
            result = super().committed_today()
            barrier.wait(timeout=5)
            return result

    def spawn(job_id):
        spawned.append(job_id)
        return "fc-one"

    clients = [
        make_client(tmp_path, monkeypatch, store=RacedStore("jobs", jobs=shared), spawn=spawn)[0]
        for _ in range(2)
    ]
    with ThreadPoolExecutor(max_workers=2) as pool:
        requests = [pool.submit(submit, client, key="same") for client in clients]
        responses = [pending.result(timeout=10) for pending in requests]
    assert [response.status_code for response in responses] == [200, 200]
    assert {response.json()["id"] for response in responses} == {spawned[0]}
    assert len(spawned) == 1


def test_lost_call_id_persistence_does_not_authorize_a_second_spawn(tmp_path, monkeypatch):
    class StoreWithWriteFailure(DictStore):
        def update(self, job_id, **fields):
            if fields.get("modal_function_call_id"):
                raise ValueError("Failed to save the response from Modal")
            return super().update(job_id, **fields)

    spawned = []

    def spawn(job_id):
        spawned.append(job_id)
        return "fc-accepted"

    store = StoreWithWriteFailure("jobs", jobs=LocalDict())
    client, _, _ = make_client(tmp_path, monkeypatch, store=store, spawn=spawn)
    first = submit(client, key="call-id-lost")
    assert first.status_code == 200
    assert first.json()["status"] == "submit_unknown"
    retry = submit(client, key="call-id-lost")
    assert retry.status_code == 200
    assert retry.json()["id"] == first.json()["id"]
    assert retry.json()["deduplicated"] is True
    assert len(spawned) == 1


def test_stale_reservation_without_dispatch_is_safely_released(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "STALE_JOB_GRACE_SECONDS", 0)
    canceled = []
    client, store, _ = make_client(tmp_path, monkeypatch, cancel=canceled.append)
    store.put({
        "id": "undispatched",
        "status": "queued",
        "created_at": time.time() - 3600,
        "timeout_seconds": 10,
        "cost_limit_usd": 0.4,
        "dispatch_fenced": True,
    }, if_absent=True)
    settled = client.get("/api/jobs/undispatched", headers={"X-Studio-Key": "secret"}).json()
    assert settled["status"] == "error"
    assert store.committed_today() == 0
    assert not store.claim_dispatch("undispatched")
    assert canceled == []


def test_ledger_retries_a_failed_summary_write_without_billing_twice():
    class StoreWithSummaryFailure(DictStore):
        fail_once = True

        def _bump_stats(self, record):
            if self.fail_once:
                self.fail_once = False
                raise RuntimeError("Interrupted after saving the ledger")
            super()._bump_stats(record)

    store = StoreWithSummaryFailure("jobs", jobs=LocalDict())
    with pytest.raises(RuntimeError, match="Interrupted"):
        store.record_cost("job", 20.0, 0.2)

    assert store.record_cost("job", 30.0, 0.3) is False
    assert store.record_cost("job", 30.0, 0.3) is False
    summary = store.stats()
    assert summary["spent_today_usd"] == 0.2
    assert summary["jobs"] == 1


def test_stats_repairs_a_persisted_charge_for_a_terminal_job():
    class StoreWithSummaryFailure(DictStore):
        fail_once = True

        def _bump_stats(self, record):
            if self.fail_once:
                self.fail_once = False
                raise RuntimeError("Interrupted after saving the ledger")
            super()._bump_stats(record)

    store = StoreWithSummaryFailure("jobs", jobs=LocalDict())
    store.put({"id": "job", "status": "running", "created_at": time.time()})
    store.update("job", status="done", finished_at=time.time(), cost_usd=0.2)
    with pytest.raises(RuntimeError, match="Interrupted"):
        store.record_cost("job", 20.0, 0.2)

    assert store.stats()["spent_today_usd"] == 0.2
    assert store.stats()["spent_usd"] == 0.2
    assert store.stats()["jobs"] == 1
