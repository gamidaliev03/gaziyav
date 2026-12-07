import pytest
from fastapi import HTTPException
from studio import api, config, modal_app, registry, tbdub_engine


def test_probe_counts_only_selected_dit_and_shared_files(tmp_path, monkeypatch):
    monkeypatch.setattr(tbdub_engine, "CKPT", tmp_path)
    calls = []
    class Volume:
        def reload(self):
            calls.append(True)
    monkeypatch.setattr(modal_app, "data_vol", Volume())
    model = registry.get_model("tbdub-student")
    missing = modal_app._missing_weights_for_workflow(model, {})
    assert 15.27 < missing < 15.29
    for checkpoint in (*tbdub_engine.checkpoint_files("teacher"), tbdub_engine._FACE):
        target = tmp_path / checkpoint.relative
        target.parent.mkdir(exist_ok=True, parents=True)
        with target.open("wb") as handle:
            handle.truncate(checkpoint.size)
    student = tbdub_engine._DIT["student"]
    assert modal_app._missing_weights_for_workflow(model, {}) == student.size / 1e9
    assert tbdub_engine.missing_checkpoint_gb("teacher") == 0
    with (tmp_path / student.relative).open("wb") as handle:
        handle.truncate(student.size)
    assert modal_app._missing_weights_for_workflow(model, {}) == 0
    assert len(calls) == 2
    (tmp_path / "tbdub_student.safetensors").unlink()

    def unavailable(self):
        raise RuntimeError("busy volume")
    monkeypatch.setattr(Volume, "reload", unavailable)
    assert modal_app._missing_weights_for_workflow(model, {}) is None


def test_cold_25gb_part_of_cpu_reserve_and_admission(monkeypatch):
    model = registry.get_model("tbdub-student")
    def plan(gb):
        return registry.execution_plan(model, input_seconds=4.48, cpu_download_gb=gb)
    warm, cold = plan(0), plan(25)
    assert cold["tbdub_cpu_seconds"] == 555
    assert cold["gpu_seconds"] == warm["gpu_seconds"]
    assert cold["cpu_prep_seconds"] == 0
    assert cold["tbdub_cpu_seconds"] == plan(None)["tbdub_cpu_seconds"]
    _, ceiling, gpu, cpu_sec, timeout = api._job_budget(model, cold)
    assert cpu_sec == 833 and cpu_sec <= timeout
    assert ceiling - gpu >= (cpu_sec + 2) * config.TBDUB_CPU_USD_PER_SECOND
    monkeypatch.setattr(config, "MAX_JOB_COST_USD", 0.05)
    api._job_budget(model, warm)
    with pytest.raises(HTTPException) as err:
        api._job_budget(model, cold)
    assert err.value.status_code == 429
