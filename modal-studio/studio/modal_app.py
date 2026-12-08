"""Modal deployment: API + GPU workers.

Deploy:

    modal secret create studio-secrets STUDIO_KEY=... HF_TOKEN=...
    modal deploy app.py

The public URL serves the node canvas and the API. GPU containers scale to zero
when idle; weights live on the ``studio-data`` volume.
"""

from __future__ import annotations

import math
import os
import shutil
import time
import threading
import traceback
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import modal

from . import config, downloads, registry, workflows
from .comfy import ComfyError, ComfyServer
from .lipsync_engine import run as latentsync_run
from .store import SILENCE_DB, DictStore, asset_descriptor, audio_peak_db, probe_file, resolve_rel
from .tts_engine import synthesize as tts_synthesize
from .chatterbox_engine import synthesize as chatterbox_synthesize
from .tbdub_engine import ensure_checkpoints as tbdub_prepare_weights, run as tbdub_run, preprocess as tbdub_preprocess, video_digest as tbdub_video_digest, missing_checkpoint_gb as tbdub_missing_gb
from . import video_extend, voice_presets
from .audio_utils import fit_audio_to_video
from .job_limits import JobCanceled, JobCostLimit, JobTimeout, SpawnRejected, check_job_limits, check_job_state, tbdub_cpu_accounting
from .result_retention import write_marker

APP_NAME = config.APP_NAME
RELEASE_VERSION = os.environ.get("STUDIO_VERSION", "1.0.105")
IDLE_SECONDS = max(2, int(os.environ.get("STUDIO_IDLE_SECONDS", "2")))
JOB_TIMEOUT = config.MAX_JOB_SECONDS
MAX_CONCURRENT = int(os.environ.get("STUDIO_MAX_CONCURRENCY", "1"))
WEB_MAX_INPUTS = 16

app = modal.App(APP_NAME)
data_vol = modal.Volume.from_name(config.VOLUME_NAME, create_if_missing=True)
SECRET_NAME = os.environ.get("STUDIO_SECRET_NAME", "studio-secrets")
secret = modal.Secret.from_name(SECRET_NAME)

_BASE_ENV = {
    "STUDIO_DATA_DIR": "/data",
    "STUDIO_SECRET_NAME": SECRET_NAME,
    "STUDIO_WEB_DIR": "/root/web",
    "HF_HOME": "/data/hf",
    "HF_HUB_ENABLE_HF_TRANSFER": "1",
    "PYTHONUNBUFFERED": "1",
    "TOKENIZERS_PARALLELISM": "false",
    "PYTHONPATH": "/root",
    "STUDIO_BUILD": f"2026-12-08-{RELEASE_VERSION}-backend",
    "STUDIO_VERSION": RELEASE_VERSION,
    "STUDIO_DAILY_CAP_USD": os.environ.get("STUDIO_DAILY_CAP_USD", "0.8"),
    # Overridable at deploy time; the app's deploy passes none of these, so the
    # defaults stay exactly the shipped money limits.
    "STUDIO_MAX_JOB_COST_USD": os.environ.get("STUDIO_MAX_JOB_COST_USD", "0.8"),
    "STUDIO_MAX_JOB_SECONDS": os.environ.get("STUDIO_MAX_JOB_SECONDS", "1800"),
    "STUDIO_MAX_UPLOAD_MB": os.environ.get("STUDIO_MAX_UPLOAD_MB", "256"),
}

WEB_IMAGE = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg")
    .pip_install(
        "fastapi==0.115.5",
        "uvicorn[standard]==0.32.1",
        "python-multipart==0.0.20",
        "httpx==0.28.1",
        "pillow==11.0.0",
        "huggingface_hub[hf_transfer]==0.27.1",
        "hf_transfer==0.1.9",
        "requests==2.32.3",
    )
    .env(_BASE_ENV)
    .add_local_python_source("studio")
    .add_local_file(str(config.PACKAGE_DIR / "models.json"), "/root/studio/models.json")
    .add_local_file(str(config.WEB_DIR / "index.html"), "/root/web/index.html")
    .add_local_file(str(config.WEB_DIR / "styles.css"), "/root/web/styles.css")
    .add_local_file(str(config.WEB_DIR / "app.js"), "/root/web/app.js")
)

COMFY_IMAGE = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git", "libsndfile1", "ffmpeg", "ca-certificates")
    .pip_install("torch", "torchvision", "torchaudio", index_url="https://download.pytorch.org/whl/cu130")
    .run_commands("git clone --depth 1 https://github.com/comfyanonymous/ComfyUI /opt/ComfyUI")
    .run_commands("cd /opt/ComfyUI && pip install --no-cache-dir -r requirements.txt")
    .pip_install(
        "hf_transfer==0.1.9",
        "websocket-client==1.8.0",
        "soundfile==0.12.1",
        "requests==2.32.3",
        "pillow==11.0.0",
    )
    .env({**_BASE_ENV, "STUDIO_COMFY_SRC": "/opt/ComfyUI"})
    .add_local_python_source("studio")
    .add_local_file(str(config.PACKAGE_DIR / "models.json"), "/root/studio/models.json")
)

TTS_IMAGE = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git", "libsndfile1", "ffmpeg", "sox")
    .pip_install("torch", "torchvision", "torchaudio", index_url="https://download.pytorch.org/whl/cu130")
    .pip_install(
        "numpy==2.2.6",
        "transformers==4.57.3",
        "accelerate==1.12.0",
        "librosa==0.11.0",
        "soundfile==0.12.1",
        "sox==1.5.0",
        "onnxruntime==1.22.0",
        "einops==0.8.1",
        "huggingface_hub[hf_transfer]>=0.34,<1.0",
        "hf_transfer==0.1.9",
    )
    .run_commands("pip install --no-deps qwen-tts==0.1.1")
    .env(_BASE_ENV)
    .add_local_python_source("studio")
    .add_local_file(str(config.PACKAGE_DIR / "models.json"), "/root/studio/models.json")
)

VOICE_SAMPLES_DIR = config.PACKAGE_DIR / "voice_samples"
if VOICE_SAMPLES_DIR.is_dir() and any(
    path.is_file() and path.suffix.lower() in voice_presets.SAMPLE_SUFFIXES
    for path in VOICE_SAMPLES_DIR.glob("*/sample.*")
):
    WEB_IMAGE = WEB_IMAGE.add_local_dir(str(VOICE_SAMPLES_DIR), "/root/studio/voice_samples")
    TTS_IMAGE = TTS_IMAGE.add_local_dir(str(VOICE_SAMPLES_DIR), "/root/studio/voice_samples")

LIPSYNC_IMAGE = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git", "ffmpeg", "libgl1", "libglib2.0-0", "libsndfile1", "build-essential")
    .run_commands("git clone --depth 1 https://github.com/bytedance/LatentSync /opt/LatentSync")
    .run_commands("cd /opt/LatentSync && pip install --no-cache-dir -r requirements.txt")
    .pip_install("huggingface_hub[hf_transfer]==0.30.2", "hf_transfer==0.1.9")
    .env(_BASE_ENV)
    .add_local_python_source("studio")
    .add_local_file(str(config.PACKAGE_DIR / "models.json"), "/root/studio/models.json")
)

CHATTERBOX_IMAGE = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git", "libsndfile1", "ffmpeg")
    .pip_install("torch==2.6.0", "torchaudio==2.6.0", index_url="https://download.pytorch.org/whl/cu124")
    .pip_install("chatterbox-tts @ git+https://github.com/resemble-ai/chatterbox.git", "soundfile==0.12.1")
    .env(_BASE_ENV)
    .add_local_python_source("studio")
    .add_local_file(str(config.PACKAGE_DIR / "models.json"), "/root/studio/models.json")
)

