import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from studio import config, downloads, registry
from studio.comfy import ComfyServer
from studio.job_limits import JobCanceled, JobCostLimit, JobTimeout, check_job_limits
from studio.store import DictStore, actual_spend_today, committed_spend_today


def test_worker_checks_cancel_timeout_and_cost():
    with pytest.raises(JobCanceled):
        check_job_limits({"cancel_requested": True}, started=0, gpu_rate=0.1, now=1)
    with pytest.raises(JobTimeout):
        check_job_limits({"timeout_seconds": 10}, started=0, gpu_rate=0.1, now=10)
    with pytest.raises(JobCostLimit):
        check_job_limits({"cost_limit_usd": 0.5}, started=0, gpu_rate=0.1, now=5)
    assert check_job_limits(
        {"timeout_seconds": 10, "cost_limit_usd": 0.5}, started=0, gpu_rate=0.1, now=4.9
    ) is False


def test_comfy_interrupts_when_limit_check_raises():
    server = ComfyServer.__new__(ComfyServer)
    server.client_id = "test"
    interrupted = []
    server.interrupt = lambda: interrupted.append(True)

    def stop():
        raise JobCostLimit("cap")

    with pytest.raises(JobCostLimit):
        server.wait("prompt", should_stop=stop)
    assert interrupted == [True]


def test_committed_spend_keeps_active_reservations_and_counts_the_real_spend():
    timestamp = time.time()
    jobs = [
        {"status": "queued", "created_at": timestamp, "cost_limit_usd": 0.2},
        {
            # A cancelled job reserves nothing extra: the web side bills the
            # elapsed GPU time when it stops the remote call.
            "status": "canceled",
            "created_at": timestamp,
            "finished_at": timestamp,
            "cost_usd": 0.02,
            "cost_limit_usd": 0.3,
        },
        {"status": "done", "finished_at": timestamp, "cost_usd": 0.05},
    ]
    assert actual_spend_today(jobs) == 0.07
    assert committed_spend_today(jobs) == 0.27


def test_dict_store_daily_budget_is_not_limited_to_recent_200_jobs():
    store = DictStore.__new__(DictStore)
    store._dict = {}
    store._lock = threading.Lock()
    timestamp = time.time()
    for index in range(205):
        store.put(
            {
                "id": f"job-{index}",
                "status": "done",
                "created_at": timestamp,
                "finished_at": timestamp,
                "cost_usd": 0.001,
            }
        )
    assert len(store.list(200)) == 200
    assert len(store._dict[store.DAY_INDEX_KEY]["ids"]) == 205
    assert store.committed_today() == 0.205


def test_dict_store_daily_cap_survives_new_web_containers(monkeypatch):
    data = {}
    fake_dict = SimpleNamespace(from_name=lambda name, create_if_missing: data)
    monkeypatch.setitem(sys.modules, "modal", SimpleNamespace(Dict=fake_dict))
    monkeypatch.setattr(config, "DAILY_CAP_USD", 0.8)
    DictStore("jobs").set_daily_cap(15)
    config.DAILY_CAP_USD = 0.8
    DictStore("jobs")
    assert data["__daily_cap_usd__"] == 15
    assert config.DAILY_CAP_USD == 15


def test_materialize_downloads_only_selected_tts_checkpoint(monkeypatch):
    seen = []

    def fake_ensure(weight_id, progress=None, label=""):
        seen.append(weight_id)
        return [Path(f"/models/{weight_id}")]

    monkeypatch.setattr(downloads, "ensure_weight", fake_ensure)
    model = registry.get_model("qwen3-tts")
    downloads.materialize(model, params={"tts_mode": "clone"})
    assert seen == ["qwen3-tts-base"]
    seen.clear()
    downloads.materialize(model, params={"tts_mode": "design"})
    assert seen == ["qwen3-tts-design"]


def test_memory_store_idempotency_index_is_bounded_and_readable():
    from studio.store import MemoryStore

    store = MemoryStore()
    store.put({"id": "job-a", "status": "queued", "idempotency_key": "key-a"})
    assert store.get_by_idempotency("key-a")["id"] == "job-a"
    assert store.get_by_idempotency("missing") is None
    store.put({"id": "job-b", "status": "queued"})
    assert store.get_by_idempotency("key-a")["id"] == "job-a"


