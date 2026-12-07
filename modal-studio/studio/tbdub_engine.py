"""Official TBDub Teacher and Student adapters with CPU preprocessing and warm pipelines.

The generative stage uses the repository's own ``build_pipeline`` and
``run_inference`` functions: Teacher at 30 steps with reference CFG 2.0 and
audio CFG 6.0, Student at two steps with latent motion. Optional benchmark
hooks report model-load and inference timings independently.
"""

from __future__ import annotations

import hashlib
import importlib.util
import os
import pickle
import signal
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable, Dict, Optional

CKPT = Path("/data/models/tbdub")
REPO = Path("/opt/TBDub")
TEACHER_STEPS = 30
STUDENT_STEPS = 2
REF_CFG_SCALE = 2.0
AUDIO_CFG_SCALE = 6.0
FACE_SHA256 = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"
_MODEL_READY: set[str] = set()
_PIPELINE: Dict[str, Any] = {}
_OFFICIAL_MODULE = None


def checkpoint_files(mode: str):
    """Selected DiT and shared HF files. Sizes are decimal-GB planning inputs, not hashes."""
    if mode not in ("student", "teacher"):
        raise ValueError("Неизвестный режим TBDub")
    return (
        ("TaoLiveAIGC/TBDub", "config.json", "config.json", 0.000002),
        ("TaoLiveAIGC/TBDub", "null_prompt_emb.pt", "null_prompt_emb.pt", 0.0042),
        ("TaoLiveAIGC/TBDub", f"tbdub_{mode}.safetensors", f"tbdub_{mode}.safetensors", 12.6),
        ("KlingTeam/X-Dub", "Wan2.2_VAE.safetensors", "Wan2.2_VAE.safetensors", 1.41),
        ("facebook/hubert-large-ll60k", "config.json", "hubert-large-ll60k/config.json", 0.000002),
        ("facebook/hubert-large-ll60k", "preprocessor_config.json", "hubert-large-ll60k/preprocessor_config.json", 0.000001),
        ("facebook/hubert-large-ll60k", "pytorch_model.bin", "hubert-large-ll60k/pytorch_model.bin", 1.262),
    )


def missing_checkpoint_gb(mode: str) -> float:
    files = [(name, size) for _, _, name, size in checkpoint_files(mode)]
    files.append(("face_landmarker.task", 0.004))
    missing = 0.0
    for name, size in files:
        target = CKPT / name
        try:
            if target.is_file() and target.stat().st_size > 0:
                continue
        except OSError:
            pass
        missing += size
    return missing


def _download(url: str, dest: Path) -> None:
    import requests

    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        return
    with requests.get(url, stream=True, timeout=120) as response:
        response.raise_for_status()
        tmp = dest.with_suffix(dest.suffix + ".part")
        with tmp.open("wb") as handle:
            for chunk in response.iter_content(chunk_size=1 << 20):
                if chunk:
                    handle.write(chunk)
        tmp.replace(dest)


def _fetch(repo: str, name: str, target: Path) -> None:
    from huggingface_hub import hf_hub_download

    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and target.stat().st_size > 0:
        return
    downloaded = Path(hf_hub_download(repo_id=repo, filename=name, local_dir=str(target.parent)))
    if downloaded.resolve() != target.resolve():
        downloaded.replace(target)


def _ensure_face_landmarker() -> None:
    target = CKPT / "face_landmarker.task"
    _download(
        "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        target,
    )
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    if digest != FACE_SHA256:
        target.unlink(missing_ok=True)
        raise RuntimeError("TBDub Face Landmarker имеет неверную SHA-256 контрольную сумму")


def ensure_preprocess_checkpoints(on_stage=None) -> None:
    """Only the manifest and CPU face detector are needed for preprocessing."""
    CKPT.mkdir(parents=True, exist_ok=True)
    if on_stage:
        on_stage("Проверяю TBDub CPU preprocessing")
    _fetch("TaoLiveAIGC/TBDub", "config.json", CKPT / "config.json")
    _ensure_face_landmarker()


