import hashlib
import pickle
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from threading import Barrier
from types import SimpleNamespace

import pytest

from studio import tbdub_engine


def test_teacher_weights_are_selective_and_hubert_is_isolated(tmp_path, monkeypatch):
    fetched = []
    monkeypatch.setattr(tbdub_engine, "CKPT", tmp_path)

    def fetch(checkpoint):
        fetched.append(checkpoint)

    monkeypatch.setattr(tbdub_engine, "_fetch", fetch)
    monkeypatch.setattr(tbdub_engine, "_ensure_face_landmarker", lambda: None)
    tbdub_engine.ensure_checkpoints()
    paths = {checkpoint.relative for checkpoint in fetched}
    assert "tbdub_teacher.safetensors" in paths
    assert "tbdub_student.safetensors" not in paths
    assert "hubert-large-ll60k/config.json" in paths
    assert "config.json" in paths


def test_cpu_preprocess_needs_only_manifest_and_face_model(tmp_path, monkeypatch):
    fetched = []
    monkeypatch.setattr(tbdub_engine, "CKPT", tmp_path)
    monkeypatch.setattr(tbdub_engine, "_fetch", lambda checkpoint: fetched.append((checkpoint.repo, checkpoint.relative)))
    monkeypatch.setattr(tbdub_engine, "_ensure_face_landmarker", lambda: fetched.append(("mediapipe", "face")))
    tbdub_engine.ensure_preprocess_checkpoints()
    assert fetched == [("TaoLiveAIGC/TBDub", "config.json"), ("mediapipe", "face")]


def test_teacher_command_uses_official_sampling_and_cache(tmp_path):
    command = tbdub_engine.build_teacher_command(
        audio="driving.wav",
        output_dir=tmp_path,
        sample_name="lipsync",
        preprocess_cache=tmp_path / "cache.pkl",
        cpu_offload=True,
    )
    assert command[command.index("--inference-mode") + 1] == "teacher"
    assert command[command.index("--num-inference-steps") + 1] == "30"
    assert command[command.index("--ref-cfg-scale") + 1] == "2.0"
    assert command[command.index("--audio-cfg-scale") + 1] == "6.0"
    assert command[command.index("--dit-checkpoint") + 1].endswith("tbdub_teacher.safetensors")
    assert command[command.index("--preprocess-cache") + 1].endswith("cache.pkl")
    assert "--cpu-offload" in command
    assert "--motion-from-latents" not in command


def test_student_uses_official_two_step_latent_motion_and_selective_weights(tmp_path, monkeypatch):
    command = tbdub_engine.build_student_command(
        audio="driving.wav", output_dir=tmp_path, sample_name="lipsync", preprocess_cache=tmp_path / "cache.pkl"
    )
    assert command[command.index("--inference-mode") + 1] == "student"
    assert command[command.index("--num-student-steps") + 1] == "2"
    assert command[command.index("--sigma-shift") + 1] == "1.0"
    assert "--motion-from-latents" in command
    assert command[command.index("--dit-checkpoint") + 1].endswith("tbdub_student.safetensors")
    fetched = []
    monkeypatch.setattr(tbdub_engine, "CKPT", tmp_path)
    monkeypatch.setattr(tbdub_engine, "_fetch", lambda checkpoint: fetched.append(checkpoint.relative))
    tbdub_engine.ensure_checkpoints(mode="student")
    assert "tbdub_student.safetensors" in fetched
    assert "tbdub_teacher.safetensors" not in fetched


def test_cpu_preprocess_command_does_not_load_generative_weights(tmp_path):
    command = tbdub_engine.build_preprocess_command(
        video="source.mp4", output_dir=tmp_path, cache_path=tmp_path / "cache.pkl"
    )
    assert "--preprocess-only" in command
    assert "--dit-checkpoint" not in command
    assert "--vae-checkpoint" not in command
    assert "--hubert-checkpoint" not in command


