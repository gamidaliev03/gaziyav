import pytest
from fastapi import HTTPException

from studio import api, config, registry
from studio.store import MemoryStore


def test_quote_reserves_cpu_apart_from_gpu(monkeypatch):
    model = registry.get_model("tbdub-student")
    plan = registry.execution_plan(model, input_seconds=4.48, cpu_download_gb=0)
    estimate, ceiling, gpu, seconds, _ = api._job_budget(model, plan)
    assert config.TBDUB_CPU_USD_PER_SECOND == pytest.approx(0.00012344)
    assert plan["tbdub_cpu_seconds"] == 40
    assert plan["tbdub_cpu_usd"] == pytest.approx(0.005184, abs=1e-6)
    assert seconds == 60
    assert ceiling - gpu >= (60 + 2) * config.TBDUB_CPU_USD_PER_SECOND
    assert estimate == round(plan["gpu_cost_usd"] + plan["tbdub_cpu_usd"], 4)
    monkeypatch.setattr(config, "MAX_JOB_COST_USD", plan["gpu_cost_usd"] + 0.001)
    with pytest.raises(HTTPException) as refused:
        api._job_budget(model, plan)
    assert refused.value.status_code == 429


def test_cold_weight_budget_leaves_room_for_gpu_within_the_model_deadline(monkeypatch):
    monkeypatch.setattr(config, "MAX_JOB_COST_USD", 0)
    monkeypatch.setattr(config, "JOB_COST_SAFETY_FACTOR", 1.5)
    model = {"task": "h3_image", "timeout_seconds": 90}
    plan = {
        "gpu": "H100", "cost_usd": 0.0654, "gpu_cost_usd": 0.065,
        "total_seconds": 80.7, "gpu_seconds": 60.2, "cpu_prep_seconds": 20.5,
    }
    _, ceiling, gpu, seconds, deadline = api._job_budget(model, plan)
    assert deadline == 90
    assert seconds == 29
    assert ceiling - gpu >= seconds * config.WEIGHT_PREP_USD_PER_SECOND


def test_cold_weight_watchdog_uses_the_cpu_budget_then_the_gpu_handoff_window():
    row = dict(status="running", started_at=100, weight_prep_started_at=100,
               weight_prep_budget_seconds=120, timeout_seconds=240)
    assert api._stale_deadline(row) == 220
    assert api._stale_deadline({**row, "weight_prep_seconds": 93, "timeout_seconds": 147}) == 487
    assert api._stale_deadline({**row, "weight_prep_seconds": 93, "timeout_seconds": 147,
                                "started_at": 250, "gpu_started_at": 249}) == 397


@pytest.mark.parametrize("expired,end,cpu", [(False, 115, 15), (True, 11000, 60)])
def test_cpu_stop_without_phantom_gpu(monkeypatch, expired, end, cpu):
    store = MemoryStore()
    row = dict(id="t", task="tbdub", status="running", gpu="L40S", created_at=10,
               tbdub_cpu_started_at=100, tbdub_cpu_budget_seconds=60, timeout_seconds=1800)
    store.put(row)
    assert api._stale_deadline(row) == 160
    monkeypatch.setattr(api, "now", lambda: end)
    runtime = api.Runtime(store=store, spawn=lambda _: None)
    result = api._settle_stopped_job(runtime, row, expired=expired)
    assert result["gpu_seconds"] == 0
    assert result["tbdub_cpu_seconds"] == cpu
    assert result["cost_usd"] == round(cpu * 0.00012344, 4)
    assert api._settle_stopped_job(runtime, result) == result


def test_queue_time_never_counts_as_cpu(monkeypatch):
    store = MemoryStore()
    row = dict(id="t", task="tbdub", status="queued", gpu="L40S", created_at=10, tbdub_cpu_budget_seconds=60)
    store.put(row)
    runtime = api.Runtime(store=store, spawn=lambda _: None)
    assert api._settle_stopped_job(runtime, row)["cost_usd"] == 0


def test_old_stage_receipt_counts_once_and_completed_result_kept(monkeypatch):
    from studio import modal_app
    store = MemoryStore()
    row = dict(id="t", task="tbdub", status="running", gpu="L40S", tbdub_cpu_seconds=39.66)
    store.put(row)
    monkeypatch.setattr(modal_app.time, "time", lambda: 165.1)
    modal_app._finish(store, "t", 100, "L40S", status="done", outputs=[{"rel":"out/t/video.mp4"}])
    result = store.get("t")
    assert result["cost_usd"] == 0.0409
    assert result["tbdub_cpu_cost_usd"] == pytest.approx(0.004896, abs=1e-6)
    assert result["gpu_seconds"] == 65.1
    assert api._settle_stopped_job(api.Runtime(store=store, spawn=lambda _: None), result) == result
    assert result["outputs"]


def test_cpu_failure_and_legacy_carve_out(monkeypatch):
    from studio import modal_app
    store = MemoryStore()
    store.put(dict(id="t", model_id="tbdub-student", task="tbdub", gpu="L40S", status="queued", cost_limit_usd=0.1, timeout_seconds=900))
    monkeypatch.setattr(modal_app, "_store", lambda: store)
    monkeypatch.setattr(modal_app, "_register_current_call", lambda *_: None)
    clock = [200.0]
    monkeypatch.setattr(modal_app.time, "time", lambda: clock[0])
    def fail():
        clock[0] += 12
        raise ValueError("mock CPU error")
    from types import SimpleNamespace
    monkeypatch.setattr(modal_app, "data_vol", SimpleNamespace(reload=fail))
    modal_app.tbdub_cpu_pipeline.local("t")
    row = store.get("t")
    assert row["status"] == "error" and row["gpu_seconds"] == 0
    assert row["tbdub_cpu_seconds"] == 12
    assert row["cost_usd"] == round(12 * 0.00012344, 4)
    assert row["gpu_cost_limit_usd"] + 62 * 0.00012344 <= row["cost_limit_usd"]
