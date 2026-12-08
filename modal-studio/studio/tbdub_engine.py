"""Official TBDub Teacher and Student adapters with CPU preprocessing and warm pipelines.

The generative stage uses the repository's own ``build_pipeline`` and
``run_inference`` functions: Teacher at 30 steps with reference CFG 2.0 and
audio CFG 6.0, Student at two steps with latent motion. Optional benchmark
hooks report model-load and inference timings independently.
"""

from __future__ import annotations

import ast
import fcntl
import hashlib
import importlib.util
import json
import os
import pickle
import signal
import subprocess
import sys
import tempfile
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, Optional

CKPT = Path("/data/models/tbdub")
REPO = Path("/opt/TBDub")
TEACHER_STEPS = 30
STUDENT_STEPS = 2
REF_CFG_SCALE = 2.0
AUDIO_CFG_SCALE = 6.0
_PIPELINE: Dict[str, Any] = {}
_OFFICIAL_MODULE = None
_TBDUB_REPO = "TaoLiveAIGC/TBDub"
_HUBERT_REPO = "facebook/hubert-large-ll60k"
_FACE_URL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
_REVISIONS = {
    _TBDUB_REPO: "b1ac43698859d35bca475301834be9d6133472e2",
    "KlingTeam/X-Dub": "c84e9612b7c1160f06ea609882e12efd83cacbbe",
    _HUBERT_REPO: "ff022d095678a2995f3c49bab18a96a9e553f782",
}


@dataclass(frozen=True)
class Checkpoint:
    repo: str
    relative: str
    size: int
    sha256: str


# The upstream TBDub V1.1 manifest and the pinned Hugging Face trees identify the
# binaries by exact byte count and SHA-256. The JSON hashes are of the raw files.
_MANIFEST = Checkpoint(_TBDUB_REPO, "config.json", 1855,
                       "6d4cab684c9173ac024d0e5a26c05d555fc819521ddb43beae83e8c6efdf499e")
_PROMPT = Checkpoint(_TBDUB_REPO, "null_prompt_emb.pt", 4_195_524,
                     "57d6955bbb65afb6f013189edc7db55dd4f55a9964d8d5fc2c77524147386cb1")
_DIT = {
    "teacher": Checkpoint(_TBDUB_REPO, "tbdub_teacher.safetensors", 12_591_523_040,
                          "e73483dfde3b960d3d22f85e356c378067ccd3cff81f3b668d92167b8de605d0"),
    "student": Checkpoint(_TBDUB_REPO, "tbdub_student.safetensors", 12_591_523_048,
                          "4e86900f9744b3650bfe58451ae89b3afba758233a3edf5947516268c1ea11e6"),
}
_SHARED = (
    Checkpoint("KlingTeam/X-Dub", "Wan2.2_VAE.safetensors", 1_409_401_152,
               "0e913a2ca571c75fcb63385a8edadcca73454af5842596cb1ad11e4142590996"),
    Checkpoint(_HUBERT_REPO, "hubert-large-ll60k/config.json", 1600,
               "52e48f7f44bf7f1be327cc3e82368681acf0cc8c5538d757eae9e6685bfe2b16"),
    Checkpoint(_HUBERT_REPO, "hubert-large-ll60k/preprocessor_config.json", 212,
               "a2254a5b58f72cd4de3632f8eee64f3f098b7c1402128d2f419e7d00ae13e335"),
    Checkpoint(_HUBERT_REPO, "hubert-large-ll60k/pytorch_model.bin", 1_261_920_069,
               "45a299050945479a68cffe2ab7a63fd08931718ba18f05a42dbb86a5164178e0"),
)
_FACE = Checkpoint("", "face_landmarker.task", 3_758_596,
                   "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff")


def checkpoint_files(mode: str) -> tuple[Checkpoint, ...]:
    if mode not in _DIT:
        raise ValueError("Неизвестный режим TBDub")
    return (_MANIFEST, _PROMPT, _DIT[mode], *_SHARED)


def _fingerprint(target: Path, checkpoint: Checkpoint) -> Optional[str]:
    try:
        if target.is_file():
            stat = target.stat()
            if stat.st_size == checkpoint.size:
                return f"{checkpoint.sha256} {stat.st_size} {stat.st_mtime_ns}\n"
    except OSError:
        pass
    return None


def missing_checkpoint_gb(mode: str) -> float:
    # The quote uses sizes only. CPU preparation verifies SHA-256 before GPU
    # handoff, since a quote must not read all 15 GB every time it opens.
    missing = sum(c.size for c in (*checkpoint_files(mode), _FACE) if not _fingerprint(CKPT / c.relative, c))
    return missing / 1_000_000_000


