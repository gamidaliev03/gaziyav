import time
from types import SimpleNamespace

import pytest

pytest.importorskip("modal")

from studio import modal_app, registry
from studio.store import MemoryStore


class FakeStore:
    def __init__(self, job):
        self.job = job

    def get(self, job_id):
        return self.job if job_id == self.job["id"] else None


class FakeWorker:
    def __init__(self, function_call_id="fc-test"):
        self.function_call_id = function_call_id
        self.spawned = []
        self.options = []
        self.run = self

    def __call__(self):
        return self

    def with_options(self, **kwargs):
        self.options.append(kwargs)
        return self

    def spawn(self, job_id):
        self.spawned.append(job_id)
        return SimpleNamespace(object_id=self.function_call_id)


@pytest.fixture
def cold_cpu_job(monkeypatch):
    store = MemoryStore()
    store.put({
        "id": "cold", "model_id": "h3-image-quick", "task": "h3_image",
        "gpu": "H100", "status": "queued", "params": {},
        "prepare_weights": True, "timeout_seconds": 100, "weight_prep_budget_seconds": 60,
        "cost_limit_usd": 0.06, "gpu_cost_limit_usd": 0.05,
    })
    now = [100.0]
    worker = FakeWorker("fc-prepared-gpu")
    monkeypatch.setattr(modal_app, "_store", lambda: store)
    monkeypatch.setattr(modal_app, "_worker_for_job", lambda *_: worker)
    monkeypatch.setattr(modal_app, "_register_current_call", lambda *_: None)
    monkeypatch.setattr(modal_app.time, "time", lambda: now[0])
    monkeypatch.setattr(modal_app, "data_vol", SimpleNamespace(reload=lambda: None, commit=lambda: None))
    monkeypatch.setattr(modal_app.downloads, "missing_weights_gb", lambda *_: 1)
    monkeypatch.setattr(modal_app.downloads, "materialize", lambda *_, **__: now.__setitem__(0, 115.0))
    return store, worker, now


def test_cold_cpu_reports_measured_files_then_save_and_graphics_card(cold_cpu_job, monkeypatch):
    store, worker, now = cold_cpu_job
    ready = [0]
    stages = []
    update = store.update

    def record(job_id, **fields):
        if "stage" in fields:
            stages.append(fields["stage"])
        return update(job_id, **fields)

    def transfer(model, on_progress, *, params):
        on_progress("untranslated-filename.safetensors", 0.75)
        assert store.get("cold")["progress"] == 0.02
        ready[0] = 1
        on_progress("next-long-filename.safetensors", 0.99)
        on_progress("same file in flight", 0.99)
        ready[0] = 2
        on_progress("the model arrived", 1)
        now[0] = 115.0

    def commit():
        assert store.get("cold")["stage"] == "Saving the model"
        assert not worker.spawned

    monkeypatch.setattr(store, "update", record)
    monkeypatch.setattr(modal_app.downloads, "preparation_file_counts", lambda *_: (ready[0], 2))
    monkeypatch.setattr(modal_app.downloads, "materialize", transfer)
    monkeypatch.setattr(modal_app.data_vol, "commit", commit)
    modal_app.prepare_weights_then_generate.local("cold")
    assert stages == [
        "Checking the model",
        "Downloading the model · 0/2",
        "Downloading the model · 1/2",
        "Downloading the model · 2/2",
        "Saving the model",
        "Starting the graphics card",
    ]
    assert worker.spawned == ["cold"]


def test_cold_cpu_persists_elapsed_and_preserves_gpu_cost_limit(cold_cpu_job):
    store, worker, _ = cold_cpu_job
    modal_app.prepare_weights_then_generate.local("cold")
    job = store.get("cold")
    assert job["weight_prep_seconds"] == 15
    assert job["timeout_seconds"] == 85
    assert job["gpu_cost_limit_usd"] == 0.05
    assert job["tbdub_gpu_call_id"] == "fc-prepared-gpu"
    assert worker.options == [{"timeout": int(0.05 / modal_app._rate("H100"))}]
    assert worker.spawned == ["cold"]


def test_cold_cpu_cannot_buy_even_one_gpu_second_after_job_deadline(cold_cpu_job):
    store, worker, _ = cold_cpu_job
    store.update("cold", timeout_seconds=10)
    modal_app.prepare_weights_then_generate.local("cold")
    job = store.get("cold")
    assert job["status"] == "error"
    assert "не осталось времени" in job["error"]
    assert job["weight_prep_seconds"] == 15
    assert job["gpu_seconds"] == 0
    assert not worker.spawned