TBDUB_IMAGE = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git", "ffmpeg", "libgl1", "libglib2.0-0", "libsndfile1", "sox")
    .run_commands("git clone --depth 1 https://github.com/TaoLiveAIGC/TBDub.git /opt/TBDub")
    .pip_install("torch==2.9.0", "torchvision==0.24.0", index_url="https://download.pytorch.org/whl/cu128")
    .run_commands("python -m pip install -r /opt/TBDub/requirements.txt")
    .env(_BASE_ENV)
    .add_local_python_source("studio")
    .add_local_file(str(config.PACKAGE_DIR / "models.json"), "/root/studio/models.json")
)

DOWNLOAD_IMAGE = WEB_IMAGE


def _store() -> DictStore:
    return DictStore(config.JOBS_DICT_NAME)


def _rate(gpu: str) -> float:
    return float(registry.gpus().get(gpu, {}).get("usd_per_sec", 0.0))


def _update(store: Any, job_id: str, **fields: Any) -> None:
    try:
        store.update(job_id, return_job=False, **fields)
    except Exception:  # noqa: BLE001
        pass


def _register_current_call(store: Any, job_id: str, *, tbdub_gpu: bool = False) -> None:
    # The remote worker knows its own id, even if the POST or the CPU handoff
    # lost the acknowledgement from spawn().
    call_id = modal.current_function_call_id()
    if call_id:
        field = "tbdub_gpu_call_id" if tbdub_gpu else "modal_function_call_id"
        store.update(job_id, return_job=False, **{field: call_id})


def _tbdub_cpu_budget(job: Dict[str, Any]) -> int:
    if job.get("tbdub_cpu_budget_seconds"):
        return int(job["tbdub_cpu_budget_seconds"])
    timeout = int(job.get("timeout_seconds") or JOB_TIMEOUT)
    if not job.get("cost_limit_usd"):
        return timeout
    # Older queued jobs reserved GPU money only. Carve the CPU stage out of that same reserve.
    clips = (job.get("inputs") or {}).get("video") or [{}]
    estimate = registry.tbdub_preprocessing_seconds(float(clips[0].get("duration") or 0))
    return min(timeout, math.ceil(estimate * config.JOB_COST_SAFETY_FACTOR))


def _finish(
    store: Any,
    job_id: str,
    started: float,
    gpu: str,
    *,
    container_started_at: Optional[float] = None,
    ok: bool = True,
    **fields: Any,
) -> None:
    # Billing starts when the GPU container starts, before the function body; the
    # worker records that moment to estimate compute; the workspace invoice is authoritative.
    billed_from = container_started_at if container_started_at is not None else started
    elapsed = max(0.0, time.time() - billed_from)
    job = store.get(job_id) or {}
    prep_seconds = float(job.get("weight_prep_seconds") or 0)
    _, cpu_cost = tbdub_cpu_accounting(job, time.time())
    if job.get("task") == "tbdub":
        fields["tbdub_cpu_cost_usd"] = round(cpu_cost, 6)
    cost = round(elapsed * _rate(gpu) + prep_seconds * config.WEIGHT_PREP_USD_PER_SECOND + cpu_cost, 4)
    final = store.update(job_id, gpu_seconds=round(elapsed, 1), cost_usd=cost, finished_at=time.time(), **fields)
    if final and final.get("status") in ("done", "error", "canceled"):
        elapsed = float(final.get("gpu_seconds") or 0)
        cost = float(final.get("cost_usd") or 0)
        ok = final["status"] == "done"
    recorder = getattr(store, "record_cost", None)
    if recorder:
        try:
            # The ledger key is the job id: a job is billed exactly once, even
            # when the worker and the sweeper both close it.
            recorder(job_id, elapsed, cost, ok=ok)
        except Exception:  # noqa: BLE001
            pass


def _cpu_stage_heartbeat(
    store: Any,
    job_id: str,
    started: float,
    stop: threading.Event,
    label,
    interval: float = 4.0,
) -> None:
    """Keep reporting elapsed time during face preprocessing and checkpoint downloads."""
    while not stop.wait(interval):
        elapsed = int(time.time() - started)
        current = store.get(job_id) or {}
        if stop.is_set() or current.get("status") not in ("queued", "running"):
            return
        _update(
            store,
            job_id,
            stage=f"{label()} · {elapsed} с",
            progress=max(float(current.get("progress") or 0), round(0.02 + min(0.08, elapsed / 2250.0), 3)),
        )


def _check_limits(store: Any, job_id: str, started: float, gpu: str) -> bool:
    job = store.get(job_id, worker_limits=True) or {}
    return check_job_limits(job, started=started, gpu_rate=_rate(gpu))


def _stage(store: Any, job_id: str, started: float, gpu: str, stage: str, progress: float) -> None:
    _check_limits(store, job_id, started, gpu)
    _update(store, job_id, stage=stage, progress=progress)


def _succeed(
    store: Any,
    job_id: str,
    started: float,
    gpu: str,
    outputs: List[Dict[str, Any]],
    container_started_at: Optional[float] = None,
    *,
    inference_finished: bool = False,
    result_metadata: Optional[Dict[str, Any]] = None,
    after_commit: Optional[Callable[[float], None]] = None,
) -> None:
    publish_started = time.perf_counter()
    if outputs:
        write_marker(store.get(job_id) or {}, time.time())
    data_vol.commit()
    if after_commit is not None:
        after_commit(time.perf_counter() - publish_started)
    if inference_finished:
        # Modal still enforces the hard execution timeout. A completed WAV
        # should be returned even if staging it used the last of the soft budget.
        check_job_state(store.get(job_id, worker_limits=True) or {})
    else:
        _check_limits(store, job_id, started, gpu)
    _finish(
        store, job_id, started, gpu, container_started_at=container_started_at,
        status="done", stage="Готово", progress=1.0, outputs=outputs, error=None,
        **({"meta": result_metadata} if result_metadata is not None else {}),
    )


def _fail(
    store: Any,
    job_id: str,
    started: float,
    gpu: str,
    exc: Exception,
    container_started_at: Optional[float] = None,
) -> None:
    traceback.print_exc()
    message = str(exc)[:2000] or exc.__class__.__name__
    current = store.get(job_id) or {}
    if isinstance(exc, JobCanceled) or current.get("cancel_requested") or current.get("status") == "canceled":
        fields = {"status": "canceled", "stage": "Отменено", "progress": 0, "error": None}
    elif isinstance(exc, (JobTimeout, JobCostLimit)):
        fields = {"status": "error", "stage": "Жёсткий лимит", "progress": 0, "error": message}
    else:
        fields = {"status": "error", "stage": "Ошибка", "progress": 0, "error": message}
    try:
        data_vol.commit()
    except Exception:  # noqa: BLE001
        pass
    _finish(store, job_id, started, gpu, container_started_at=container_started_at, ok=False, **fields)


def _cancel_function_call(function_call_id: str) -> None:
    modal.FunctionCall.from_id(function_call_id).cancel(terminate_containers=True)


def _spawn_worker(worker: Any, job_id: str, timeout_seconds: int) -> str:
    # The per-model deadline is enforced by Modal even while a synchronous TTS
    # or lipsync call cannot run its cooperative limit checks.
    configured = worker.with_options(timeout=max(1, int(timeout_seconds)))
    call = configured().run.spawn(job_id)
    function_call_id = getattr(call, "object_id", None)
    if not function_call_id:
        raise RuntimeError("Modal spawn не вернул Function Call ID")
    return str(function_call_id)