def test_dict_store_idempotency_and_done_counter(monkeypatch):
    data = {}
    monkeypatch.setitem(sys.modules, "modal", SimpleNamespace(Dict=SimpleNamespace(from_name=lambda name, create_if_missing: data)))
    store = DictStore("jobs")
    store.put({"id": "job-1", "status": "queued", "idempotency_key": "key-1"})
    assert store.get_by_idempotency("key-1")["id"] == "job-1"
    assert store.get_by_idempotency("neither") is None
    store.record_cost("job-1", 10.0, 0.01, ok=False)
    assert store.stats()["done"] == 0
    store.record_cost("job-2", 10.0, 0.02, ok=True)
    stats = store.stats()
    assert stats["jobs"] == 2
    assert stats["done"] == 1
    assert stats["spent_today_usd"] == 0.03
    # The ledger key is the job id: the same job is never billed twice.
    store.record_cost("job-2", 10.0, 0.02, ok=True)
    assert store.stats()["spent_today_usd"] == 0.03
    assert store.stats()["jobs"] == 2


def test_active_budget_reservation_survives_multiple_day_rollovers(monkeypatch):
    from studio.store import LocalDict

    store = DictStore("jobs", jobs=LocalDict())
    day = "2026-12-06"
    monkeypatch.setattr("studio.store._utc_day", lambda: day)
    store.put({"id": "overnight", "status": "running", "created_at": 1796515200, "cost_limit_usd": 0.5})
    assert store.committed_today() == 0.5
    for day_number in (7, 8):
        day = f"2026-12-{day_number:02d}"
        assert store.committed_today() == 0.5
        store.put({"id": f"finished-{day}", "status": "done", "created_at": time.time()})
        assert store.committed_today() == 0.5


def test_modal_retry_index_is_not_evicted_by_recent_history():
    from studio.store import LocalDict

    store = DictStore("jobs", jobs=LocalDict())
    for number in range(505):
        store.put({
            "id": f"job-{number}",
            "status": "queued",
            "model_id": "h3-image-quick",
            "idempotency_key": f"retry-{number}",
        })
    assert store.get_by_idempotency("retry-0", "h3-image-quick")["id"] == "job-0"


def test_cost_guard_accounts_for_gpu_startup_before_the_job_body():
    with pytest.raises(JobCostLimit):
        check_job_limits(
            {"gpu_started_at": 30, "cost_limit_usd": 0.2},
            started=50, gpu_rate=0.01, now=50,
        )


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-1"])
def test_unsafe_daily_cap_environment_is_rejected(monkeypatch, value):
    monkeypatch.setenv("STUDIO_DAILY_CAP_USD", value)
    with pytest.raises(ValueError, match="STUDIO_DAILY_CAP_USD"):
        config._finite_setting("STUDIO_DAILY_CAP_USD", "0.8")


def test_comfy_keeps_open_process_files_off_the_shared_volume(tmp_path, monkeypatch):
    from studio import comfy

    src = tmp_path / "src"
    src.mkdir()
    (src / "main.py").touch()
    shared = tmp_path / "shared"
    shared.mkdir()
    server = ComfyServer(src=src, base=shared)
    launched = {}
    process = SimpleNamespace(poll=lambda: None)
    def fake_launch(command, **kwargs):
        launched.update(command=command, **kwargs)
        return process
    monkeypatch.setattr(config, "ensure_dirs", lambda: None)
    monkeypatch.setattr(comfy.subprocess, "Popen", fake_launch)
    monkeypatch.setattr(server, "wait_ready", lambda **kwargs: None)
    server.start()
    assert "stdout" not in launched and "stderr" not in launched
    args = launched["command"]
    assert Path(args[args.index("--base-directory") + 1]) == shared
    for option in ("--user-directory", "--temp-directory"):
        local = Path(args[args.index(option) + 1])
        assert not local.is_relative_to(shared) and local.parent.is_dir()
    assert not list(shared.iterdir())
