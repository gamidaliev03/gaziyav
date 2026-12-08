"""Benchmark contract: the price estimate may only use a real measurement.

A measurement is silently ignored when the catalogue revision and the
revision written by the benchmark script differ, so both are pinned here.
"""

import json

import pytest

from studio import config, registry


def write_record(tmp_path, model, gpu, name, **overrides):
    folder = tmp_path / "benchmarks" / model["id"]
    folder.mkdir(parents=True, exist_ok=True)
    record = {
        "model_id": model["id"],
        "gpu": gpu,
        "revision": model["benchmark_revision"],
        "ok": True,
        "setup_seconds": 20.0,
        "load_seconds": 0.0,
        "generation_seconds": 40.0,
        "total_seconds": 60.0,
        "cost_usd": 0.04,
    }
    record.update(overrides)
    (folder / name).write_text(json.dumps(record), encoding="utf-8")
    return record


def test_every_visible_model_has_a_benchmark_revision():
    visible = [model for model in registry.models() if registry.model_available(model)]
    assert visible
    for model in visible:
        assert model.get("benchmark_revision"), model["id"]


def test_the_benchmark_scripts_write_the_revision_the_catalogue_expects():
    from scripts import gpu_benchmark, image_benchmark, lipsync_benchmark, reference_benchmark, video_benchmark
    from studio import tts_engine

    assert image_benchmark.REFERENCE_PHOTO.is_file()
    assert lipsync_benchmark.face_photo.is_file()

    for model_id, spec in image_benchmark.IMAGE_MODELS.items():
        assert registry.get_model(model_id)["benchmark_revision"] == spec["revision"]
    for model_id, spec in video_benchmark.VIDEO_MODELS.items():
        assert registry.get_model(model_id)["benchmark_revision"] == spec["revision"]
    assert registry.get_model("qwen3-tts")["benchmark_revision"] == tts_engine.INFERENCE_REVISION
    assert registry.get_model("tbdub-teacher")["benchmark_revision"] == "tbdub-teacher-bf16-30step-v1"
    assert registry.get_model("tbdub-student")["benchmark_revision"] == "tbdub-student-bf16-2step-v1"
    assert registry.get_model("h3-video-ref-quick")["benchmark_revision"] == "h3-reference-quick-int8-v1"
    assert gpu_benchmark is not None and lipsync_benchmark is not None and reference_benchmark is not None


def test_a_tier_benchmark_is_not_scaled_by_the_size_again(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    model = registry.get_model("h3-image-quick")
    write_record(tmp_path, model, "A100-80GB", "A100-80GB-1k.json")
    found = registry.measured_run(model, "A100-80GB", {"size": "1k"})
    assert found is not None
    plan = registry.execution_plan(model, {"size": "1k", "steps": 6})
    assert plan["gpu"] == "A100-80GB"
    # The measurement already ran on 1k: 40 s, not 40 s * 1.
    assert plan["generation_seconds"] == pytest.approx(40.0)
    assert plan["estimate_kind"] == "measured_gpu_benchmark"


def test_a_benchmark_without_a_tier_is_scaled_by_the_size(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    model = registry.get_model("h3-image-quick")
    # A benchmark of the default tier (1k) only.
    write_record(tmp_path, model, "A100-80GB", "A100-80GB.json")
    plan = registry.execution_plan(model, {"size": "4k", "steps": 6})
    assert plan["gpu"] == "A100-80GB"
    # 4k is 16x the pixels of the measured 1k tier.
    assert plan["generation_seconds"] == pytest.approx(40.0 * 16)


def test_benchmark_scripts_only_pass_arguments_the_targets_accept():
    """A wrong keyword only fails inside a paid GPU container, after real money is spent."""
    import ast
    import inspect
    from pathlib import Path

    from studio import downloads, tbdub_engine, tts_engine, video_extend, workflows

    targets = {
        "workflows": workflows,
        "tbdub_engine": tbdub_engine,
        "video_extend": video_extend,
        "tts_engine": tts_engine,
        "downloads": downloads,
    }
    scripts = Path(__file__).resolve().parents[1] / "scripts"
    checked = 0
    for path in sorted(scripts.glob("*_benchmark.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
                continue
            owner = node.func.value
            if not isinstance(owner, ast.Name) or owner.id not in targets:
                continue
            function = getattr(targets[owner.id], node.func.attr, None)
            assert function is not None, f"{path.name}: {owner.id}.{node.func.attr} does not exist"
            assert not [kw for kw in node.keywords if kw.arg is None], f"{path.name}: **kwargs in {node.func.attr}"
            kwargs = {kw.arg: None for kw in node.keywords if kw.arg}
            try:
                inspect.signature(function).bind(*[None] * len(node.args), **kwargs)
            except TypeError as exc:
                raise AssertionError(f"{path.name}: {owner.id}.{node.func.attr}: {exc}") from exc
            checked += 1
    assert checked >= 5


def test_image_benchmark_measures_the_catalogue_step_count():
    from scripts import image_benchmark

    for model_id in image_benchmark.IMAGE_MODELS:
        model = registry.get_model(model_id)
        assert image_benchmark.catalogue_steps(model_id) == int(model["defaults"]["steps"]), model_id


def test_a_benchmark_of_another_revision_is_ignored(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    model = registry.get_model("h3-image-quick")
    write_record(tmp_path, model, "A100-80GB", "A100-80GB-1k.json", revision="some-older-revision")
    baseline = registry.measured_run(model, "A100-80GB", {"size": "1k"})
    assert baseline["revision"] == model["benchmark_revision"]
    assert baseline["generation_seconds"] != 40.0