def ensure_checkpoints(on_stage=None, *, include_preprocessor: bool = False, mode: str = "teacher") -> None:
    """Fetch only the selected BF16 DiT and the shared weights."""
    if mode not in ("teacher", "student"):
        raise ValueError("Неизвестный режим TBDub")
    CKPT.mkdir(parents=True, exist_ok=True)
    if mode in _MODEL_READY and (CKPT / "config.json").exists():
        return
    if on_stage:
        on_stage(f"Скачиваю TBDub {mode.title()} BF16 (12.6 ГБ)")
    checkpoints = checkpoint_files(mode)
    for repo, name, relative, _size in checkpoints[:3]:
        _fetch(repo, name, CKPT / relative)
    if on_stage:
        on_stage("Проверяю общие VAE и HuBERT")
    for repo, name, relative, _size in checkpoints[3:]:
        _fetch(repo, name, CKPT / relative)
    if include_preprocessor:
        _ensure_face_landmarker()
    _MODEL_READY.add(mode)


def _base_command() -> list[str]:
    return [
        sys.executable,
        str(REPO / "inference.py"),
        "--checkpoint-dir",
        str(CKPT),
        "--config",
        str(CKPT / "config.json"),
    ]


def build_preprocess_command(*, video: str, output_dir: Path, cache_path: Path) -> list[str]:
    return _base_command() + [
        "--video",
        str(video),
        "--output-dir",
        str(output_dir),
        "--sample-name",
        "source",
        "--mediapipe-model",
        str(CKPT / "face_landmarker.task"),
        "--preprocess-cache",
        str(cache_path),
        "--preprocess-only",
    ]


def build_teacher_command(
    *,
    audio: str,
    output_dir: Path,
    sample_name: str,
    preprocess_cache: Path,
    cpu_offload: bool = False,
) -> list[str]:
    """Build the official Teacher CLI contract, with explicit model paths."""
    command = _base_command() + [
        "--video",
        "unused-with-preprocess-cache",
        "--audio",
        str(audio),
        "--output-dir",
        str(output_dir),
        "--sample-name",
        sample_name,
        "--dit-checkpoint",
        str(CKPT / "tbdub_teacher.safetensors"),
        "--vae-checkpoint",
        str(CKPT / "Wan2.2_VAE.safetensors"),
        "--prompt-embedding",
        str(CKPT / "null_prompt_emb.pt"),
        "--hubert-checkpoint",
        str(CKPT / "hubert-large-ll60k"),
        "--mediapipe-model",
        str(CKPT / "face_landmarker.task"),
        "--preprocess-cache",
        str(preprocess_cache),
        "--inference-mode",
        "teacher",
        "--num-inference-steps",
        str(TEACHER_STEPS),
        "--ref-cfg-scale",
        str(REF_CFG_SCALE),
        "--audio-cfg-scale",
        str(AUDIO_CFG_SCALE),
        "--seed",
        "42",
    ]
    if cpu_offload:
        command.append("--cpu-offload")
    return command


def build_student_command(
    *,
    audio: str,
    output_dir: Path,
    sample_name: str,
    preprocess_cache: Path,
    cpu_offload: bool = False,
) -> list[str]:
    command = _base_command() + [
        "--video",
        "unused-with-preprocess-cache",
        "--audio",
        str(audio),
        "--output-dir",
        str(output_dir),
        "--sample-name",
        sample_name,
        "--dit-checkpoint",
        str(CKPT / "tbdub_student.safetensors"),
        "--vae-checkpoint",
        str(CKPT / "Wan2.2_VAE.safetensors"),
        "--prompt-embedding",
        str(CKPT / "null_prompt_emb.pt"),
        "--hubert-checkpoint",
        str(CKPT / "hubert-large-ll60k"),
        "--mediapipe-model",
        str(CKPT / "face_landmarker.task"),
        "--preprocess-cache",
        str(preprocess_cache),
        "--inference-mode",
        "student",
        "--num-student-steps",
        str(STUDENT_STEPS),
        "--sigma-shift",
        "1.0",
        "--motion-from-latents",
        "--seed",
        "42",
    ]
    if cpu_offload:
        command.append("--cpu-offload")
    return command


def _benchmark(hook: Optional[Callable[[Dict[str, Any]], None]], phase: str, started: float, **extra: Any) -> Dict[str, Any]:
    record = {"phase": phase, "seconds": round(max(0.0, time.time() - started), 3), **extra}
    if hook:
        try:
            hook(dict(record))
        except Exception:  # noqa: BLE001
            pass
    return record