def _worker_timeout_seconds(job: Dict[str, Any], gpu: str) -> int:
    timeout_seconds = int(job.get("timeout_seconds") or JOB_TIMEOUT)
    rate = _rate(gpu)
    if not math.isfinite(rate) or rate <= 0:
        raise ValueError(f"Для GPU {gpu} нет действующего тарифа")
    cost_limit = job.get("gpu_cost_limit_usd") or job.get("cost_limit_usd")
    if cost_limit:
        timeout_seconds = min(timeout_seconds, int(float(cost_limit) / rate))
    if timeout_seconds < 1:
        raise ValueError("Лимита стоимости не хватает на минимальное время запуска GPU")
    return timeout_seconds


def _remaining_gpu_seconds(job: Dict[str, Any], started: float, finished: float) -> int:
    remaining = math.floor(float(job.get("timeout_seconds") or JOB_TIMEOUT) - max(0.0, finished - started))
    if remaining < 1:
        raise JobTimeout("После подготовки не осталось времени для запуска GPU")
    return remaining


def _record_cpu_stage(store: Any, job_id: str, **fields: Any) -> None:
    current = store.update(job_id, **fields)
    if current is None:
        raise RuntimeError("Не удалось сохранить лимит GPU перед запуском")
    check_job_state(current)
    if any(current.get(key) != value for key, value in fields.items()):
        raise RuntimeError("Не удалось сохранить лимит GPU перед запуском")


def _prepare_images(job: Dict[str, Any], job_id: str) -> Dict[str, List[str]]:
    """Copy uploaded images into ComfyUI's input dir, keeping slot order."""
    config.COMFY_INPUT.mkdir(parents=True, exist_ok=True)
    out: Dict[str, List[str]] = {}
    for slot in ("images", "first_frame", "last_frame", "ref_images", "ref_videos", "ref_audios"):
        names: List[str] = []
        for index, item in enumerate(job["inputs"].get(slot) or []):
            source = resolve_rel(str(item["rel"]))
            suffix = source.suffix.lower()
            name = f"job_{job_id}_{slot}_{index}{suffix}"
            target = config.COMFY_INPUT / name
            if source.resolve() != target.resolve():
                shutil.copyfile(source, target)
            names.append(name)
        out[slot] = names
    return out


@app.function(image=WEB_IMAGE, secrets=[secret], cpu=0.125, memory=128, timeout=30, scaledown_window=2)
def pair_editor():
    """Issue an editor credential to an authenticated workspace member. No public web route."""
    from .editor_access import issue_editor_key

    return {"studioKey": issue_editor_key(os.environ.get("STUDIO_KEY", "")), "secretName": SECRET_NAME}


@app.function(
    image=WEB_IMAGE,
    volumes={"/data": data_vol},
    secrets=[secret],
    timeout=300,
    scaledown_window=60,
    min_containers=0,
    buffer_containers=0,
    max_containers=1,
)
@modal.concurrent(max_inputs=WEB_MAX_INPUTS)
@modal.asgi_app()
def web():
    from .api import Runtime, create_app

    config.ensure_dirs()
    store = _store()
    runtime = Runtime(
        store=store,
        spawn=spawn_job,
        auth_key=os.environ.get("STUDIO_KEY", ""),
        mode="modal",
        version=RELEASE_VERSION,
        on_file_missing=lambda: data_vol.reload(),
        commit=lambda: data_vol.commit(),
        cancel=_cancel_function_call,
        missing_weights_gb=_missing_weights_for_workflow,
    )
    return create_app(runtime, controller_inputs=WEB_MAX_INPUTS)


COMFY_TASKS = {"h3_image", "h3_video", "h3_extend", "h3_reference", "qwen_image", "wan22"}
WEIGHT_PREP_TASKS = COMFY_TASKS | {"tts", "chatterbox", "lipsync"}


def _missing_weights_for_workflow(model: Dict[str, Any], params: Dict[str, Any]) -> Optional[float]:
    if model.get("task") == "tbdub":
        mode = "student" if model["id"] == "tbdub-student" else "teacher"
        # A ready mount is sufficient for a quote. Refresh an incomplete view before adding download costs.
        if not tbdub_missing_gb(mode):
            return 0.0
        try:
            data_vol.reload()
        except Exception:  # A busy/unavailable mount cannot establish a cache hit.
            return None
        return tbdub_missing_gb(mode)
    if model.get("task") not in WEIGHT_PREP_TASKS:
        return None
    missing = downloads.missing_weights_gb(model, params)
    if missing:
        data_vol.reload()
        missing = downloads.missing_weights_gb(model, params)
    return missing


def _weights_required(model: Dict[str, Any], params: Dict[str, Any], job: Dict[str, Any]) -> None:
    # Older accepted jobs were budgeted for GPU downloads. New jobs fetch on
    # CPU first; a missing mount or file should stop before paying for a pull.
    if "prepare_weights" in job and downloads.missing_weights_gb(model, params):
        raise RuntimeError("Model weights are not ready; retry to prepare them before GPU rental.")



def _catalog_gpus(tasks: set[str]) -> List[str]:
    """One Modal worker configuration derived from enabled catalog entries."""
    candidates = {
        gpu
        for model in registry.models()
        if registry.model_available(model) and model.get("task") in tasks
        for gpu in registry.gpu_options(model)
    }
    return [gpu for gpu in registry.gpus() if gpu in candidates]


COMFY_GPUS = _catalog_gpus(COMFY_TASKS)
TTS_GPUS = _catalog_gpus({"tts"})
CHATTERBOX_GPUS = _catalog_gpus({"chatterbox"})
TBDUB_GPUS = _catalog_gpus({"tbdub"})
LIPSYNC_GPUS = _catalog_gpus({"lipsync"})


def _job_gpu(store: Any, job_id: str, model: Dict[str, Any]) -> str:
    job = store.get(job_id) or {}
    return str(job.get("gpu") or registry.resolve_gpu(model))