def test_cold_cpu_cannot_dispatch_when_persisting_gpu_limits_fails(cold_cpu_job, monkeypatch):
    store, worker, _ = cold_cpu_job
    update = store.update

    def unavailable(job_id, **fields):
        if "timeout_seconds" in fields:
            raise TimeoutError("simulated lost budget write")
        return update(job_id, **fields)

    monkeypatch.setattr(store, "update", unavailable)
    modal_app.prepare_weights_then_generate.local("cold")
    assert store.get("cold")["status"] == "error"
    assert not worker.spawned


def test_cold_cpu_does_not_spawn_after_cancellation_during_reload(cold_cpu_job, monkeypatch):
    store, worker, _ = cold_cpu_job
    downloads = []
    monkeypatch.setattr(modal_app.data_vol, "reload", lambda: store.update("cold", cancel_requested=True))
    monkeypatch.setattr(modal_app.downloads, "materialize", lambda *_, **__: downloads.append(True))
    modal_app.prepare_weights_then_generate.local("cold")
    assert store.get("cold")["status"] == "canceled"
    assert not worker.spawned
    assert not downloads


def test_cold_cpu_cannot_dispatch_again_after_gpu_spawn_acknowledgement_is_lost(cold_cpu_job, monkeypatch):
    store, worker, _ = cold_cpu_job

    def uncertain(job_id):
        worker.spawned.append(job_id)
        raise TimeoutError("simulated lost GPU acknowledgement")

    monkeypatch.setattr(worker, "spawn", uncertain)
    modal_app.prepare_weights_then_generate.local("cold")
    modal_app.prepare_weights_then_generate.local("cold")
    job = store.get("cold")
    assert worker.spawned == ["cold"]
    assert store.tbdub_handoff_owner("cold") == "gpu"
    assert job["status"] == "running"
    assert job["stage"] == "Запуск GPU не подтверждён"
    assert not job.get("tbdub_gpu_call_id")


def test_modal_volume_is_reused():
    assert modal_app.config.VOLUME_NAME == "studio-data"
    assert modal_app.data_vol.name == "studio-data"


def test_spawn_returns_function_call_id(monkeypatch):
    job = {"id": "job-1", "model_id": "h3-image-quick", "task": "h3_image", "gpu": "H100", "timeout_seconds": 321}
    worker = FakeWorker("fc-image")
    monkeypatch.setattr(modal_app, "_store", lambda: FakeStore(job))
    monkeypatch.setitem(modal_app.COMFY_WORKERS, "H100", worker)
    assert modal_app.spawn_job("job-1") == "fc-image"
    assert worker.spawned == ["job-1"]
    assert worker.options == [{"timeout": 321}]


def test_spawn_rejects_missing_id_and_never_falls_back_to_another_gpu(monkeypatch):
    job = {"id": "job-1", "model_id": "h3-image-quick", "task": "h3_image", "gpu": "H100"}
    monkeypatch.setattr(modal_app, "_store", lambda: FakeStore(job))
    monkeypatch.setitem(modal_app.COMFY_WORKERS, "H100", FakeWorker(None))
    with pytest.raises(RuntimeError, match="Function Call ID"):
        modal_app.spawn_job("job-1")

    monkeypatch.setitem(modal_app.COMFY_WORKERS, "H100", FakeWorker())
    job["gpu"] = "L4"
    with pytest.raises(ValueError, match="Нет worker"):
        modal_app.spawn_job("job-1")


def test_function_call_cancel_terminates_gpu_container(monkeypatch):
    calls = []

    class FakeFunctionCall:
        @staticmethod
        def from_id(function_call_id):
            calls.append(("from_id", function_call_id))
            return SimpleNamespace(cancel=lambda **kwargs: calls.append(("cancel", kwargs)))

    monkeypatch.setattr(modal_app.modal, "FunctionCall", FakeFunctionCall)
    modal_app._cancel_function_call("fc-test")
    assert calls == [("from_id", "fc-test"), ("cancel", {"terminate_containers": True})]


def test_every_enabled_catalog_gpu_candidate_has_a_worker():
    for model in registry.models():
        if not registry.model_available(model):
            continue
        task = model["task"]
        if task in ("h3_image", "h3_video", "h3_extend", "h3_reference", "qwen_image", "wan22"):
            workers = modal_app.COMFY_WORKERS
        elif task == "tts":
            workers = modal_app.TTS_WORKERS
        elif task == "chatterbox":
            workers = modal_app.CHATTERBOX_WORKERS
        elif task == "tbdub":
            workers = modal_app.TBDUB_WORKERS
        elif task == "lipsync":
            workers = modal_app.LIPSYNC_WORKERS
        else:
            raise AssertionError(f"Unknown task: {task}")
        for gpu in registry.gpu_options(model):
            assert gpu in workers, (model["id"], gpu)


