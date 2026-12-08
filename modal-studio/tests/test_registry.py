import json

import pytest

from studio import registry


def test_core_models_present():
    ids = {model["id"] for model in registry.models()}
    for model_id in ("h3-image-quick", "h3-image", "h3-video-quick", "h3-video", "qwen3-tts", "latentsync-1.6"):
        assert model_id in ids


def test_public_catalog_has_prices_and_params():
    catalog = registry.public_catalog()
    for model in catalog["models"]:
        assert model["price_usd"] >= 0
        assert model["params"], model["id"]
        assert "weights" not in model


def test_catalog_distinguishes_cached_cold_and_unknown_weights():
    missing = {"h3-image-quick": 0.0, "qwen3-tts": 4.5}
    catalog = registry.public_catalog(lambda model, params: missing.get(model["id"]))
    by_id = {model["id"]: model for model in catalog["models"]}
    assert by_id["h3-image-quick"]["weight_cache"] == "cached"
    assert by_id["qwen3-tts"]["weight_cache"] == "first-run"
    assert "weight_cache" not in by_id["tbdub-student"]


def test_image_size_is_on_the_32px_grid():
    width, height = registry.image_size("16:9", "2k")
    assert width % 32 == 0 and height % 32 == 0
    assert 3_000_000 < width * height < 5_000_000


def test_video_length_matches_h3_grid():
    assert registry.video_frames(5) == 124
    assert registry.video_frames(10) == 243
    assert (registry.video_frames(5) - 5) % 17 == 0


def test_normalize_params_clamps_steps_and_randomizes_seed():
    model = registry.get_model("h3-image-quick")
    params = registry.normalize_params(model, {"prompt": "x", "steps": 1000, "seed": -1})
    assert params["steps"] == 60
    assert params["seed"] >= 0


def test_required_inputs():
    model = registry.get_model("latentsync-1.6")
    missing = registry.missing_inputs(model, {})
    assert set(missing) == {"video", "audio"}


def test_public_catalog_marks_real_gpu_and_adapter_only_entries():
    catalog = registry.public_catalog()
    assert catalog["estimates_verified"] is False
    for entry in catalog["models"]:
        raw = registry.get_model(entry["id"])
        assert registry.model_available(raw)
        assert entry["verification"] in ("real-gpu", "partial", "adapter-unverified")
        assert entry["verified"] is (entry["verification"] == "real-gpu")
        if entry["task"] == "tts":
            mode_spec = next(param for param in entry["params"] if param["key"] == "tts_mode")
            assert mode_spec["options"] == ["preset", "clone", "design"]
            assert raw["adapter_modes"] == []
            assert raw["verified_modes"] == ["preset", "clone", "design"]
    ids = {entry["id"] for entry in catalog["models"]}
    assert "qwen-image-2.1" in ids
    assert "wan22-a14b" not in ids
    assert "h3-selected-clip-edit" in catalog["unsupported_features"]


def test_execution_plan_prices_all_phases_and_ignores_manual_gpu():
    for model in registry.models():
        if not registry.model_available(model):
            continue
        params = registry.default_params(model)
        plan = registry.execution_plan(model, params)
        eligible = [item for item in plan["candidates"] if item["measured"]] or plan["candidates"]
        fastest = min(item["gpu_seconds"] for item in eligible)
        ranked = [item for item in eligible if item["gpu_seconds"] <= max(1.0, fastest * 1.6)]
        cheapest = min(ranked, key=lambda item: (item["cost_usd"], item["total_seconds"], item["gpu"]))
        assert plan["gpu"] == cheapest["gpu"]
        assert plan["startup_seconds"] >= 0
        assert plan["generation_seconds"] > 0
        if plan["weights_gb"]:
            assert plan["download_seconds"] + plan["tbdub_weight_download_seconds"] > 0
            assert plan["load_seconds"] >= 0
        for candidate in plan["candidates"]:
            phases = sum(
                candidate[key]
                for key in ("startup_seconds", "download_seconds", "load_seconds", "generation_seconds")
            )
            rate = registry.gpus()[candidate["gpu"]]["usd_per_sec"]
            assert candidate["total_seconds"] == pytest.approx(phases + candidate["tbdub_cpu_seconds"], abs=0.02)
            assert candidate["cost_usd"] == pytest.approx(phases * rate + candidate["tbdub_cpu_usd"], abs=0.0001)
        assert registry.resolve_gpu(model, "B300", params) == plan["gpu"]
        assert plan["estimate_kind"] in ("unverified_cold_start_estimate", "measured_gpu_benchmark")


def test_minimax_video_defaults_and_schema_are_capped_at_720p():
    for model in registry.models():
        if model.get("task") not in ("h3_video", "h3_extend", "h3_reference"):
            continue
        params = registry.default_params(model)
        assert params["resolution"] == "480p"
        resolution = next(spec for spec in registry.resolved_params(model) if spec["key"] == "resolution")
        assert resolution["options"] == ["480p", "720p"]
        normalized = registry.normalize_params(model, {"resolution": "1080p"})
        assert normalized["resolution"] == "480p"