def _run_comfy(job_id: str, server: ComfyServer, started_at: Optional[float] = None) -> None:
    store = _store()
    job = store.get(job_id)
    if not job:
        return
    model = registry.get_model(job["model_id"]) or {}
    started = started_at if started_at is not None else time.time()
    gpu = str(job.get("gpu") or registry.resolve_gpu(model))
    _register_current_call(store, job_id, tbdub_gpu=bool(job.get("task") == "tbdub" or job.get("prepare_weights")))
    _update(store, job_id, status="running", started_at=started, gpu_started_at=started_at if started_at is not None else started, stage="Проверяю веса", progress=0.01)
    try:
        _check_limits(store, job_id, started, gpu)
        try:
            data_vol.reload()
        except Exception:  # noqa: BLE001
            pass
        params = job["params"]
        files = downloads.materialize(
            model,
            lambda stage, fraction: _stage(
                store, job_id, started, gpu, stage, round(0.02 + fraction * 0.06, 3)
            ),
            params=params,
            local_only="prepare_weights" in job,
        )
        _check_limits(store, job_id, started, gpu)
        references = [resolve_rel(item["rel"]) for items in job.get("inputs", {}).values() for item in (items or [])]
        for attempt in range(17):
            if all(ref.exists() for ref in references):
                break
            if attempt == 16:
                raise ComfyError("The uploaded reference is unavailable on the worker.")
            _check_limits(store, job_id, started, gpu)
            try:
                data_vol.reload()
            except Exception:  # noqa: BLE001
                # A reused process can still have a model mapped on the volume.
                if attempt == 0:
                    server.stop()
            time.sleep(0.75)
        server.start(should_stop=lambda: _check_limits(store, job_id, started, gpu))
        prepared = _prepare_images(job, job_id)
        prefix = f"studio_{job_id}"
        if model["task"] == "h3_extend":
            source_items = job.get("inputs", {}).get("video") or []
            if not source_items:
                raise ValueError("Extend требует исходное видео")
            extend_info = video_extend.prepare_h3_input(
                video=resolve_rel(source_items[0]["rel"]),
                comfy_input=config.COMFY_INPUT,
                job_id=job_id,
                resolution=str(params.get("resolution") or "480p"),
                should_stop=lambda: _check_limits(store, job_id, started, gpu),
            )
            prepared["first_frame"] = [extend_info["first_frame"]]
            prepared["last_frame"] = []
            params["aspect"] = extend_info["aspect"]

        if model["task"] == "wan22":
            import shutil as _shutil
            layout = {"high": "diffusion_models", "low": "diffusion_models", "te": "text_encoders", "vae": "vae",
                      "t2v-high": "diffusion_models", "t2v-low": "diffusion_models",
                      "i2v-high": "diffusion_models", "i2v-low": "diffusion_models"}
            for key, subdir in layout.items():
                if key not in files:
                    continue
                source = Path(files[key])
                target = config.COMFY_MODELS / subdir / source.name
                target.parent.mkdir(parents=True, exist_ok=True)
                if source.resolve() != target.resolve() and source.exists():
                    if target.exists():
                        target.unlink()
                    _shutil.move(str(source), str(target))
                files[key] = str(target)
            width, height = registry.size_for_model(model, params)
            first_image = prepared["first_frame"][0] if prepared.get("first_frame") else None
            files["high"] = files.get("t2v-high") if not first_image else files.get("i2v-high")
            files["low"] = files.get("t2v-low") if not first_image else files.get("i2v-low")
            prompt = workflows.build_wan22(
                files=files,
                prompt=str(params.get("prompt") or ""),
                negative=str(params.get("negative") or ""),
                width=width,
                height=height,
                length=81,
                steps=int(params.get("steps") or 20),
                seed=int(params.get("seed") or 0),
                prefix=prefix,
                first_image=first_image,
            )
        elif model["task"] == "qwen_image":
            width, height = registry.size_for_model(model, params)
            prompt = workflows.build_qwen_image(
                files=files,
                prompt=str(params.get("prompt") or ""),
                negative=str(params.get("negative") or ""),
                width=width,
                height=height,
                steps=int(params.get("steps") or 25),
                seed=int(params.get("seed") or 0),
                prefix=prefix,
            )
        elif model["task"] == "h3_reference":
            width, height = registry.size_for_model(model, params)
            duration = params.get("duration") or params.get("duration_max") or 5
            frames = registry.video_frames(registry.parse_duration(duration), registry.video_fps())
            prompt = workflows.build_h3_reference(
                files=files,
                prompt=str(params.get("prompt") or ""),
                width=width,
                height=height,
                frames=frames,
                fps=registry.video_fps(),
                steps=int(params.get("steps") or 20),
                seed=int(params.get("seed") or 0),
                prefix=prefix,
                ref_images=prepared["ref_images"],
                ref_videos=prepared["ref_videos"],
                ref_audios=prepared["ref_audios"],
                audio=bool(params.get("audio", True)),
            )
        elif model["task"] == "h3_image":
            first_size = None
            if prepared["images"]:
                try:
                    from PIL import Image

                    with Image.open(config.COMFY_INPUT / prepared["images"][0]) as image:
                        first_size = image.size
                except Exception:  # noqa: BLE001
                    first_size = None
            width, height = registry.size_for_model(model, params, first_size)
            prompt = workflows.build_h3_image(
                files=files,
                prompt=str(params.get("prompt") or ""),
                width=width,
                height=height,
                steps=int(params.get("steps") or 6),
                seed=int(params.get("seed") or 0),
                prefix=prefix,
                images=prepared["images"],
            )
        else:
            width, height = registry.size_for_model(model, params)
            duration = params.get("duration") or params.get("duration_max") or 5
            frames = registry.video_frames(registry.parse_duration(duration), registry.video_fps())
            prompt = workflows.build_h3_video(
                files=files,
                prompt=str(params.get("prompt") or ""),
                width=width,
                height=height,
                frames=frames,
                fps=registry.video_fps(),
                steps=int(params.get("steps") or 8),
                seed=int(params.get("seed") or 0),
                prefix=prefix,
                first_frame=(prepared["first_frame"] or [None])[0],
                last_frame=(prepared["last_frame"] or [None])[0],
                audio=bool(params.get("audio", True)),
            )

        _stage(store, job_id, started, gpu, "Запускаю генерацию", 0.1)
        prompt_id = server.queue(prompt)
        remaining = max(1.0, float(job.get("timeout_seconds") or JOB_TIMEOUT) - (time.time() - started))
        outputs = server.wait(
            prompt_id,
            timeout=remaining,
            on_progress=lambda fraction, _node: _update(
                store, job_id, progress=round(0.1 + max(0.0, min(1.0, fraction)) * 0.86, 3)
            ),
            should_stop=lambda: _check_limits(store, job_id, started, gpu),
        )
        if not outputs:
            raise ComfyError("ComfyUI не вернул файлов")

        collected = []
        folder = config.OUT_DIR / job_id
        folder.mkdir(parents=True, exist_ok=True)
        for index, item in enumerate(outputs):
            source = config.COMFY_OUTPUT / item.get("subfolder", "") / item["filename"]
            if not source.exists():
                continue
            kind = "image"
            suffix = source.suffix.lower()
            if suffix in (".mp4", ".mov", ".webm", ".mkv"):
                kind = "video"
            elif suffix in (".wav", ".mp3", ".m4a", ".flac", ".ogg"):
                kind = "audio"
            name = f"{kind}_{index + 1:02d}{suffix}"
            target = folder / name
            shutil.move(str(source), str(target))
            descriptor = asset_descriptor(f"out/{job_id}/{name}", target)
            collected.append(descriptor)

        if not collected:
            raise ComfyError("Файлы не найдены в output ComfyUI")
        if model["task"] == "h3_extend":
            generated_item = next((item for item in collected if item.get("kind") == "video"), None)
            if not generated_item:
                raise ComfyError("H3 Extend не вернул видеофрагмент")
            final_path = folder / "extended.mp4"
            video_extend.stitch(
                source=resolve_rel(job["inputs"]["video"][0]["rel"]),
                generated=folder / generated_item["name"],
                out_path=final_path,
                should_stop=lambda: _check_limits(store, job_id, started, gpu),
            )
            (folder / generated_item["name"]).unlink(missing_ok=True)
            collected = [asset_descriptor(f"out/{job_id}/extended.mp4", final_path)]
        _check_limits(store, job_id, started, gpu)
        _clean_comfy_inputs(job_id)
        _succeed(store, job_id, started, gpu, collected)
    except Exception as exc:  # noqa: BLE001
        _clean_comfy_inputs(job_id)
        _fail(store, job_id, started, gpu, exc)


def _clean_comfy_inputs(job_id: str) -> None:
    # Comfy's input folder is shared; remove only files copied for this job.
    if not job_id.isalnum():
        return
    for path in config.COMFY_INPUT.glob(f"job_{job_id}_*"):
        if path.is_file():
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass


class _ComfyBase:
    @modal.enter()
    def start(self) -> None:
        self.container_started_at = time.time()
        config.ensure_dirs()
        self.server = ComfyServer()

    @modal.method()
    def run(self, job_id: str) -> None:
        started_at = getattr(self, "container_started_at", None)
        self.container_started_at = None
        _run_comfy(job_id, self.server, started_at=started_at)