def _check_cancel(should_cancel) -> None:
    if should_cancel and should_cancel():
        raise RuntimeError("Отменено пользователем")


def _terminate_process_group(proc: Any) -> None:
    if proc.poll() is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except Exception:  # noqa: BLE001
        proc.terminate()
    try:
        proc.communicate(timeout=10)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except Exception:  # noqa: BLE001
            proc.kill()
        proc.communicate()


def video_digest(video: str) -> str:
    """Content identity shared across jobs and upload paths."""
    digest = hashlib.sha256()
    with Path(video).open("rb") as handle:
        for chunk in iter(lambda: handle.read(4 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _valid_preprocess_cache(cache_path: Path) -> bool:
    if not cache_path.is_file() or cache_path.stat().st_size < 1:
        return False
    try:
        with cache_path.open("rb") as handle:
            cached = pickle.load(handle)
        revision = getattr(_load_official_module(), "PREPROCESS_REVISION", None)
        return bool(
            isinstance(cached, dict)
            and cached.get("preprocess_backend") == "mediapipe"
            and cached.get("preprocess_backend_revision") == revision
            and all(key in cached for key in ("raw_video", "reference_video", "bboxes"))
        )
    except Exception:  # A partial, old or foreign cache is simply regenerated.
        return False


def preprocess(
    *,
    video: str,
    output_dir: Path,
    cache_path: Path,
    timeout_seconds: float = 900,
    should_cancel=None,
    on_stage=None,
    benchmark_hook=None,
) -> Dict[str, Any]:
    """Run official MediaPipe preprocessing once per video content and revision."""
    started = time.time()
    if _valid_preprocess_cache(cache_path):
        if on_stage:
            on_stage("TBDub CPU: использую готовый preprocessing")
        timing = _benchmark(benchmark_hook, "cpu_preprocess", started, cache_hit=True)
        return {"cache_path": str(cache_path), "cache_hit": True, "timings": [timing]}
    ensure_preprocess_checkpoints(on_stage)
    output_dir.mkdir(parents=True, exist_ok=True)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = cache_path.with_name(f"{cache_path.name}.{os.getpid()}.part")
    temporary.unlink(missing_ok=True)
    command = build_preprocess_command(video=video, output_dir=output_dir, cache_path=temporary)
    if on_stage:
        on_stage("TBDub CPU: поиск лица и выравнивание")
    proc = subprocess.Popen(
        command,
        cwd=str(REPO),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True,
    )
    deadline = time.monotonic() + max(1.0, float(timeout_seconds))
    output = ""
    try:
        while True:
            if should_cancel:
                stopped = should_cancel()
                if stopped:
                    raise RuntimeError("Отменено пользователем")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("TBDub CPU preprocessing превысил лимит")
            try:
                output, _ = proc.communicate(timeout=min(1.0, max(0.05, remaining)))
                break
            except subprocess.TimeoutExpired:
                continue
    except Exception:
        _terminate_process_group(proc)
        temporary.unlink(missing_ok=True)
        raise
    if proc.returncode != 0 or not temporary.exists():
        temporary.unlink(missing_ok=True)
        raise RuntimeError(f"TBDub preprocessing failed: {(output or '')[-1600:]}")
    temporary.replace(cache_path)
    timing = _benchmark(benchmark_hook, "cpu_preprocess", started, cache_hit=False)
    return {"cache_path": str(cache_path), "cache_hit": False, "timings": [timing]}


def _load_official_module():
    """Import the official module once per warm worker container."""
    global _OFFICIAL_MODULE
    if _OFFICIAL_MODULE is not None:
        return _OFFICIAL_MODULE
    sys.path.insert(0, str(REPO)) if str(REPO) not in sys.path else None
    spec = importlib.util.spec_from_file_location("tbdub_official_inference", REPO / "inference.py")
    if spec is None or spec.loader is None:
        raise RuntimeError("Не удалось загрузить официальный TBDub inference.py")
    module = importlib.util.module_from_spec(spec)
    previous = sys.modules.get(spec.name)
    # Official inference.py declares a dataclass with postponed annotations.
    # dataclasses resolves them through sys.modules[cls.__module__].__dict__
    # during class creation, so registration must precede exec_module.
    sys.modules[spec.name] = module
    try:
        spec.loader.exec_module(module)
    except Exception:
        if previous is not None:
            sys.modules[spec.name] = previous
        else:
            sys.modules.pop(spec.name, None)
        _OFFICIAL_MODULE = None
        raise
    _OFFICIAL_MODULE = module
    return module


def _sample_from_cache(module: Any, cache_path: Path, audio: str):
    """Read only the cache produced by our CPU stage, never arbitrary user pickle."""
    with cache_path.open("rb") as handle:
        cached = pickle.load(handle)
    if (
        not isinstance(cached, dict)
        or cached.get("preprocess_backend") != "mediapipe"
        or cached.get("preprocess_backend_revision") != getattr(module, "PREPROCESS_REVISION", None)
    ):
        raise ValueError("Несовместимый TBDub preprocessing cache")
    return module.PreprocessedSample(
        raw_video=cached["raw_video"],
        reference_video=cached["reference_video"],
        bboxes=cached["bboxes"],
        audio_path=audio,
    )


def run(
    *,
    video: str,
    audio: str,
    out_path: Path,
    steps: int = TEACHER_STEPS,
    mode: str = "teacher",
    preprocess_cache: Optional[str] = None,
    cpu_offload: bool = False,
    on_stage=None,
    on_progress=None,
    should_cancel=None,
    benchmark_hook=None,
) -> Dict[str, Any]:
    """Run Teacher through the official in-process API and reuse its pipeline."""
    del video, on_progress  # frames come exclusively from the trusted CPU cache
    if mode not in ("teacher", "student"):
        raise ValueError("Неизвестный режим TBDub")
    expected_steps = TEACHER_STEPS if mode == "teacher" else STUDENT_STEPS
    if int(steps) != expected_steps:
        raise ValueError(f"TBDub {mode.title()} разрешает только официальные {expected_steps} шага")
    if not preprocess_cache:
        raise ValueError("TBDub требует завершённый CPU preprocessing cache")
    cache_path = Path(preprocess_cache)
    if not cache_path.is_file():
        raise FileNotFoundError(f"TBDub preprocessing cache не найден: {cache_path}")
    _check_cancel(should_cancel)
    ensure_checkpoints(on_stage, mode=mode)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    module = _load_official_module()
    build_command = build_teacher_command if mode == "teacher" else build_student_command
    command = build_command(
        audio=audio,
        output_dir=out_path.parent,
        sample_name="lipsync",
        preprocess_cache=cache_path,
        cpu_offload=cpu_offload,
    )
    args = module.parse_args(command[2:])

    cold = mode not in _PIPELINE
    if cold:
        if on_stage:
            on_stage(f"TBDub {mode.title()}: загружаю BF16 pipeline")
        load_started = time.time()
        _PIPELINE[mode] = module.build_pipeline(args)
        _benchmark(benchmark_hook, "model_load", load_started, cold_start=True)
    pipeline, prompt_embedding = _PIPELINE[mode]
    _check_cancel(should_cancel)
    sample = _sample_from_cache(module, cache_path, audio)
    if on_stage:
        on_stage(f"TBDub {mode.title()}: синхронизирую губы ({expected_steps} шага)")
    inference_started = time.time()
    result = module.run_inference(pipeline, prompt_embedding, sample, "lipsync", args)
    _check_cancel(should_cancel)
    timing = _benchmark(benchmark_hook, "inference", inference_started, cold_start=cold, steps=expected_steps)
    target = Path(result)
    if not target.exists() or target.stat().st_size < 1024:
        raise RuntimeError("TBDub не создал выходной файл")
    if target.resolve() != out_path.resolve():
        shutil.copy2(target, out_path)
    return {
        "path": str(out_path),
        "seconds": timing["seconds"],
        "mode": mode,
        "steps": expected_steps,
        "ref_cfg_scale": REF_CFG_SCALE,
        "audio_cfg_scale": AUDIO_CFG_SCALE,
        "cold_start": cold,
        "timings": [timing],
    }