def test_preprocess_producer_validates_frames_and_skips_preview_and_repeat_reads(tmp_path, monkeypatch):
    cache = tmp_path / "prepared.pkl"
    calls = []
    args = SimpleNamespace(preprocess_cache=str(cache), video="source.mp4")
    sample = SimpleNamespace(
        raw_video=["full"], reference_video=["aligned"], bboxes=[[0, 0, 2, 2]],
    )

    def prepare(video, audio, requested):
        assert video == audio == "source.mp4"
        Path(requested.preprocess_report).write_text(
            '{"detection_seconds": 2, "landmark_seconds": 1, "worker_wall_seconds": 4, "preprocessing_seconds": 5}',
            encoding="utf-8",
        )
        calls.append("prepare")
        return sample

    module = SimpleNamespace(
        PREPROCESS_REVISION="upstream",
        parse_args=lambda _: args,
        preprocess_inputs=prepare,
        validate_sample=lambda value: calls.append(("validate", value)),
        save_preprocess_preview=lambda *a: pytest.fail("an inference job does not use the preview"),
    )
    monkeypatch.setattr(tbdub_engine, "_load_official_module", lambda: module)
    monkeypatch.setattr(tbdub_engine, "_cache_revision", lambda: "upstream")
    tbdub_engine._prepare_cache_cli()
    assert calls == ["prepare", ("validate", sample)]
    assert pickle.loads(cache.read_bytes())["raw_video"] == sample.raw_video
    marker = tbdub_engine._read_cache_marker(cache, "upstream")
    assert marker["timings"][0] == {"phase": "cpu_face_detection", "seconds": 2}
    assert marker["timings"][3] == {"phase": "cpu_decode_crop", "seconds": 1}

    monkeypatch.setattr(tbdub_engine.pickle, "load", lambda *_: pytest.fail("the CPU reopened a validated pickle"))
    reused = tbdub_engine.preprocess(video="source.mp4", output_dir=tmp_path, cache_path=cache)
    assert reused["cache_hit"]
    cache.write_bytes(b"truncated")
    assert tbdub_engine._read_cache_marker(cache, "upstream") is None


def test_warm_pipeline_is_reused_and_benchmarked(tmp_path, monkeypatch):
    calls = []
    benchmarks = []
    cache = tmp_path / "cache.pkl"
    cache.write_bytes(
        pickle.dumps(
            {
                "preprocess_backend": "mediapipe",
                "preprocess_backend_revision": "test-revision",
                "raw_video": ["raw"],
                "reference_video": ["reference"],
                "bboxes": [[0, 0, 512, 512]],
            }
        )
    )

    class FakeModule:
        PREPROCESS_REVISION = "test-revision"

        class PreprocessedSample:
            def __init__(self, **kwargs):
                self.__dict__.update(kwargs)

        @staticmethod
        def parse_args(argv):
            return SimpleNamespace(argv=argv)

        @staticmethod
        def build_pipeline(args):
            calls.append("load")
            return object(), object()

        @staticmethod
        def run_inference(pipeline, prompt, sample, sample_name, args):
            calls.append("inference")
            target = tmp_path / f"result-{len(calls)}.mp4"
            target.write_bytes(b"0" * 2048)
            return target

    monkeypatch.setattr(tbdub_engine, "_PIPELINE", {})
    monkeypatch.setattr(tbdub_engine, "_load_official_module", lambda: FakeModule)
    monkeypatch.setattr(tbdub_engine, "ensure_checkpoints", lambda *args, **kwargs: None)
    first = tbdub_engine.run(
        video="unused.mp4",
        audio="driving.wav",
        out_path=tmp_path / "first.mp4",
        preprocess_cache=str(cache),
        benchmark_hook=benchmarks.append,
    )
    second = tbdub_engine.run(
        video="unused.mp4",
        audio="driving.wav",
        out_path=tmp_path / "second.mp4",
        preprocess_cache=str(cache),
        benchmark_hook=benchmarks.append,
    )
    assert calls == ["load", "inference", "inference"]
    assert first["cold_start"] is True
    assert second["cold_start"] is False
    assert [record["phase"] for record in benchmarks] == [
        "gpu_checkpoint_check", "model_load", "gpu_cache_read", "inference",
        "gpu_checkpoint_check", "gpu_cache_read", "inference",
    ]
    assert benchmarks[1]["cold_start"] is True
    assert (tmp_path / "first.mp4").read_bytes() == b"0" * 2048
    assert (tmp_path / "second.mp4").read_bytes() == b"0" * 2048
    assert not (tmp_path / "result-2.mp4").exists()
    assert not (tmp_path / "result-3.mp4").exists()


def test_official_step_counts_are_enforced_per_variant(tmp_path):
    with pytest.raises(ValueError, match="30"):
        tbdub_engine.run(video="v", audio="a", out_path=tmp_path / "out.mp4", steps=20)
    with pytest.raises(ValueError, match="2"):
        tbdub_engine.run(video="v", audio="a", out_path=tmp_path / "out.mp4", mode="student", steps=20)
    with pytest.raises(ValueError, match="режим"):
        tbdub_engine.run(video="v", audio="a", out_path=tmp_path / "out.mp4", mode="unknown")