def _run_tts(job_id: str, started_at: Optional[float] = None) -> None:
    store = _store()
    job = store.get(job_id)
    if not job:
        return
    model = registry.get_model(job["model_id"]) or {}
    started = time.time()
    container_started_at = started_at
    gpu = str(job.get("gpu") or registry.resolve_gpu(model))
    _register_current_call(store, job_id, tbdub_gpu=bool(job.get("task") == "tbdub" or job.get("prepare_weights")))
    _update(store, job_id, status="running", started_at=started, gpu_started_at=started_at if started_at is not None else started, stage="Загружаю модель", progress=0.05)
    try:
        _check_limits(store, job_id, started, gpu)
        params = job["params"]
        ref = (job["inputs"].get("audio") or [None])[0]
        modern = "prepare_weights" in job
        if not modern or ref or downloads.missing_weights_gb(model, params):
            try:
                data_vol.reload()
            except Exception:  # noqa: BLE001
                pass
            _weights_required(model, params, job)
        if not modern:
            downloads.materialize(
                model,
                lambda stage, fraction: _stage(
                    store, job_id, started, gpu, stage, round(0.05 + fraction * 0.2, 3)
                ),
                params=params,
            )
        ref_path = str(resolve_rel(ref["rel"])) if ref else None
        out_path = config.OUT_DIR / job_id / "speech.wav"
        tts_result = tts_synthesize(
            text=str(params.get("tts_text") or ""),
            language=str(params.get("tts_language") or "Auto"),
            mode=str(params.get("tts_mode") or "preset"),
            speaker=str(params.get("tts_speaker") or "Ryan"),
            instruct=str(params.get("tts_instruct") or ""),
            ref_audio=ref_path,
            ref_text=str(params.get("tts_ref_text") or ""),
            out_path=out_path,
            on_stage=lambda stage: _stage(store, job_id, started, gpu, stage, 0.35),
        )
        check_job_state(store.get(job_id, worker_limits=True) or {})
        meta = {**(job.get("meta") or {}), "tts": tts_result}
        if meta.get("voice_preset_sample"):
            voice_presets.cache_sample(str(meta.get("voice_preset_id") or ""), out_path)
        descriptor = asset_descriptor(f"out/{job_id}/speech.wav", out_path)
        _succeed(
            store, job_id, started, gpu, [descriptor], container_started_at=container_started_at, inference_finished=True,
            result_metadata=meta,
        )
    except Exception as exc:  # noqa: BLE001
        _fail(store, job_id, started, gpu, exc, container_started_at=container_started_at)


class _TTSBase:
    @modal.enter()
    def start(self) -> None:
        self.container_started_at = time.time()

    @modal.method()
    def run(self, job_id: str) -> None:
        started_at = getattr(self, "container_started_at", None)
        self.container_started_at = None
        _run_tts(job_id, started_at=started_at)


def _run_chatterbox(job_id: str, started_at: Optional[float] = None) -> None:
    store = _store()
    job = store.get(job_id)
    if not job:
        return
    model = registry.get_model(job["model_id"]) or {}
    started = time.time()
    container_started_at = started_at
    gpu = _job_gpu(store, job_id, model)
    _register_current_call(store, job_id, tbdub_gpu=bool(job.get("task") == "tbdub" or job.get("prepare_weights")))
    _update(store, job_id, status="running", started_at=started, gpu_started_at=started_at if started_at is not None else started, stage="Загружаю Chatterbox", progress=0.05)
    try:
        _check_limits(store, job_id, started, gpu)
        try:
            data_vol.reload()
        except Exception:  # noqa: BLE001
            pass
        params = job["params"]
        _weights_required(model, params, job)
        ref = (job["inputs"].get("audio") or [None])[0]
        ref_path = str(resolve_rel(ref["rel"])) if ref else None
        out_path = config.OUT_DIR / job_id / "speech.wav"
        chatterbox_synthesize(
            text=str(params.get("tts_text") or ""),
            language=str(params.get("tts_language") or "Russian"),
            ref_audio=ref_path,
            exaggeration=float(params.get("cb_exaggeration") or 0.5),
            cfg_weight=float(params.get("cb_cfg_weight") or 0.5),
            out_path=out_path,
            on_stage=lambda stage: _stage(store, job_id, started, gpu, stage, 0.4),
        )
        _check_limits(store, job_id, started, gpu)
        descriptor = asset_descriptor(f"out/{job_id}/speech.wav", out_path)
        _succeed(store, job_id, started, gpu, [descriptor], container_started_at=container_started_at)
    except Exception as exc:  # noqa: BLE001
        _fail(store, job_id, started, gpu, exc, container_started_at=container_started_at)


class _ChatterboxBase:
    @modal.enter()
    def start(self) -> None:
        self.container_started_at = time.time()

    @modal.method()
    def run(self, job_id: str) -> None:
        started_at = getattr(self, "container_started_at", None)
        self.container_started_at = None
        _run_chatterbox(job_id, started_at=started_at)


def _worker_class(gpu: str, base: Any, image: Any, timeout: int, prefix: str) -> Any:
    name = prefix + gpu.replace("-", "").replace(" ", "")
    cls = type(name, (base,), {"__module__": __name__})
    cls = modal.concurrent(max_inputs=1)(cls)
    decorated = app.cls(
        image=image,
        gpu=gpu,
        volumes={"/data": data_vol},
        secrets=[secret],
        timeout=timeout,
        scaledown_window=IDLE_SECONDS,
        min_containers=0,
        buffer_containers=0,
        max_containers=MAX_CONCURRENT,
    )(cls)
    # Modal resolves a function by module + class name at runtime; dynamic
    # classes must be registered in module globals or workers fail to import.
    globals()[name] = decorated
    return decorated




def _tbdub_timing(records: list, phase: str, started: float) -> None:
    records.append({"phase": phase, "seconds": round(max(0.0, time.perf_counter() - started), 3)})


def _flush_tbdub_timings(store: Any, job_id: str, records: list, **metadata: Any) -> None:
    if not records and not metadata:
        return
    try:
        current = store.get(job_id) or {}
        meta = dict(current.get("meta") or {})
        meta.update(metadata)
        meta["tbdub_benchmarks"] = [*(meta.get("tbdub_benchmarks") or []), *records][-24:]
        _update(store, job_id, meta=meta)
    except Exception:  # Timing diagnostics cannot fail a run or its receipt.
        pass
    finally:
        records.clear()