def test_worker_maps_are_derived_from_enabled_catalog():
    expected = {
        "COMFY_WORKERS": modal_app._catalog_gpus(modal_app.COMFY_TASKS),
        "TTS_WORKERS": modal_app._catalog_gpus({"tts"}),
        "CHATTERBOX_WORKERS": modal_app._catalog_gpus({"chatterbox"}),
        "TBDUB_WORKERS": modal_app._catalog_gpus({"tbdub"}),
        "LIPSYNC_WORKERS": modal_app._catalog_gpus({"lipsync"}),
    }
    for name, gpus in expected.items():
        assert set(getattr(modal_app, name)) == set(gpus)


def test_worker_class_is_explicitly_scale_to_zero(monkeypatch):
    captured = {}

    class FakeApp:
        def cls(self, **kwargs):
            captured.update(kwargs)
            return lambda cls: cls

    monkeypatch.setattr(modal_app, "app", FakeApp())
    base = type("ScaleToZeroBase", (), {})
    modal_app._worker_class("L4", base, object(), 123, "TestScaleToZero")
    assert captured["min_containers"] == 0
    assert captured["buffer_containers"] == 0
    assert "max_inputs" not in captured
    assert captured["timeout"] == 123
    assert 2 <= captured["scaledown_window"] <= 2
    assert captured["scaledown_window"] == modal_app.IDLE_SECONDS


def test_success_is_visible_only_after_volume_commit_and_final_cost(monkeypatch):
    events = []
    monkeypatch.setattr(modal_app.data_vol, "commit", lambda: events.append("commit"))
    monkeypatch.setattr(modal_app, "_check_limits", lambda *args: events.append("limits"))
    monkeypatch.setattr(modal_app, "_finish", lambda *args, **kwargs: events.append(("finish", kwargs["status"])))
    modal_app._succeed(object(), "job-done", 1.0, "H100", [])
    assert events == ["commit", "limits", ("finish", "done")]


def test_spawn_timeout_also_enforces_cost_ceiling(monkeypatch):
    job = {
        "id": "job-cost",
        "model_id": "h3-image-quick",
        "task": "h3_image",
        "gpu": "H100",
        "timeout_seconds": 900,
        "cost_limit_usd": 0.01,
    }
    worker = FakeWorker("fc-cost")
    monkeypatch.setattr(modal_app, "_store", lambda: FakeStore(job))
    monkeypatch.setitem(modal_app.COMFY_WORKERS, "H100", worker)
    assert modal_app.spawn_job("job-cost") == "fc-cost"
    assert worker.options == [{"timeout": int(0.01 / modal_app._rate("H100"))}]


def test_tbdub_starts_cpu_pipeline_before_any_gpu(monkeypatch):
    job = {
        "id": "job-tbdub",
        "model_id": "tbdub-teacher",
        "task": "tbdub",
        "gpu": "A100-80GB",
        "timeout_seconds": 900,
    }

    class FakePipeline:
        def __init__(self):
            self.options = []
            self.spawned = []

        def with_options(self, **kwargs):
            self.options.append(kwargs)
            return self

        def spawn(self, job_id):
            self.spawned.append(job_id)
            return SimpleNamespace(object_id="fc-cpu-preprocess")

    pipeline = FakePipeline()
    monkeypatch.setattr(modal_app, "_store", lambda: FakeStore(job))
    monkeypatch.setattr(modal_app, "tbdub_cpu_pipeline", pipeline)
    monkeypatch.setattr(modal_app, "_spawn_worker", lambda *args: (_ for _ in ()).throw(AssertionError("GPU started early")))
    assert modal_app.spawn_job("job-tbdub") == "fc-cpu-preprocess"
    assert pipeline.options == [{"timeout": 900}]
    assert pipeline.spawned == ["job-tbdub"]


def test_prefetch_seeds_packaged_voice_samples_once(monkeypatch):
    events = []
    monkeypatch.setattr(modal_app.config, "ensure_dirs", lambda: None)
    monkeypatch.setattr(
        modal_app.voice_presets,
        "seed_samples",
        lambda: events.append("seed") or {"available": True, "copied": 240},
    )
    monkeypatch.setattr(modal_app.data_vol, "commit", lambda: events.append("commit"))
    assert modal_app.prefetch.local("") == {"voice_samples": {"available": True, "copied": 240}}
    assert events == ["seed", "commit"]