def test_tts_plan_counts_only_selected_mode_weights():
    model = registry.get_model("qwen3-tts")
    assert registry.required_weights(model, {"tts_mode": "preset"}) == ["qwen3-tts-custom"]
    assert registry.required_weights(model, {"tts_mode": "clone"}) == ["qwen3-tts-base"]
    assert registry.required_weights(model, {"tts_mode": "design"}) == ["qwen3-tts-design"]


def test_real_gpu_models_stay_on_attested_hardware():
    expected = {
        "h3-image-quick": "A100-80GB",
        "h3-image-edit-quick": "H100",
        "h3-video-extend": "H100",
    }
    for model_id, gpu in expected.items():
        model = registry.get_model(model_id)
        assert registry.gpu_options(model) == [gpu]
        assert registry.resolve_gpu(model, "B300") == gpu
    teacher = registry.get_model("tbdub-teacher")
    assert registry.gpu_options(teacher) == ["A100-80GB", "L40S"]
    assert registry.resolve_gpu(teacher, "B300") == "L40S"
    student = registry.get_model("tbdub-student")
    assert registry.gpu_options(student) == ["L40S"]
    quick = registry.get_model("h3-video-quick")
    assert registry.gpu_options(quick) == ["H100", "A100-80GB", "L40S"]
    assert registry.resolve_gpu(quick, "B300") == "L40S"
    assert registry.gpu_options(registry.get_model("qwen3-tts")) == ["L4", "A100-40GB"]
    assert registry.resolve_gpu(registry.get_model("qwen3-tts"), "B300") == "L4"
    assert registry.gpu_options(registry.get_model("qwen-image-2.1")) == ["A100-80GB", "H100"]
    assert registry.resolve_gpu(registry.get_model("qwen-image-2.1"), "B300") == "A100-80GB"


def test_cost_optimizer_can_choose_a_different_eligible_gpu():
    model = {
        "id": "synthetic-cost-test",
        "kind": "image",
        "task": "image",
        "gpu": "H100",
        "estimate_gpu": "H100",
        "gpu_options": ["H100", "A100-80GB", "L40S"],
        "estimate_seconds": 100,
        "weights": [],
        "params": [],
    }
    plan = registry.execution_plan(model, cold_start=True, weights_cached=True)
    # A100-80GB is estimated slower than H100 but cheaper end-to-end.
    assert plan["gpu"] == "A100-80GB"
    assert plan["generation_seconds"] > next(
        item["generation_seconds"] for item in plan["candidates"] if item["gpu"] == "H100"
    )
    assert registry.resolve_gpu(model, "H100") == plan["gpu"]


def test_attested_default_jobs_fit_deployed_safety_caps():
    from studio import config

    for entry in registry.public_catalog()["models"]:
        raw = registry.get_model(entry["id"])
        assert 0 < entry["price_usd"] <= config.MAX_JOB_COST_USD
        assert entry["estimate_seconds"] <= min(config.MAX_JOB_SECONDS, raw["timeout_seconds"])
        assert entry["price_usd"] * config.JOB_COST_SAFETY_FACTOR <= config.DAILY_CAP_USD


def test_prewarm_excludes_wan_hidden_and_adapter_only_models():
    assert registry.prewarm_available(registry.get_model("wan22-a14b")) is False
    assert registry.prewarm_available(registry.get_model("latentsync-1.6")) is False
    assert registry.prewarm_available(registry.get_model("tbdub-teacher")) is False
    assert registry.prewarm_available(registry.get_model("h3-video-extend")) is False
    assert registry.prewarm_available(registry.get_model("h3-video-quick")) is True
    assert registry.prewarm_available(registry.get_model("qwen3-tts")) is True



def test_successful_measured_gpu_joins_automatic_planning_with_real_phases(tmp_path, monkeypatch):
    from studio import config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    model = {
        "id": "measured-tts-test",
        "task": "tts",
        "kind": "tts",
        "gpu": "H100",
        "gpu_options": ["H100", "A100-80GB", "L40S"],
        "verified_gpus": ["H100"],
        "benchmark_revision": "test-revision",
        "estimate_seconds": 100,
        "estimate_gpu": "H100",
        "weights": [],
        "params": [],
    }
    record = {
        "ok": True,
        "revision": "test-revision",
        "setup_seconds": 2,
        "load_seconds": 1,
        "generation_seconds": 4,
    }
    target = tmp_path / "benchmarks" / model["id"] / "L40S.json"
    target.parent.mkdir(parents=True)
    target.write_text(json.dumps(record), encoding="utf-8")
    assert registry.gpu_options(model) == ["H100", "L40S"]
    plan = registry.execution_plan(model, cold_start=True)
    assert plan["gpu"] == "L40S"
    assert plan["estimate_kind"] == "measured_gpu_benchmark"
    assert plan["total_seconds"] == pytest.approx(7)
    assert plan["cost_usd"] == pytest.approx(7 * registry.gpus()["L40S"]["usd_per_sec"], abs=0.000001)
    warm = registry.execution_plan(model, cold_start=False, weights_cached=True)
    assert warm["total_seconds"] == pytest.approx(6)
    record["revision"] = "old-code"
    target.write_text(json.dumps(record), encoding="utf-8")
    assert registry.gpu_options(model) == ["H100"]