def _run_tbdub(job_id: str, started_at: Optional[float] = None) -> None:
    store = _store()
    job = store.get(job_id)
    if not job:
        return
    model = registry.get_model(job["model_id"]) or {}
    started = time.time()
    container_started_at = started_at
    gpu = _job_gpu(store, job_id, model)
    timings: list = []
    _register_current_call(store, job_id, tbdub_gpu=bool(job.get("task") == "tbdub" or job.get("prepare_weights")))
    _update(store, job_id, status="running", started_at=started, gpu_started_at=started_at if started_at is not None else started, stage="Загружаю TBDub", progress=0.03)
    try:
        _check_limits(store, job_id, started, gpu)
        mount_started = time.perf_counter()
        try:
            data_vol.reload()
        except Exception:  # noqa: BLE001
            pass
        params = job["params"]
        inputs = job["inputs"]
        for _attempt in range(16):
            missing = [item["rel"] for items in inputs.values() for item in (items or []) if not resolve_rel(item["rel"]).exists()]
            if not missing:
                break
            try:
                data_vol.reload()
            except Exception:  # noqa: BLE001
                pass
            time.sleep(0.75)
        video = (inputs.get("video") or [None])[0]
        audio = (inputs.get("audio") or [None])[0]
        if not video or not audio:
            raise RuntimeError("Нужны видео и аудио")
        out_path = config.OUT_DIR / job_id / "lipsync.mp4"
        driving_audio = str(job.get("tbdub_driving_audio") or "")
        preprocess_cache = str(job.get("tbdub_preprocess_cache") or "")
        if not driving_audio or not preprocess_cache:
            raise RuntimeError("TBDub CPU preprocessing не завершён")
        _tbdub_timing(timings, "gpu_input_mount", mount_started)
        last_progress = [-1.0]
        post_stop = threading.Event()
        post_thread: list = [None]

        def start_post_timer() -> None:
            if post_thread[0] is not None:
                return
            post_start = time.time()
            def tick() -> None:
                while not post_stop.wait(4):
                    elapsed = int(time.time() - post_start)
                    current = store.get(job_id) or {}
                    if current.get("status") not in ("running", "queued"):
                        return
                    _update(
                        store, job_id,
                        stage=f"TBDub: собираю видео · {elapsed} с",
                        progress=min(0.99, 0.97 + elapsed / 240.0),
                    )
            post_thread[0] = threading.Thread(target=tick, daemon=True)
            post_thread[0].start()

        def tbdub_progress(fraction: float, label: str | None = None) -> None:
            _check_limits(store, job_id, started, gpu)
            if fraction >= 0.995:
                _update(store, job_id, stage="TBDub: собираю видео", progress=0.97)
                start_post_timer()
                return
            if fraction - last_progress[0] < 0.01 and label is None:
                return
            last_progress[0] = fraction
            _update(
                store, job_id,
                stage=f"TBDub: {label or f'{round(fraction * 100)}%'}",
                progress=round(0.3 + fraction * 0.65, 3),
            )
        tbdub_run(
            video=str(resolve_rel(video["rel"])),
            audio=driving_audio,
            out_path=out_path,
            steps=int(params.get("lipsync_steps") or (2 if job["model_id"] == "tbdub-student" else 30)),
            mode="student" if job["model_id"] == "tbdub-student" else "teacher",
            preprocess_cache=preprocess_cache,
            on_stage=lambda stage: _stage(store, job_id, started, gpu, stage, 0.3),
            on_progress=tbdub_progress,
            should_cancel=lambda: _check_limits(store, job_id, started, gpu),
            benchmark_hook=timings.append,
        )
        post_stop.set()
        check_job_state(store.get(job_id, worker_limits=True) or {})
        # A lipsync that writes a truncated or mute file would be paid for and
        # silently unusable: verify the produced media before calling it done.
        validation_started = time.perf_counter()
        output_info = probe_file(out_path)
        if output_info.get("kind") != "video" or int(output_info.get("width") or 0) <= 0:
            raise RuntimeError("TBDub вернул файл без видеодорожки")
        output_seconds = float(output_info.get("duration") or 0)
        if output_seconds <= 0.2:
            raise RuntimeError("TBDub вернул пустое видео")
        if int(output_info.get("channels") or 0) <= 0:
            raise RuntimeError("TBDub вернул видео без звуковой дорожки")
        audio_seconds = output_info.get("audio_duration")
        if audio_seconds is not None and float(audio_seconds) <= 0.2:
            raise RuntimeError("TBDub вернул видео с пустой звуковой дорожкой")
        peak = audio_peak_db(out_path)
        if peak is not None and peak <= SILENCE_DB:
            raise RuntimeError("TBDub вернул видео без звука: звуковая дорожка пустая")
        source_seconds = float(video.get("duration") or 0)
        if not source_seconds:  # Jobs submitted before the API retained the server's own probe.
            source_seconds = float(probe_file(resolve_rel(video["rel"])).get("duration") or 0)
        if source_seconds > 0.5 and abs(output_seconds - source_seconds) > max(0.5, source_seconds * 0.1):
            raise RuntimeError(f"TBDub вернул видео {output_seconds:.2f} с вместо {source_seconds:.2f} с")
        _tbdub_timing(timings, "gpu_output_validation", validation_started)
        output_meta = {
            key: output_info.get(key)
            for key in ("duration", "width", "height", "channels", "bytes")
            if output_info.get(key) is not None
        }
        descriptor = asset_descriptor(f"out/{job_id}/lipsync.mp4", out_path, info=output_info)

        def published(seconds: float) -> None:
            timings.append({"phase": "gpu_output_publish", "seconds": round(seconds, 3)})
            _flush_tbdub_timings(store, job_id, timings, tbdub_output=output_meta)

        _succeed(store, job_id, started, gpu, [descriptor], container_started_at=container_started_at,
                 inference_finished=True, after_commit=published)
    except Exception as exc:  # noqa: BLE001
        try:
            post_stop.set()
        except Exception:  # noqa: BLE001
            pass
        _flush_tbdub_timings(store, job_id, timings)
        _fail(store, job_id, started, gpu, exc, container_started_at=container_started_at)


class _TBDUBBase:
    @modal.enter()
    def start(self) -> None:
        self.container_started_at = time.time()

    @modal.method()
    def run(self, job_id: str) -> None:
        started_at = getattr(self, "container_started_at", None)
        self.container_started_at = None
        _run_tbdub(job_id, started_at=started_at)


COMFY_WORKERS = {
    gpu: _worker_class(gpu, _ComfyBase, COMFY_IMAGE, JOB_TIMEOUT, "ComfyWorker") for gpu in COMFY_GPUS
}
TTS_WORKERS = {
    gpu: _worker_class(gpu, _TTSBase, TTS_IMAGE, JOB_TIMEOUT, "TTSWorker") for gpu in TTS_GPUS
}
CHATTERBOX_WORKERS = {
    gpu: _worker_class(gpu, _ChatterboxBase, CHATTERBOX_IMAGE, JOB_TIMEOUT, "ChatterboxWorker") for gpu in CHATTERBOX_GPUS
}
TBDUB_WORKERS = {
    gpu: _worker_class(gpu, _TBDUBBase, TBDUB_IMAGE, JOB_TIMEOUT, "TBDUBWorker") for gpu in TBDUB_GPUS
}