def test_official_dataclass_loads_and_cpu_cache_builds_the_same_sample_type(tmp_path, monkeypatch):
    """Regression: exec_module without sys.modules breaks dataclass annotations."""
    module_name = "tbdub_official_inference"
    previous = sys.modules.pop(module_name, None)
    (tmp_path / "inference.py").write_text(
        "from __future__ import annotations\n"
        "from dataclasses import dataclass\n"
        "from typing import Any\n"
        "PREPROCESS_REVISION = 'cpu-revision'\n"
        "@dataclass\n"
        "class PreprocessedSample:\n"
        "    raw_video: list[Any]\n"
        "    reference_video: list[Any]\n"
        "    bboxes: list[list[int]]\n"
        "    audio_path: str\n",
        encoding="utf-8",
    )
    cache = tmp_path / "cache.pkl"
    cache.write_bytes(
        pickle.dumps(
            {
                "preprocess_backend": "mediapipe",
                "preprocess_backend_revision": "cpu-revision",
                "raw_video": ["raw"],
                "reference_video": ["reference"],
                "bboxes": [[0, 0, 512, 512]],
            }
        )
    )
    monkeypatch.setattr(tbdub_engine, "REPO", tmp_path)
    monkeypatch.setattr(tbdub_engine, "_OFFICIAL_MODULE", None)
    try:
        module = tbdub_engine._load_official_module()
        assert sys.modules[module_name] is module
        sample = tbdub_engine._sample_from_cache(module, cache, "driving.wav")
        assert sample.__class__ is module.PreprocessedSample
        assert sample.audio_path == "driving.wav"
        restored = pickle.loads(pickle.dumps(sample))
        assert restored.__class__ is module.PreprocessedSample
        assert tbdub_engine._load_official_module() is module
    finally:
        sys.modules.pop(module_name, None)
        if previous is not None:
            sys.modules[module_name] = previous


def test_video_digest_depends_on_content_not_upload_path(tmp_path):
    first = tmp_path / "first.mp4"
    second = tmp_path / "second.mp4"
    first.write_bytes(b"same video")
    second.write_bytes(b"same video")
    assert tbdub_engine.video_digest(str(first)) == tbdub_engine.video_digest(str(second))
    second.write_bytes(b"changed video")
    assert tbdub_engine.video_digest(str(first)) != tbdub_engine.video_digest(str(second))


def test_cpu_preprocess_reuses_valid_cache_without_starting_subprocess(tmp_path, monkeypatch):
    video = tmp_path / "source.mp4"
    video.write_bytes(b"video")
    cache = tmp_path / "cache.pkl"
    cache.write_bytes(pickle.dumps({
        "preprocess_backend": "mediapipe",
        "preprocess_backend_revision": "current-revision",
        "raw_video": ["raw"],
        "reference_video": ["reference"],
        "bboxes": [[0, 0, 512, 512]],
    }))
    monkeypatch.setattr(tbdub_engine, "_load_official_module", lambda: SimpleNamespace(PREPROCESS_REVISION="current-revision"))
    monkeypatch.setattr(tbdub_engine, "ensure_preprocess_checkpoints", lambda *args: (_ for _ in ()).throw(AssertionError("weights checked on cache hit")))
    monkeypatch.setattr(tbdub_engine.subprocess, "Popen", lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("subprocess started on cache hit")))
    result = tbdub_engine.preprocess(video=str(video), output_dir=tmp_path / "out", cache_path=cache)
    assert result["cache_hit"] is True
    assert result["timings"][0]["cache_hit"] is True


def test_cpu_preprocess_replaces_bad_cache_atomically(tmp_path, monkeypatch):
    video = tmp_path / "source.mp4"
    video.write_bytes(b"video")
    cache = tmp_path / "cache.pkl"
    cache.write_bytes(b"partial cache")
    monkeypatch.setattr(tbdub_engine, "_load_official_module", lambda: SimpleNamespace(PREPROCESS_REVISION="current-revision"))
    monkeypatch.setattr(tbdub_engine, "ensure_preprocess_checkpoints", lambda *args: None)

    class FakeProcess:
        returncode = 0
        pid = 12345

        def __init__(self, command):
            self.command = command

        def communicate(self, timeout=None):
            target = Path(self.command[self.command.index("--preprocess-cache") + 1])
            target.write_bytes(pickle.dumps({
                "preprocess_backend": "mediapipe",
                "preprocess_backend_revision": "current-revision",
                "raw_video": ["new"],
                "reference_video": ["reference"],
                "bboxes": [[0, 0, 512, 512]],
            }))
            return "ok", None

    processes = []
    monkeypatch.setattr(tbdub_engine.subprocess, "Popen", lambda command, **kwargs: processes.append(FakeProcess(command)) or processes[-1])
    result = tbdub_engine.preprocess(video=str(video), output_dir=tmp_path / "out", cache_path=cache)
    assert result["cache_hit"] is False
    assert result["timings"][0]["cache_hit"] is False
    assert tbdub_engine._valid_preprocess_cache(cache) is True
    temporary = Path(processes[0].command[processes[0].command.index("--preprocess-cache") + 1])
    assert temporary.parent == cache.parent
    assert temporary.name.startswith(f"{cache.name}.")
    assert temporary.suffix == ".part"
    assert not temporary.exists()