def _materialize(checkpoint: Checkpoint, fetch: Callable[[Path], Path]) -> None:
    target = CKPT / checkpoint.relative
    marker = target.with_name(f".{target.name}.verified")
    target.parent.mkdir(parents=True, exist_ok=True)
    # Lock cooperating processes on this host. Unique staging and atomic rename
    # still protect the destination if separate Volume mounts download in parallel.
    lock_key = hashlib.sha256(os.fsencode(target)).hexdigest()
    lock_path = Path(tempfile.gettempdir()) / f"gaziyav-tbdub-{lock_key}.lock"
    with lock_path.open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        current = _fingerprint(target, checkpoint)
        if current:
            try:
                if marker.read_text(encoding="ascii") == current:
                    return
            except (OSError, UnicodeError):
                pass

        with tempfile.TemporaryDirectory(prefix=f".{target.name}-", dir=target.parent) as directory:
            staged = Path(directory)
            if not current or video_digest(str(target)) != checkpoint.sha256 or _fingerprint(target, checkpoint) != current:
                downloaded = fetch(staged / target.name)
                expected = _fingerprint(downloaded, checkpoint)
                if not expected or video_digest(str(downloaded)) != checkpoint.sha256:
                    raise RuntimeError(f"TBDub: размер или SHA-256 не совпадает для {checkpoint.relative}")
                downloaded.replace(target)
                current = expected
            stamped = staged / "verified"
            stamped.write_text(current, encoding="ascii")
            stamped.replace(marker)


def _download(url: str, dest: Path) -> Path:
    import requests

    with requests.get(url, stream=True, timeout=120) as response:
        response.raise_for_status()
        with dest.open("wb") as handle:
            for chunk in response.iter_content(chunk_size=1 << 20):
                if chunk:
                    handle.write(chunk)
    return dest


def _fetch(checkpoint: Checkpoint) -> None:
    def download(staged: Path) -> Path:
        from huggingface_hub import hf_hub_download

        return Path(hf_hub_download(repo_id=checkpoint.repo, filename=staged.name,
                                    revision=_REVISIONS[checkpoint.repo], local_dir=str(staged.parent)))

    _materialize(checkpoint, download)


def _ensure_face_landmarker() -> None:
    _materialize(_FACE, lambda staged: _download(_FACE_URL, staged))


def ensure_preprocess_checkpoints(on_stage=None) -> None:
    """Only the manifest and CPU face detector are needed for preprocessing."""
    if on_stage:
        on_stage("Проверяю TBDub CPU preprocessing")
    _fetch(_MANIFEST)
    _ensure_face_landmarker()