def test_actual_cost_counts_container_startup(monkeypatch):
    events = []

    class Store:
        def get(self, job_id):
            return {}

        def update(self, job_id, **fields):
            events.append(fields)

        def record_cost(self, job_id, seconds, usd, ok=True):
            events.append({"record_cost": (job_id, seconds, usd, ok)})

    monkeypatch.setattr(modal_app, "_rate", lambda gpu: 0.01)
    now = time.time()
    modal_app._finish(Store(), "job-1", now, "H100", container_started_at=now - 100)
    assert events[0]["gpu_seconds"] >= 99
    assert events[0]["cost_usd"] >= 0.99
    assert events[1]["record_cost"][0] == "job-1"
    assert events[1]["record_cost"][3] is True


def test_failure_cost_is_not_counted_as_done(monkeypatch):
    events = []

    class Store:
        def get(self, job_id):
            return {}

        def update(self, job_id, **fields):
            events.append(fields)

        def record_cost(self, job_id, seconds, usd, ok=True):
            events.append({"record_cost": (job_id, seconds, usd, ok)})

    monkeypatch.setattr(modal_app, "_rate", lambda gpu: 0.01)
    modal_app._finish(Store(), "job-1", time.time() - 5, "H100", ok=False)
    assert events[-1]["record_cost"][3] is False


def test_success_passes_the_container_start_to_cost(monkeypatch):
    captured = {}
    monkeypatch.setattr(modal_app.data_vol, "commit", lambda: None)
    monkeypatch.setattr(modal_app, "_check_limits", lambda *args: False)
    monkeypatch.setattr(modal_app, "_update", lambda *args, **kwargs: None)
    monkeypatch.setattr(modal_app, "_finish", lambda *args, **kwargs: captured.update(kwargs))
    modal_app._succeed(object(), "job-1", 10.0, "H100", [], container_started_at=5.0)
    assert captured["container_started_at"] == 5.0