def test_setup_only_benchmark_does_not_break_public_catalog(tmp_path, monkeypatch):
    from studio import config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    model = registry.get_model("qwen-image-2.1")
    target = tmp_path / "benchmarks" / model["id"] / "H100-2k.json"
    target.parent.mkdir(parents=True)
    target.write_text(json.dumps({
        "ok": True,
        "revision": "qwen-image-2.1-bf16-v1",
        "setup_seconds": 16.632,
        "generation_seconds": 39.324,
    }), encoding="utf-8")
    plan = registry.execution_plan(model, weights_cached=True)
    h100 = next(candidate for candidate in plan["candidates"] if candidate["gpu"] == "H100")
    assert h100["load_seconds"] == 0.0
    assert h100["total_seconds"] == pytest.approx(55.956, abs=0.01)
    assert any(entry["id"] == "qwen-image-2.1" for entry in registry.public_catalog()["models"])


def test_catalog_does_not_call_an_enabled_model_unsupported():
    catalog = registry.public_catalog()
    enabled = {entry["id"] for entry in catalog["models"]}
    for model_id in enabled:
        assert model_id not in catalog["unsupported_features"], model_id
    assert "h3-selected-clip-edit" in catalog["unsupported_features"]


def test_one_broken_catalog_row_does_not_break_the_api(monkeypatch):
    good = registry.get_model("h3-image-quick")
    broken = {
        "id": "broken-row",
        "title": "Broken",
        "kind": "image",
        "task": "h3_image",
        "verification": "real-gpu",
        "gpu_options": [],
        "params": [],
    }
    monkeypatch.setattr(registry, "models", lambda: [good, broken])
    catalog = registry.public_catalog()
    ids = {entry["id"] for entry in catalog["models"]}
    assert "h3-image-quick" in ids
    assert "broken-row" not in ids


def test_tiered_image_benchmark_replaces_the_planning_estimate(tmp_path, monkeypatch):
    from studio import config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    model = registry.get_model("qwen-image-2.1")
    bench = tmp_path / "benchmarks" / "qwen-image-2.1"
    bench.mkdir(parents=True)
    (bench / "A100-80GB-2k.json").write_text(
        json.dumps(
            {
                "ok": True,
                "revision": "qwen-image-2.1-bf16-v1",
                "setup_seconds": 22.1,
                "load_seconds": 0.0,
                "generation_seconds": 57.27,
            }
        ),
        encoding="utf-8",
    )
    plan = registry.execution_plan(model, registry.default_params(model), weights_cached=True)
    assert plan["gpu"] == "A100-80GB"
    assert plan["estimate_kind"] == "measured_gpu_benchmark"
    assert plan["startup_seconds"] == 22.1
    assert plan["download_seconds"] == 0.0
    rate = registry.gpus()["A100-80GB"]["usd_per_sec"]
    assert plan["cost_usd"] == pytest.approx((22.1 + 57.27) * rate, abs=0.0002)


def test_tts_plan_scales_with_the_spoken_text_length(tmp_path, monkeypatch):
    from studio import config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    bench = tmp_path / "benchmarks" / "qwen3-tts"
    bench.mkdir(parents=True)
    (bench / "L4.json").write_text(
        json.dumps(
            {
                "ok": True,
                "revision": "qwen3-tts-bf16-sdpa-v2",
                "setup_seconds": 0.179,
                "load_seconds": 16.777,
                "generation_seconds": 17.917,
                "audio_seconds": 5.2,
            }
        ),
        encoding="utf-8",
    )
    model = registry.get_model("qwen3-tts")
    short = registry.execution_plan(model, {"tts_mode": "design", "tts_text": "x" * 80}, weights_cached=True)
    long = registry.execution_plan(model, {"tts_mode": "design", "tts_text": "x" * 800}, weights_cached=True)
    assert long["generation_seconds"] == pytest.approx(short["generation_seconds"] * 10, rel=0.01)
    assert long["cost_usd"] > short["cost_usd"] * 4
    assert long["startup_seconds"] == short["startup_seconds"]
    assert long["total_seconds"] < model["timeout_seconds"]


def test_fresh_workspace_uses_bundled_measurement_and_cpu_prep(tmp_path, monkeypatch):
    from studio import config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    model = registry.get_model("h3-video-quick")
    cached = registry.execution_plan(model, weights_cached=True)
    cold = registry.execution_plan(model, cpu_download_gb=25)
    assert cold["gpu"] == cached["gpu"] == "L40S"
    assert cold["estimate_kind"] == "measured_gpu_benchmark"
    assert cold["gpu_seconds"] == cached["gpu_seconds"]
    assert cold["cpu_prep_seconds"] > 0
    assert cold["cost_usd"] - cached["cost_usd"] == pytest.approx(cold["cpu_prep_usd"], abs=0.000002)