def ensure_checkpoints(on_stage=None, *, include_preprocessor: bool = False, mode: str = "teacher") -> None:
    """Fetch only the selected BF16 DiT and the shared weights."""
    checkpoints = checkpoint_files(mode)
    if on_stage:
        on_stage(f"Проверяю TBDub {mode.title()} BF16 (12.6 ГБ)")
    for checkpoint in checkpoints[:3]:
        _fetch(checkpoint)
    if on_stage:
        on_stage("Проверяю общие VAE и HuBERT")
    for checkpoint in checkpoints[3:]:
        _fetch(checkpoint)
    if include_preprocessor:
        _ensure_face_landmarker()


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
    return [sys.executable, "-m", "studio.tbdub_engine", *_base_command()[2:]] + [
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


def _cache_shape_valid(raw_video, reference_video, bboxes) -> bool:
    return bool(
        reference_video
        and len(raw_video) == len(reference_video) == len(bboxes)
        and all(len(bbox) == 4 for bbox in bboxes)
    )


def _cache_revision():
    # Read the upstream stamp without constructing PyTorch or the pipeline
    # in the CPU supervisor just to check an already validated file.
    try:
        module = ast.parse((REPO / "inference.py").read_text(encoding="utf-8"))
        for stmt in module.body:
            if isinstance(stmt, ast.Assign) and any(
                isinstance(target, ast.Name) and target.id == "PREPROCESS_REVISION" for target in stmt.targets
            ):
                return ast.literal_eval(stmt.value)
    except (OSError, SyntaxError, ValueError):
        pass
    return getattr(_load_official_module(), "PREPROCESS_REVISION", None)


def _cache_marker(cache_path: Path) -> Path:
    return cache_path.with_name(f"{cache_path.name}.verified.json")


def _cache_signature(cache_path: Path, revision) -> dict:
    stat = cache_path.stat()
    return {"revision": revision, "size": stat.st_size, "mtime_ns": stat.st_mtime_ns}


def _mark_cache(cache_path: Path, signature: dict, timings: tuple = ()) -> None:
    marker = _cache_marker(cache_path)
    temporary = marker.with_name(f"{marker.name}.{uuid.uuid4().hex}.part")
    try:
        temporary.write_text(
            json.dumps({"signature": signature, "timings": timings}),
            encoding="utf-8",
        )
        temporary.replace(marker)
    finally:
        temporary.unlink(missing_ok=True)


def _read_cache_marker(cache_path: Path, revision) -> Optional[dict]:
    try:
        if revision is None:
            return None
        marked = json.loads(_cache_marker(cache_path).read_text(encoding="utf-8"))
        return marked if marked.get("signature") == _cache_signature(cache_path, revision) else None
    except (OSError, ValueError, AttributeError):
        return None


def _valid_preprocess_cache(cache_path: Path) -> bool:
    if not cache_path.is_file():
        return False
    try:
        revision = _cache_revision()
        if _read_cache_marker(cache_path, revision) is not None:
            return True
        before = _cache_signature(cache_path, revision)
        with cache_path.open("rb") as handle:
            cached = pickle.load(handle)
        valid = bool(
            isinstance(cached, dict)
            and revision is not None
            and cached.get("preprocess_backend") == "mediapipe"
            and cached.get("preprocess_backend_revision") == revision
            and _cache_shape_valid(cached["raw_video"], cached["reference_video"], cached["bboxes"])
            and _cache_signature(cache_path, revision) == before
        )
        if valid:
            try:
                _mark_cache(cache_path, before)
            except OSError:
                pass
        return valid
    except Exception:  # A partial, old or foreign cache is simply regenerated.
        return False


def _prepare_cache_cli() -> None:
    """Run the exact upstream preprocessing and write the cache without the demo preview."""
    module = _load_official_module()
    args = module.parse_args(sys.argv[1:])
    cache_path = Path(args.preprocess_cache)
    with tempfile.TemporaryDirectory(prefix="tbdub-report-") as directory:
        report = Path(directory) / "report.json"
        args.preprocess_report = str(report)
        sample = module.preprocess_inputs(args.video, args.video, args)
        module.validate_sample(sample)
        if not _cache_shape_valid(sample.raw_video, sample.reference_video, sample.bboxes):
            raise ValueError("TBDub CPU preprocessing создал повреждённый или несовместимый cache")
        timings = []
        if report.is_file():
            try:
                measured = json.loads(report.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                measured = {}
            for field, phase in (
                ("detection_seconds", "cpu_face_detection"),
                ("landmark_seconds", "cpu_face_landmarks"),
                ("worker_wall_seconds", "cpu_face_worker"),
                ("preprocessing_seconds", "cpu_decode_crop"),
            ):
                value = measured.get(field)
                if isinstance(value, (int, float)) and 0 <= value < float("inf"):
                    worker_seconds = measured.get("worker_wall_seconds")
                    if field == "preprocessing_seconds" and isinstance(worker_seconds, (int, float)):
                        # Upstream's total includes the isolated MediaPipe worker.
                        value = max(0.0, value - worker_seconds)
                    timings.append({"phase": phase, "seconds": round(value, 3)})
        started = time.time()
        with cache_path.open("wb") as handle:
            pickle.dump(
                {
                    "preprocess_backend": "mediapipe",
                    "preprocess_backend_revision": module.PREPROCESS_REVISION,
                    "raw_video": sample.raw_video,
                    "reference_video": sample.reference_video,
                    "bboxes": sample.bboxes,
                },
                handle,
                protocol=pickle.HIGHEST_PROTOCOL,
            )
        timings.append(_benchmark(None, "cpu_cache_write", started))
        try:
            _mark_cache(cache_path, _cache_signature(cache_path, module.PREPROCESS_REVISION), tuple(timings))
        except OSError:
            # The CPU supervisor can still verify the compatible pickle.
            pass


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
    temporary = cache_path.with_name(f"{cache_path.name}.{uuid.uuid4().hex}.part")
    command = build_preprocess_command(video=video, output_dir=output_dir, cache_path=temporary)
    if on_stage:
        on_stage("TBDub CPU: поиск лица и выравнивание")
    proc = subprocess.Popen(
        command,
        cwd=str(Path(__file__).resolve().parent.parent),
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
        _cache_marker(temporary).unlink(missing_ok=True)
        raise
    if proc.returncode != 0:
        temporary.unlink(missing_ok=True)
        _cache_marker(temporary).unlink(missing_ok=True)
        raise RuntimeError(f"TBDub preprocessing failed: {(output or '')[-1600:]}")
    if not _valid_preprocess_cache(temporary):
        temporary.unlink(missing_ok=True)
        _cache_marker(temporary).unlink(missing_ok=True)
        raise RuntimeError("TBDub CPU preprocessing создал повреждённый или несовместимый cache")
    marked = _read_cache_marker(temporary, _cache_revision()) or {}
    records = list(marked.get("timings") or [])
    try:
        temporary.replace(cache_path)
        if marked:
            # An optional marker must never prevent publication of a valid cache.
            try:
                _cache_marker(temporary).replace(_cache_marker(cache_path))
            except OSError:
                pass
    finally:
        temporary.unlink(missing_ok=True)
        _cache_marker(temporary).unlink(missing_ok=True)
    if benchmark_hook:
        for record in records:
            try:
                benchmark_hook(record)
            except Exception:  # noqa: BLE001
                pass
    timing = _benchmark(benchmark_hook, "cpu_preprocess", started, cache_hit=False)
    return {"cache_path": str(cache_path), "cache_hit": False, "timings": [*records, timing]}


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
    checkpoint_started = time.time()
    ensure_checkpoints(on_stage, mode=mode)
    _benchmark(benchmark_hook, "gpu_checkpoint_check", checkpoint_started)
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
    read_started = time.time()
    sample = _sample_from_cache(module, cache_path, audio)
    _benchmark(benchmark_hook, "gpu_cache_read", read_started)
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
        # The upstream export and the published result share one output directory.
        target.replace(out_path)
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


if __name__ == "__main__":
    _prepare_cache_cli()