@app.function(
    image=TBDUB_IMAGE,
    volumes={"/data": data_vol},
    secrets=[secret],
    timeout=JOB_TIMEOUT,
    cpu=config.TBDUB_CPU_CORES,
    memory=config.TBDUB_MEMORY_MIB,
    scaledown_window=config.TBDUB_CPU_IDLE_SECONDS,
    min_containers=0,
    buffer_containers=0,
    max_containers=1,
)
def tbdub_cpu_pipeline(job_id: str) -> None:
    """Run all TBDub preprocessing before a billed GPU container is spawned."""
    store = _store()
    job = store.get(job_id)
    if not job or store.tbdub_handoff_owner(job_id) == "gpu":
        return
    started = time.time()
    _register_current_call(store, job_id)

    cpu_timeout = _tbdub_cpu_budget(job)

    def check_cpu() -> bool:
        current = store.get(job_id) or {}
        return check_job_limits({**current, "timeout_seconds": cpu_timeout}, started=started, gpu_rate=0.0)

    spawning_gpu = False
    timings: list = []
    try:
        check_cpu()
        legacy_fields = {}
        if not job.get("tbdub_cpu_budget_seconds") and job.get("cost_limit_usd"):
            reserve = (cpu_timeout + config.TBDUB_CPU_IDLE_SECONDS) * config.TBDUB_CPU_USD_PER_SECOND
            remaining_gpu = math.floor((float(job.get("gpu_cost_limit_usd") or job["cost_limit_usd"]) - reserve) * 10000) / 10000
            if remaining_gpu <= 0:
                raise JobCostLimit("Лимита не хватает на CPU preprocessing и GPU")
            legacy_fields["gpu_cost_limit_usd"] = remaining_gpu
            job = {**job, **legacy_fields}
        store.update(job_id, status="running", tbdub_cpu_started_at=started, tbdub_cpu_budget_seconds=cpu_timeout,
                     stage="TBDub CPU: подготавливаю входы", progress=0.02, **legacy_fields)
        mount_started = time.perf_counter()
        data_vol.reload()
        _tbdub_timing(timings, "cpu_input_mount", mount_started)
        inputs = job.get("inputs") or {}
        video = (inputs.get("video") or [None])[0]
        audio = (inputs.get("audio") or [None])[0]
        if not video or not audio:
            raise ValueError("Для TBDub нужны видео и аудио")
        video_path = resolve_rel(video["rel"])
        audio_path = resolve_rel(audio["rel"])
        out_dir = config.OUT_DIR / job_id
        out_dir.mkdir(parents=True, exist_ok=True)
        fit_started = time.perf_counter()
        driving_audio = fit_audio_to_video(video_path, audio_path, out_dir)
        _tbdub_timing(timings, "cpu_audio_fit", fit_started)
        digest_started = time.perf_counter()
        cache_path = config.DATA_DIR / "tbdub-cache" / f"{tbdub_video_digest(str(video_path))}.pkl"
        _tbdub_timing(timings, "cpu_video_digest", digest_started)
        # MediaPipe reports no progress of its own and the preprocessing
        # takes minutes on a real clip: publish the honest elapsed time so
        # the client shows a stage instead of a frozen bar.
        base_stage = ["TBDub CPU: препроцессинг лица"]
        stop_heartbeat = threading.Event()

        def on_cpu_stage(stage: str) -> None:
            base_stage[0] = stage
            _update(store, job_id, stage=stage, progress=0.08)

        threading.Thread(
            target=_cpu_stage_heartbeat,
            args=(store, job_id, started, stop_heartbeat, lambda: base_stage[0]),
            daemon=True,
        ).start()
        try:
            prepared = tbdub_preprocess(
                video=str(video_path),
                output_dir=out_dir / "tbdub-preprocess",
                cache_path=cache_path,
                timeout_seconds=float(cpu_timeout),
                should_cancel=check_cpu,
                on_stage=on_cpu_stage,
                benchmark_hook=timings.append,
            )
            check_cpu()
            mode = "student" if job["model_id"] == "tbdub-student" else "teacher"
            checkpoints_started = time.perf_counter()
            tbdub_prepare_weights(on_cpu_stage, mode=mode)
            _tbdub_timing(timings, "cpu_checkpoint_check", checkpoints_started)
            check_cpu()
        finally:
            stop_heartbeat.set()
        _update(
            store,
            job_id,
            stage="TBDub CPU: preprocessing готов, запускаю GPU",
            progress=0.12,
            tbdub_driving_audio=str(driving_audio),
            tbdub_preprocess_cache=str(cache_path),
            tbdub_preprocess_cache_hit=bool(prepared.get("cache_hit")),
        )
        publish_started = time.perf_counter()
        data_vol.commit()
        _tbdub_timing(timings, "cpu_cache_publish", publish_started)
        _flush_tbdub_timings(store, job_id, timings)
        check_cpu()
        gpu = _job_gpu(store, job_id, registry.get_model(job["model_id"]) or {})
        worker = TBDUB_WORKERS.get(gpu)
        if worker is None:
            raise ValueError(f"Нет TBDub worker для GPU {gpu}")
        # The cancel endpoint and this worker atomically choose who gets
        # to cross the handoff boundary. Once this worker owns it, the
        # API waits for the GPU id rather than killing this CPU container.
        if not store.claim_tbdub_handoff(job_id, "gpu"):
            if store.tbdub_handoff_owner(job_id) == "cancel":
                raise JobCanceled("Отменено пользователем")
            return
        check_cpu()
        finished = time.time()
        remaining = _remaining_gpu_seconds(job, started, finished)
        _record_cpu_stage(store, job_id, timeout_seconds=remaining, tbdub_cpu_seconds=round(max(0.0, finished - started), 2))
        check_cpu()
        allowed = min(remaining, _remaining_gpu_seconds(job, started, time.time()))
        worker_timeout = _worker_timeout_seconds({**job, "timeout_seconds": allowed}, gpu)
        spawning_gpu = True
        function_call_id = _spawn_worker(worker, job_id, worker_timeout)
        store.update(job_id, tbdub_gpu_call_id=function_call_id)
    except Exception as exc:  # noqa: BLE001
        _flush_tbdub_timings(store, job_id, timings)
        current = store.get(job_id) or {}
        canceled = isinstance(exc, JobCanceled) or current.get("cancel_requested") or current.get("status") == "canceled"
        if spawning_gpu:
            # The GPU may start even though spawn raised. Its own worker
            # registers the call id, honors cancellation and writes the result.
            if not current.get("tbdub_gpu_call_id"):
                _update(
                    store,
                    job_id,
                    status="cancel_requested" if canceled else "submit_unknown",
                    stage="Отмена запрошена" if canceled else "Запуск GPU не подтверждён",
                    submit_error=str(exc)[:500],
                )
            return
        finished = time.time()
        seconds, cost = tbdub_cpu_accounting({**current, "tbdub_cpu_started_at": started}, finished)
        final = store.update(
            job_id,
            tbdub_cpu_seconds=round(seconds, 2), tbdub_cpu_cost_usd=round(cost, 6),
            gpu_seconds=0, cost_usd=round(cost, 4),
            status="canceled" if canceled else "error",
            stage="Отменено" if canceled else "Ошибка CPU preprocessing",
            error=None if canceled else str(exc)[:2000],
            finished_at=time.time(),
            progress=0,
        )
        if final:
            store.record_cost(job_id, float(final.get("gpu_seconds") or 0), float(final.get("cost_usd") or 0), ok=final["status"] == "done")


def _run_lipsync(job_id: str, started_at: Optional[float] = None) -> None:
    store = _store()
    job = store.get(job_id)
    if not job:
        return
    model = registry.get_model(job["model_id"]) or {}
    started = time.time()
    container_started_at = started_at
    gpu = _job_gpu(store, job_id, model)
    _register_current_call(store, job_id, tbdub_gpu=bool(job.get("task") == "tbdub" or job.get("prepare_weights")))
    _update(store, job_id, status="running", started_at=started, gpu_started_at=started_at if started_at is not None else started, stage="Проверяю чекпоинты", progress=0.03)
    try:
        _check_limits(store, job_id, started, gpu)
        try:
            data_vol.reload()
        except Exception:  # noqa: BLE001
            pass
        downloads.ensure_weight(
            "latentsync",
            lambda stage, fraction: _stage(
                store, job_id, started, gpu, stage, round(0.03 + fraction * 0.1, 3)
            ),
        )
        video = (job["inputs"].get("video") or [None])[0]
        audio = (job["inputs"].get("audio") or [None])[0]
        if not video or not audio:
            raise RuntimeError("Нужны видео и аудио")
        params = job["params"]
        _weights_required(model, params, job)
        out_path = config.OUT_DIR / job_id / "lipsync.mp4"
        remaining = max(1.0, float(job.get("timeout_seconds") or JOB_TIMEOUT) - (time.time() - started))
        latentsync_run(
            video_path=str(resolve_rel(video["rel"])),
            audio_path=str(resolve_rel(audio["rel"])),
            out_path=out_path,
            steps=int(params.get("lipsync_steps") or 20),
            guidance=float(params.get("lipsync_guidance") or 1.5),
            timeout_seconds=remaining,
            on_stage=lambda stage: _stage(store, job_id, started, gpu, stage, 0.35),
            should_stop=lambda: _check_limits(store, job_id, started, gpu),
        )
        _check_limits(store, job_id, started, gpu)
        descriptor = asset_descriptor(f"out/{job_id}/lipsync.mp4", out_path)
        _succeed(store, job_id, started, gpu, [descriptor], container_started_at=container_started_at)
    except Exception as exc:  # noqa: BLE001
        _fail(store, job_id, started, gpu, exc, container_started_at=container_started_at)