def test_reused_worker_repairs_missing_checkpoint_before_handoff(tmp_path, monkeypatch):
    monkeypatch.setattr(tbdub_engine, "CKPT", tmp_path)
    def fetch(checkpoint):
        target = tmp_path / checkpoint.relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"weight")
    monkeypatch.setattr(tbdub_engine, "_fetch", fetch)
    tbdub_engine.ensure_checkpoints(mode="student")
    checkpoint = tmp_path / "tbdub_student.safetensors"
    checkpoint.unlink()
    tbdub_engine.ensure_checkpoints(mode="student")
    assert checkpoint.is_file()


def test_partial_checkpoint_counts_as_missing_and_only_verified_download_is_published(tmp_path, monkeypatch):
    monkeypatch.setattr(tbdub_engine, "CKPT", tmp_path)
    payload = b"test-checkpoint"
    checkpoint = replace(tbdub_engine._DIT["student"], size=len(payload), sha256=hashlib.sha256(payload).hexdigest())
    monkeypatch.setitem(tbdub_engine._DIT, "student", checkpoint)
    target = tmp_path / checkpoint.relative
    target.write_bytes(payload[:3])
    cold = tbdub_engine.missing_checkpoint_gb("student")
    assert cold == sum(c.size for c in (*tbdub_engine.checkpoint_files("student"), tbdub_engine._FACE)) / 1e9

    responses = iter((payload[:6], b"x" * len(payload), payload))
    requested = []

    def download(*, repo_id, filename, revision, local_dir):
        requested.append((repo_id, filename, revision))
        staged = Path(local_dir) / filename
        assert staged != target
        staged.write_bytes(next(responses))
        return staged

    monkeypatch.setitem(sys.modules, "huggingface_hub", SimpleNamespace(hf_hub_download=download))
    for _ in range(2):
        with pytest.raises(RuntimeError, match="SHA-256"):
            tbdub_engine._fetch(checkpoint)
        assert target.read_bytes() == payload[:3]
        assert tbdub_engine.missing_checkpoint_gb("student") == cold
        assert list(tmp_path.iterdir()) == [target]
    tbdub_engine._fetch(checkpoint)
    tbdub_engine._fetch(checkpoint)
    assert target.read_bytes() == payload
    assert tbdub_engine.missing_checkpoint_gb("student") == pytest.approx(cold - len(payload) / 1e9)
    assert requested == [("TaoLiveAIGC/TBDub", checkpoint.relative, "b1ac43698859d35bca475301834be9d6133472e2")] * 3


def test_concurrent_cold_preparation_repairs_same_size_file_once(tmp_path, monkeypatch):
    monkeypatch.setattr(tbdub_engine, "CKPT", tmp_path)
    payload = b"face-bundle"
    checkpoint = replace(tbdub_engine._FACE, size=len(payload), sha256=hashlib.sha256(payload).hexdigest())
    monkeypatch.setattr(tbdub_engine, "_FACE", checkpoint)
    target = tmp_path / checkpoint.relative
    target.write_bytes(b"x" * len(payload))
    barrier = Barrier(2)
    requests = []

    def download(url, staged):
        assert staged != target
        requests.append(url)
        staged.write_bytes(payload)
        return staged

    def prepare():
        barrier.wait(timeout=5)
        tbdub_engine._ensure_face_landmarker()

    monkeypatch.setattr(tbdub_engine, "_download", download)
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(prepare) for _ in range(2)]
        for future in futures:
            future.result(timeout=5)
    assert requests == [tbdub_engine._FACE_URL]
    assert target.read_bytes() == payload
    assert sorted(file.name for file in tmp_path.iterdir()) == [f".{target.name}.verified", target.name]


def test_cpu_preprocess_rejects_truncated_cache_despite_exit_zero(tmp_path, monkeypatch):
    video = tmp_path / "source.mp4"
    video.write_bytes(b"video")
    cache = tmp_path / "cache.pkl"
    monkeypatch.setattr(tbdub_engine, "ensure_preprocess_checkpoints", lambda *args: None)

    class FakeProcess:
        returncode = 0

        def communicate(self, timeout=None):
            return "unexpected partial result", None

    def spawn(command, **kwargs):
        temporary = Path(command[command.index("--preprocess-cache") + 1])
        temporary.write_bytes(pickle.dumps({"preprocess_backend": "mediapipe"})[:-1])
        return FakeProcess()

    monkeypatch.setattr(tbdub_engine.subprocess, "Popen", spawn)
    with pytest.raises(RuntimeError, match="cache"):
        tbdub_engine.preprocess(video=str(video), output_dir=tmp_path / "out", cache_path=cache)
    assert not cache.exists()
    assert not list(tmp_path.glob("*.part"))