@pytest.mark.parametrize("modern", [False, True])
def test_tts_worker_bills_from_container_start(tmp_path, monkeypatch, modern):
    from pathlib import Path

    preparations = []
    monkeypatch.setattr(modal_app.config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(modal_app.config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(modal_app, "data_vol", SimpleNamespace(reload=lambda: preparations.append("reload"), commit=lambda: None))
    monkeypatch.setattr(modal_app.downloads, "materialize", lambda *args, **kwargs: preparations.append("materialize"))
    monkeypatch.setattr(modal_app.downloads, "missing_weights_gb", lambda *args: 0)

    class Store:
        def __init__(self):
            self.job = {
                "id": "voice-job",
                "model_id": "qwen3-tts",
                "gpu": "L4",
                "params": {"tts_text": "hello", "tts_language": "English", "tts_mode": "preset"},
                "inputs": {},
                "meta": {},
            }

        def get(self, job_id, *, worker_limits=False):
            return dict(self.job) if job_id == self.job["id"] else None

        def update(self, job_id, **fields):
            self.job.update(fields)

    store = Store()
    if modern:
        store.job["prepare_weights"] = False
    monkeypatch.setattr(modal_app, "_store", lambda: store)

    def synthesize(**kwargs):
        out = Path(kwargs["out_path"])
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(b"0" * 2048)
        return {"path": str(out)}

    monkeypatch.setattr(modal_app, "tts_synthesize", synthesize)
    captured = {}
    monkeypatch.setattr(modal_app, "_succeed", lambda *args, **kwargs: captured.update(kwargs))
    monkeypatch.setattr(modal_app, "_check_limits", lambda *args: False)
    started_at = time.time() - 30
    modal_app._run_tts("voice-job", started_at=started_at)
    assert captured["container_started_at"] == started_at
    assert "tts" in captured["result_metadata"]
    assert preparations == ([] if modern else ["reload", "materialize"])


def test_prefetch_fetches_every_tts_mode_weight(monkeypatch):
    calls = []
    monkeypatch.setattr(modal_app.config, "ensure_dirs", lambda: None)
    monkeypatch.setattr(modal_app.voice_presets, "seed_samples", lambda: {"available": True})
    monkeypatch.setattr(modal_app.data_vol, "commit", lambda: None)
    monkeypatch.setattr(
        modal_app.downloads,
        "materialize",
        lambda model, progress=None, params=None: calls.append((params or {}).get("tts_mode")),
    )
    assert modal_app.prefetch.local("qwen3-tts")["qwen3-tts"] == "ok"
    assert calls == ["preset", "clone", "design"]


def _tbdub_store():
    class Store:
        def __init__(self):
            self.job = {
                "id": "job-tbdub",
                "model_id": "tbdub-teacher",
                "task": "tbdub",
                "gpu": "L40S",
                "params": {"lipsync_steps": 30},
                "inputs": {
                    "video": [{"rel": "uploads/face.mp4"}],
                    "audio": [{"rel": "uploads/voice.wav"}],
                },
                "tbdub_driving_audio": "out/driving.wav",
                "tbdub_preprocess_cache": "tbdub-cache/cache.pkl",
                "meta": {},
            }

        def get(self, job_id, *, worker_limits=False):
            return dict(self.job) if job_id == self.job["id"] else None

        def update(self, job_id, **fields):
            self.job.update(fields)

    return Store()


def _prepare_tbdub(tmp_path, monkeypatch, output_info):
    from pathlib import Path

    monkeypatch.setattr(modal_app.config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(modal_app.config, "OUT_DIR", tmp_path / "out")
    (tmp_path / "uploads").mkdir(parents=True, exist_ok=True)
    (tmp_path / "uploads" / "face.mp4").write_bytes(b"video")
    (tmp_path / "uploads" / "voice.wav").write_bytes(b"audio")
    store = _tbdub_store()
    monkeypatch.setattr(modal_app, "_store", lambda: store)
    monkeypatch.setattr(modal_app, "data_vol", SimpleNamespace(reload=lambda: None, commit=lambda: None))
    monkeypatch.setattr(modal_app, "_check_limits", lambda *args: False)
    monkeypatch.setattr(modal_app, "tbdub_run", lambda **kwargs: _write(kwargs["out_path"], Path))
    monkeypatch.setattr(
        modal_app,
        "probe_file",
        lambda path: output_info if str(path).endswith("lipsync.mp4") else {"kind": "video", "width": 1920, "height": 1080, "duration": 5.0},
    )
    return store


def _write(path, Path):
    out = Path(path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(b"0" * 4096)
    return {}


def test_tbdub_rejects_an_empty_or_unreadable_output(tmp_path, monkeypatch):
    store = _prepare_tbdub(tmp_path, monkeypatch, {"kind": "video", "width": 512, "height": 512, "duration": 0.0, "channels": 2, "audio_duration": 5.0, "bytes": 4096})
    monkeypatch.setattr(modal_app, "_succeed", lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("must not be done")))
    failures = []
    monkeypatch.setattr(modal_app, "_fail", lambda *args, **kwargs: failures.append(str(args[4])))
    modal_app._run_tbdub("job-tbdub", started_at=time.time())
    assert failures and "пустое видео" in failures[0]


def test_tbdub_rejects_a_truncated_output(tmp_path, monkeypatch):
    store = _prepare_tbdub(tmp_path, monkeypatch, {"kind": "video", "width": 512, "height": 512, "duration": 1.0, "channels": 2, "audio_duration": 1.0, "bytes": 4096})
    monkeypatch.setattr(modal_app, "_succeed", lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("must not be done")))
    failures = []
    monkeypatch.setattr(modal_app, "_fail", lambda *args, **kwargs: failures.append(str(args[4])))
    modal_app._run_tbdub("job-tbdub", started_at=time.time())
    assert failures and "вместо" in failures[0]


def test_tbdub_valid_output_is_done_and_probed(tmp_path, monkeypatch):
    store = _prepare_tbdub(tmp_path, monkeypatch, {"kind": "video", "width": 512, "height": 512, "duration": 5.0, "channels": 2, "audio_duration": 5.0, "bytes": 4096})
    store.job["inputs"]["video"][0]["duration"] = 5.0
    probes = []
    original = modal_app.probe_file
    monkeypatch.setattr(modal_app, "probe_file", lambda path: probes.append(path.name) or original(path))
    captured = {}

    def published(*args, after_commit, **kwargs):
        after_commit(0.1)
        captured.update({"outputs": args[4], **kwargs})

    monkeypatch.setattr(modal_app, "_succeed", published)
    monkeypatch.setattr(modal_app, "_fail", lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError(str(args[4]))))
    modal_app._run_tbdub("job-tbdub", started_at=time.time())
    assert captured["outputs"][0]["width"] == 512
    assert probes == ["lipsync.mp4"]
    assert store.job["meta"]["tbdub_output"]["duration"] == 5.0
    assert [record["phase"] for record in store.job["meta"]["tbdub_benchmarks"]] == [
        "gpu_input_mount", "gpu_output_validation", "gpu_output_publish",
    ]


def test_budget_below_one_gpu_second_is_rejected():
    rate = modal_app._rate("H100")
    with pytest.raises(ValueError, match="минимальное время запуска"):
        modal_app._worker_timeout_seconds({"cost_limit_usd": rate / 2}, "H100")