class _LIPSYNCBase:
    @modal.enter()
    def start(self) -> None:
        self.container_started_at = time.time()

    @modal.method()
    def run(self, job_id: str) -> None:
        started_at = getattr(self, "container_started_at", None)
        self.container_started_at = None
        _run_lipsync(job_id, started_at=started_at)


LIPSYNC_WORKERS = (
    {
        gpu: _worker_class(gpu, _LIPSYNCBase, LIPSYNC_IMAGE, JOB_TIMEOUT, "LipsyncWorker")
        for gpu in LIPSYNC_GPUS
    }
    if os.environ.get("STUDIO_ENABLE_LIPSYNC", "1") == "1"
    else {}
)


def _worker_for_job(task: str, gpu: str) -> Any:
    if task in COMFY_TASKS:
        workers = COMFY_WORKERS
    elif task == "tts":
        workers = TTS_WORKERS
    elif task == "chatterbox":
        workers = CHATTERBOX_WORKERS
    elif task == "lipsync":
        workers = LIPSYNC_WORKERS
    else:
        raise SpawnRejected(f"Неизвестная задача: {task}")
    worker = workers.get(gpu)
    if worker is None:
        raise SpawnRejected(f"Нет worker для задачи {task} на GPU {gpu}")
    return worker


@app.function(
    image=DOWNLOAD_IMAGE,
    volumes={"/data": data_vol},
    secrets=[secret],
    timeout=config.WEIGHT_PREP_MAX_SECONDS,
    cpu=1,
    memory=2048,
    scaledown_window=2,
    min_containers=0,
    buffer_containers=0,
    max_containers=1,
)
def prepare_weights_then_generate(job_id: str) -> None:
    store = _store()
    job = store.get(job_id)
    if not job or store.tbdub_handoff_owner(job_id) == "gpu":
        return
    started = time.time()
    _register_current_call(store, job_id)
    model = registry.get_model(job["model_id"]) or {}
    params = job["params"]
    budget = int(job["weight_prep_budget_seconds"])
    gpu = str(job["gpu"])
    spawning_gpu = False

    def check() -> None:
        current = store.get(job_id) or {}
        check_job_limits({**current, "timeout_seconds": budget}, started=started, gpu_rate=0.0)

    previous_stage = "Checking the model"

    def publish_stage(stage: str) -> None:
        nonlocal previous_stage
        if stage == previous_stage:
            return
        try:
            current = store.update(job_id, stage=stage)
        except Exception:  # Progress reporting must not interrupt a download.
            return
        if current and current.get("stage") == stage:
            previous_stage = stage

    def on_progress(_label: str, _fraction: float) -> None:
        # The downloader's fraction counts groups, regardless of their size.
        # Report only complete files, with no estimate of bytes in flight.
        try:
            counts = downloads.preparation_file_counts(model, params)
        except OSError:
            counts = None
        publish_stage(f"Downloading the model · {counts[0]}/{counts[1]}" if counts else "Downloading the model")

    try:
        check()
        _record_cpu_stage(store, job_id, status="running", started_at=started, weight_prep_started_at=started,
                          stage=previous_stage, progress=0.02)
        data_vol.reload()
        check()
        if downloads.missing_weights_gb(model, params):
            on_progress("", 0)
            downloads.materialize(model, on_progress, params=params)
            publish_stage("Saving the model")
            data_vol.commit()
        check()
        worker = _worker_for_job(job["task"], gpu)
        if not store.claim_tbdub_handoff(job_id, "gpu"):
            if store.tbdub_handoff_owner(job_id) == "cancel":
                raise JobCanceled("Отменено пользователем")
            return
        check()
        finished = time.time()
        remaining = _remaining_gpu_seconds(job, started, finished)
        _record_cpu_stage(store, job_id, weight_prep_seconds=round(max(0.0, finished - started), 2),
                          timeout_seconds=remaining, stage="Starting the graphics card", progress=0.09)
        check()
        allowed = min(remaining, _remaining_gpu_seconds(job, started, time.time()))
        worker_timeout = _worker_timeout_seconds({**job, "timeout_seconds": allowed}, gpu)
        spawning_gpu = True
        function_call_id = _spawn_worker(worker, job_id, worker_timeout)
        store.update(job_id, tbdub_gpu_call_id=function_call_id)
    except Exception as exc:  # noqa: BLE001
        current = store.get(job_id) or {}
        canceled = isinstance(exc, JobCanceled) or current.get("cancel_requested") or current.get("status") == "canceled"
        if spawning_gpu:
            # The spawn acknowledgement can be lost. The GPU call registers
            # itself and observes cancellation, so never submit it a second time.
            if not current.get("tbdub_gpu_call_id"):
                _update(store, job_id, stage="Отмена запрошена" if canceled else "Запуск GPU не подтверждён",
                        submit_error=str(exc)[:500])
            return
        seconds = min(float(budget), max(0.0, time.time() - started))
        cost = round(seconds * config.WEIGHT_PREP_USD_PER_SECOND, 4)
        final = store.update(job_id, status="canceled" if canceled else "error",
                             stage="Отменено" if canceled else "Model preparation failed",
                             error=None if canceled else str(exc)[:2000], progress=0.0, finished_at=time.time(),
                             weight_prep_seconds=round(seconds, 2), gpu_seconds=0, cost_usd=cost)
        if final:
            store.record_cost(job_id, 0, float(final.get("cost_usd") or 0), ok=final["status"] == "done")


def spawn_job(job_id: str) -> str:
    store = _store()
    job = store.get(job_id)
    if not job:
        raise SpawnRejected(f"Задача {job_id} не найдена")
    task = job.get("task")
    if task == "tbdub" or job.get("prepare_weights"):
        if task == "tbdub":
            configured = tbdub_cpu_pipeline.with_options(timeout=_tbdub_cpu_budget(job))
        else:
            configured = prepare_weights_then_generate.with_options(timeout=int(job["weight_prep_budget_seconds"]))
        call = configured.spawn(job_id)
        function_call_id = getattr(call, "object_id", None)
        if not function_call_id:
            raise RuntimeError("Modal spawn не вернул CPU Function Call ID")
        return str(function_call_id)
    gpu = str(job.get("gpu") or "")
    worker = _worker_for_job(task, gpu)
    try:
        timeout = _worker_timeout_seconds(job, gpu)
    except ValueError as exc:
        raise SpawnRejected(str(exc)) from exc
    return _spawn_worker(worker, job_id, timeout)


@app.function(image=DOWNLOAD_IMAGE, volumes={"/data": data_vol}, secrets=[secret], timeout=7200, cpu=4, memory=8192)
def prefetch(model_ids: str) -> Dict[str, Any]:
    """Download weights into the volume without touching a GPU."""
    config.ensure_dirs()
    ids = [item.strip() for item in model_ids.split(",") if item.strip()]
    report = {"voice_samples": voice_presets.seed_samples()}
    for model_id in ids:
        model = registry.get_model(model_id)
        if not model:
            report[model_id] = "unknown model"
            continue
        if not registry.prewarm_available(model):
            report[model_id] = "prewarm disabled"
            continue
        # TTS keeps three separate 1.7B checkpoints (preset/clone/design); fetch
        # all of them on the CPU so the first clone/design run never downloads
        # 4.5 GB inside a billed GPU container.
        modes = ["preset", "clone", "design"] if model.get("task") == "tts" else [None]
        for mode in modes:
            params = {"tts_mode": mode} if mode else None
            label = f"{model_id}:{mode}" if mode else model_id
            downloads.materialize(model, lambda stage, fraction, _id=label: print(f"[{_id}] {stage} {fraction:.0%}"), params=params)
        report[model_id] = "ok"
    data_vol.commit()
    return report
