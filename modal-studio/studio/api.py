"""HTTP API shared by the local dev server and the Modal deployment."""

from __future__ import annotations

import asyncio
from decimal import Decimal
import hashlib
import json
import math
import mimetypes
import shutil
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional

from fastapi import BackgroundTasks, Depends, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .editor_access import DEFAULT_MEDIA_GRANT_TTL_SECONDS, MEDIA_GRANT_ACTIONS, MediaGrantManager, accepts_editor_key
from . import config, registry, voice_presets
from .job_limits import SpawnRejected, tbdub_cpu_accounting
from .result_retention import RESULT_POLICY, ResultRetention
from .store import (
    MAX_DAILY_CAP_CENTS,
    asset_descriptor,
    file_sha256,
    new_id,
    normalize_media_rel,
    now,
    resolve_media_rel,
    resolve_rel,
    retry_job_id,
    validate_daily_cap_usd,
)

MAX_UPLOAD = config.MAX_UPLOAD_BYTES
JOB_CAPABILITIES = {"approved_max_usd": True}
TERMINAL_STATUSES = ("done", "error", "canceled")
# Non-terminal states that still own a budget reservation. A retry with the
# same idempotency key returns such a job instead of buying a second run.
ACTIVE_STATUSES = ("queued", "running", "cancel_requested", "submit_unknown")
MEDIA_INPUT_KINDS = {
    "images": "image", "image": "image", "first_frame": "image", "last_frame": "image",
    "audio": "audio", "video": "video",
    "ref_images": "image", "ref_videos": "video", "ref_audios": "audio",
}


def _readable_media(descriptor: Dict[str, Any]) -> bool:
    kind = descriptor.get("kind")
    if kind == "audio":
        return int(descriptor.get("channels") or 0) > 0
    if kind in ("image", "video"):
        return int(descriptor.get("width") or 0) > 0 and int(descriptor.get("height") or 0) > 0
    return False


@dataclass
class Runtime:
    store: Any
    spawn: Callable[[str], Optional[str]]
    auth_key: str = ""
    mode: str = "mock"
    version: str = "1.0.0"
    on_file_missing: Optional[Callable[[], None]] = None
    commit: Optional[Callable[[], None]] = None
    cancel: Optional[Callable[[str], None]] = None
    missing_weights_gb: Optional[Callable[[Dict[str, Any], Dict[str, Any]], Optional[float]]] = None
    extras: Dict[str, Any] = field(default_factory=dict)
    budget_lock: Any = field(default_factory=threading.Lock, repr=False)
    media_grants: MediaGrantManager = field(default_factory=MediaGrantManager, repr=False)


class JobRequest(BaseModel):
    model_id: str
    gpu: Optional[str] = None
    params: Dict[str, Any] = Field(default_factory=dict)
    inputs: Dict[str, List[Dict[str, Any]]] = Field(default_factory=dict)
    meta: Dict[str, Any] = Field(default_factory=dict)
    approved_max_usd: Optional[float] = None

    @field_validator("approved_max_usd", mode="before")
    @classmethod
    def validate_approved_max_usd(cls, value: Any) -> float:
        # Missing is the legacy request shape. An explicit null (for example
        # a JavaScript NaN serialized to JSON) must not remove an approval.
        try:
            if type(value) in (int, float) and math.isfinite(value) and value >= 0:
                return float(value)
        except OverflowError:
            pass
        # Use a serializable error even if the raw JSON contained Infinity/NaN.
        raise HTTPException(status_code=422, detail={"code": "invalid_approved_max_usd"})


class CopiedOutput(BaseModel):
    rel: str = Field(min_length=1, max_length=1024)
    bytes: int = Field(gt=0)


class ResultReceiptRequest(BaseModel):
    outputs: List[CopiedOutput] = Field(min_length=1, max_length=256)


def _gpu_rate(gpu: Any) -> float:
    try:
        return float(registry.gpus().get(str(gpu or ""), {}).get("usd_per_sec", 0.0))
    except Exception:  # noqa: BLE001
        return 0.0


def _job_budget(model: Dict[str, Any], plan: Dict[str, Any]) -> tuple[float, float, float, int, int]:
    """Compute the same budget and preflight limits for quoting and admission."""
    estimate = round(float(plan["cost_usd"]), 4)
    max_job_cost = float(getattr(config, "MAX_JOB_COST_USD", 0) or 0)
    gpu_rate = _gpu_rate(plan["gpu"])
    if not math.isfinite(estimate) or estimate <= 0 or not math.isfinite(gpu_rate) or gpu_rate <= 0:
        raise HTTPException(status_code=409, detail="Нет безопасной оценки стоимости; запуск запрещён")
    if max_job_cost > 0 and estimate > max_job_cost:
        raise HTTPException(status_code=429, detail=f"Оценка ${estimate:.4f} превышает лимит задачи ${max_job_cost:.4f}")
    safety_factor = max(1.0, float(getattr(config, "JOB_COST_SAFETY_FACTOR", 1.5)))
    tbdub = model.get("task") == "tbdub"
    prep_estimate = float(plan["tbdub_cpu_seconds"] if tbdub else plan["cpu_prep_seconds"])
    idle = config.TBDUB_CPU_IDLE_SECONDS if tbdub else 0
    rate = config.TBDUB_CPU_USD_PER_SECOND if tbdub else config.WEIGHT_PREP_USD_PER_SECOND
    timeout_seconds = min(config.MAX_JOB_SECONDS, int(model.get("timeout_seconds") or config.MAX_JOB_SECONDS))
    if not math.isfinite(float(plan["total_seconds"])) or float(plan["total_seconds"]) > timeout_seconds:
        raise HTTPException(status_code=429, detail=f"Оценка длительности превышает жёсткий лимит {timeout_seconds} с")
    prep_max = max(0, timeout_seconds - math.ceil(plan["gpu_seconds"]))
    if not tbdub:
        prep_max = min(prep_max, config.WEIGHT_PREP_MAX_SECONDS)
    gpu_estimate = float(plan["gpu_cost_usd"])
    prep_seconds = min(prep_max, math.ceil(prep_estimate * safety_factor))
    if max_job_cost > 0:
        # A tight cap must leave time for inference as well as weight preparation.
        # Spend margin on CPU only after reserving the expected GPU runtime.
        prep_seconds = min(prep_seconds, math.floor(max(0.0, max_job_cost - gpu_estimate) / rate) - idle)
    if prep_seconds < prep_estimate:
        raise HTTPException(status_code=429, detail="Лимита не хватает на подготовку модели и запуск GPU")
    prep_budget = math.ceil((prep_seconds + idle) * rate * 10000) / 10000
    gpu_budget = gpu_estimate * safety_factor
    cost_limit = gpu_budget + prep_budget
    if max_job_cost > 0:
        cost_limit = min(max_job_cost, cost_limit)
    cost_limit = round(max(estimate, cost_limit), 4)
    gpu_budget = round(cost_limit - prep_budget, 4)
    if gpu_budget <= 0:
        raise HTTPException(status_code=429, detail="Лимита не хватает на подготовку модели и запуск GPU")
    return estimate, cost_limit, gpu_budget, prep_seconds, timeout_seconds


MAX_IDEMPOTENCY_KEY_LENGTH = 200


def _idempotency_key(payload: JobRequest) -> str:
    """Validate the client's retry key strictly without truncation."""
    meta = payload.meta or {}
    for name in ("idempotencyKey", "idempotency_key"):
        if name not in meta or meta[name] is None:
            continue
        value = meta[name]
        if isinstance(value, bool) or not isinstance(value, (str, int)):
            raise HTTPException(
                status_code=422,
                detail={"code": "invalid_idempotency_key", "reason": "invalid_type"},
            )
        key = str(value).strip()
        if not key:
            continue
        if len(key) > MAX_IDEMPOTENCY_KEY_LENGTH:
            raise HTTPException(
                status_code=422,
                detail={
                    "code": "invalid_idempotency_key",
                    "reason": "too_long",
                    "max_length": MAX_IDEMPOTENCY_KEY_LENGTH,
                },
            )
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in key):
            raise HTTPException(
                status_code=422,
                detail={"code": "invalid_idempotency_key", "reason": "invalid_syntax"},
            )
        return key
    return ""


def _workspace_scope(runtime: "Runtime") -> str:
    if not runtime.auth_key:
        return "local"
    return hashlib.sha256(runtime.auth_key.encode("utf-8")).hexdigest()[:16]


def _canonical_params_for_digest(
    model: Dict[str, Any],
    raw_params: Dict[str, Any],
    normalized_params: Dict[str, Any],
) -> Dict[str, Any]:
    """Build deterministic normalized params for idempotency hashing (without random seed drift)."""
    canonical = dict(normalized_params)
    raw = raw_params or {}
    for spec in registry.resolved_params(model):
        if spec.get("type") == "seed":
            key = spec["key"]
            raw_seed = raw.get(key, spec.get("default"))
            try:
                parsed = int(raw_seed) if raw_seed is not None else -1
            except (TypeError, ValueError):
                parsed = -1
            if parsed == -1:
                canonical[key] = -1
    return canonical


def _idempotency_payload_digest(
    runtime: "Runtime",
    model_id: str,
    canonical_params: Dict[str, Any],
    inputs: Dict[str, List[Dict[str, Any]]],
) -> str:
    """Canonical digest binding an idempotency key to its exact logical request."""
    canonical_inputs = {
        slot: [
            {
                "rel": str(item.get("rel") or ""),
                "sha256": str(item.get("sha256") or ""),
            }
            for item in (items or [])
        ]
        for slot, items in sorted((inputs or {}).items())
    }
    body = {
        "workspace": _workspace_scope(runtime),
        "model_id": model_id,
        "params": canonical_params,
        "inputs": canonical_inputs,
    }
    encoded = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _matches_idempotency_digest(
    runtime: "Runtime",
    existing: Dict[str, Any],
    expected_digest: str,
    model_id: str,
    canonical_params: Dict[str, Any],
    inputs: Dict[str, List[Dict[str, Any]]],
    approved_max_usd: Optional[float],
) -> bool:
    existing_approved = existing.get("approved_max_usd")
    # Preserve attach-only recovery (approved_max_usd in (None, 0)) while rejecting conflicting non-zero caps.
    if (
        existing_approved is not None
        and approved_max_usd is not None
        and approved_max_usd != 0
        and round(float(existing_approved), 6) != round(float(approved_max_usd), 6)
    ):
        return False
    stored = existing.get("idempotency_digest")
    if isinstance(stored, str) and stored:
        return stored == expected_digest
    # Compatibility fallback for legacy jobs saved before idempotency_digest existed.
    if str(existing.get("model_id") or "") != model_id:
        return False
    existing_params = dict(existing.get("params") or {})
    if canonical_params.get("seed") == -1 and "seed" in existing_params:
        existing_params["seed"] = -1
    if existing_params != canonical_params:
        return False
    existing_inputs = {
        slot: [str(item.get("rel") or "") for item in (items or [])]
        for slot, items in sorted((existing.get("inputs") or {}).items())
    }
    requested_inputs = {
        slot: [str(item.get("rel") or "") for item in (items or [])]
        for slot, items in sorted((inputs or {}).items())
    }
    return existing_inputs == requested_inputs


def _parse_daily_cap_request(payload: Any) -> float:
    """Strict money schema for POST /api/daily-cap."""
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
    has_unlimited = "unlimited" in payload
    has_cents = "daily_cap_cents" in payload and payload.get("daily_cap_cents") is not None
    has_usd = "daily_cap_usd" in payload and payload.get("daily_cap_usd") is not None

    if has_unlimited:
        raw_unlimited = payload.get("unlimited")
        if type(raw_unlimited) is not bool:
            raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
        if raw_unlimited:
            if has_cents and payload.get("daily_cap_cents") != 0:
                raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
            if has_usd:
                try:
                    usd_val, _, is_unlim = validate_daily_cap_usd(payload.get("daily_cap_usd"))
                except ValueError:
                    raise HTTPException(status_code=400, detail="Некорректный дневной лимит") from None
                if not is_unlim or usd_val != 0.0:
                    raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
            return 0.0
        if not has_cents and not has_usd:
            raise HTTPException(status_code=400, detail="Некорректный дневной лимит")

    if has_cents:
        raw_cents = payload.get("daily_cap_cents")
        if isinstance(raw_cents, bool) or not isinstance(raw_cents, int) or raw_cents < 0 or raw_cents > MAX_DAILY_CAP_CENTS:
            raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
        if raw_cents == 0 and has_unlimited and payload.get("unlimited") is False:
            raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
        usd = raw_cents / 100.0
        if has_usd:
            try:
                usd_check, cents_check, _ = validate_daily_cap_usd(payload.get("daily_cap_usd"))
            except ValueError:
                raise HTTPException(status_code=400, detail="Некорректный дневной лимит") from None
            if cents_check != raw_cents or usd_check != usd:
                raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
        return usd

    if not has_usd:
        raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
    try:
        usd, _, is_unlimited = validate_daily_cap_usd(payload.get("daily_cap_usd"))
    except ValueError:
        raise HTTPException(status_code=400, detail="Некорректный дневной лимит") from None
    if is_unlimited and has_unlimited and payload.get("unlimited") is False:
        raise HTTPException(status_code=400, detail="Некорректный дневной лимит")
    return usd


def _deduplicated_job(runtime: "Runtime", existing: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Keep an active or recently completed retry generation."""
    if not existing:
        return None
    existing = _sweep_job(runtime, existing)
    status = existing.get("status")
    if status in ACTIVE_STATUSES:
        # Queued, running, cancel_requested and submit_unknown all still own
        # a reservation: the same key must never buy a second GPU run.
        return existing
    if status == "done":
        finished = float(existing.get("finished_at") or existing.get("created_at") or 0)
        ttl = float(getattr(config, "IDEMPOTENCY_DONE_TTL_SECONDS", 600) or 0)
        if finished and ttl > 0 and time.time() - finished <= ttl:
            return existing
    return None


def _stale_deadline(job: Dict[str, Any]) -> Optional[float]:
    """When the remote run must be over no matter what the stored status says."""
    status = job.get("status")
    if status not in ACTIVE_STATUSES:
        return None
    limit = float(job.get("timeout_seconds") or getattr(config, "MAX_JOB_SECONDS", 1800) or 1800)
    if not job.get("gpu_started_at"):
        for stage in ("tbdub_cpu", "weight_prep"):
            cpu_started = job.get(f"{stage}_started_at")
            if not cpu_started:
                continue
            cpu_seconds = job.get(f"{stage}_seconds")
            if cpu_seconds is None:
                return float(cpu_started) + float(job.get(f"{stage}_budget_seconds") or limit)
            # The reduced execution timeout starts on the GPU, not on the
            # CPU work or the time spent waiting for a GPU.
            return float(cpu_started) + float(cpu_seconds) + 2 * limit
    if status == "running":
        started = float(job.get("started_at") or job.get("created_at") or 0)
        # A running worker is bounded by Modal's own per-call timeout.
        return started + limit if started else None
    created = float(job.get("created_at") or 0)
    # A queued input may legitimately wait for GPU capacity before its timeout starts.
    return created + 2 * limit if created else None


def _record_cost(runtime: "Runtime", job_id: str, seconds: float, usd: float, ok: bool = True) -> None:
    """Bill a job in the ledger. The ledger counts every job id exactly once."""
    recorder = getattr(runtime.store, "record_cost", None)
    if not recorder:
        return
    try:
        recorder(job_id, seconds, usd, ok=ok)
    except Exception:  # noqa: BLE001
        pass


def _cancel_remote_call(
    runtime: "Runtime", job: Dict[str, Any]
) -> tuple[Dict[str, Any], bool, Optional[Exception]]:
    """Cancel the current call, following a CPU-to-GPU handoff if necessary."""
    cancel = runtime.cancel
    if not cancel:
        return job, False, None
    job_id = job["id"]
    if job.get("task") == "tbdub" or job.get("prepare_weights"):
        runtime.store.claim_tbdub_handoff(job_id, "cancel")
        if runtime.store.tbdub_handoff_owner(job_id) == "gpu":
            # During handoff the CPU id can still be the only one visible.
            # Killing it now could orphan a billable GPU invocation.
            job = runtime.store.get(job_id) or job
            if not job.get("tbdub_gpu_call_id"):
                return job, False, None

    for _attempt in range(2):
        function_call_id = job.get("modal_function_call_id")
        if not function_call_id:
            break
        error = None
        try:
            cancel(str(function_call_id))
        except Exception as exc:  # noqa: BLE001
            error = exc
        current = runtime.store.get(job_id) or job
        if current.get("status") in TERMINAL_STATUSES:
            return current, True, None
        if current.get("modal_function_call_id") == function_call_id:
            return current, error is None, error
        job = current
    return job, False, None


def _settle_stopped_job(
    runtime: "Runtime",
    job: Dict[str, Any],
    *,
    expired: bool = False,
) -> Dict[str, Any]:
    if job.get("status") in TERMINAL_STATUSES:
        return job
    finished = now()
    started = float(job.get("gpu_started_at") or 0)
    if not started and not job.get("prepare_weights") and not job.get("tbdub_cpu_started_at"):
        started = float(job.get("started_at") or 0)
    prep_started = float(job.get("weight_prep_started_at") or 0)
    prep_budget = float(job.get("weight_prep_budget_seconds") or 0)
    prep_seconds = job.get("weight_prep_seconds")
    if prep_seconds is None:
        prep_seconds = min(prep_budget, max(0.0, finished - prep_started)) if prep_started else 0.0
    elapsed = max(0.0, finished - started) if started else 0.0
    rate = _gpu_rate(job.get("gpu"))
    if expired:
        # The watchdog may see the row long after Modal's hard input timeout.
        # Count at most its execution window plus known container startup.
        limit = float(job.get("timeout_seconds") or config.MAX_JOB_SECONDS)
        cost_limit = float(job.get("gpu_cost_limit_usd") or job.get("cost_limit_usd") or 0)
        if rate > 0 and cost_limit > 0:
            limit = min(limit, cost_limit / rate)
        startup = max(0.0, float(job.get("started_at") or started) - started)
        elapsed = min(elapsed, limit + startup)
    cpu_seconds, cpu_cost = tbdub_cpu_accounting(job, finished)
    fields = {
        **({"tbdub_cpu_seconds": round(cpu_seconds, 2), "tbdub_cpu_cost_usd": round(cpu_cost, 6)} if job.get("task") == "tbdub" else {}),
        "status": "error" if expired else "canceled",
        "stage": "Жёсткий лимит" if expired else "Отменено",
        "progress": 0,
        "finished_at": finished,
        "gpu_seconds": round(elapsed, 1),
        "cost_usd": round(elapsed * rate + prep_seconds * config.WEIGHT_PREP_USD_PER_SECOND + cpu_cost, 4),
        "error": "Задача остановлена сервером: воркер не сообщил результат (превышен лимит длительности)" if expired else None,
    }
    settled = runtime.store.update(job["id"], **fields) or {**job, **fields}
    _record_cost(
        runtime, job["id"], float(settled.get("gpu_seconds") or 0), float(settled.get("cost_usd") or 0),
        ok=settled.get("status") == "done",
    )
    return settled


def _sweep_job(runtime: "Runtime", job: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Reconcile cancellation and overdue jobs without discarding a live call."""
    if not job or job.get("status") not in ACTIVE_STATUSES:
        return job
    deadline = _stale_deadline(job)
    grace = float(getattr(config, "STALE_JOB_GRACE_SECONDS", 180) or 0)
    expired = deadline is not None and time.time() > deadline + grace
    stopping = job.get("cancel_requested", False)
    if not expired and not stopping:
        return job
    if runtime.mode == "modal":
        if job.get("dispatch_fenced") and not job.get("modal_function_call_id") and runtime.store.claim_dispatch(job["id"]):
            # The dispatch permit was never taken. The original submitter
            # will stop before contacting Modal, so its reserve can close.
            return _settle_stopped_job(runtime, job, expired=expired)
        job = runtime.store.update(job["id"], cancel_requested=True) or job
        if job.get("status") in TERMINAL_STATUSES:
            return job
        job, stopped, _ = _cancel_remote_call(runtime, job)
        if not stopped:
            if not expired:
                return job
            return runtime.store.update(
                job["id"], status="cancel_requested", stage="Отмена не подтверждена", progress=0, error=None,
            ) or job
    return _settle_stopped_job(runtime, job, expired=expired)


def _sweep_jobs(runtime: "Runtime", jobs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [job for job in (_sweep_job(runtime, item) for item in jobs) if job]


def _commit(runtime: "Runtime") -> None:
    """Make a file written by this web container visible to the other ones."""
    commit = getattr(runtime, "commit", None)
    if not commit:
        return
    try:
        commit()
    except Exception:  # noqa: BLE001
        pass



class _DisconnectedRequest(OSError):
    pass


class _RequestTransport:
    """Disconnect ASGI I/O without cancelling a file commit already running in a worker thread."""

    def __init__(self, receive: Receive, send: Send) -> None:
        self._receive = receive
        self._send = send
        self._disconnected = False
        self._waiting: set[asyncio.Future[Any]] = set()

    async def _forward(self, operation: Callable[..., Awaitable[Any]], *args: Any) -> Any:
        if self._disconnected:
            raise _DisconnectedRequest()
        task = asyncio.ensure_future(operation(*args))
        self._waiting.add(task)
        try:
            return await task
        except asyncio.CancelledError:
            if self._disconnected:
                raise _DisconnectedRequest() from None
            raise
        finally:
            self._waiting.discard(task)

    async def receive(self) -> Message:
        try:
            return await self._forward(self._receive)
        except _DisconnectedRequest:
            return {"type": "http.disconnect"}

    async def send(self, message: Message) -> None:
        await self._forward(self._send, message)

    def disconnect(self) -> None:
        self._disconnected = True
        for task in self._waiting:
            task.cancel()


class _ModalRequestAdmission:
    """Keep durable requests serialized without blocking health and status reads."""

    def __init__(self, app: ASGIApp, max_pending: int) -> None:
        self.app = app
        self.durable = asyncio.Lock()
        self.pending = 0
        self.max_pending = max_pending
        self.running: set[asyncio.Task[None]] = set()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        if scope["method"] == "GET":
            path = scope["path"]
            if path in ("/api/health", "/api/connection", "/api/spend-summary"):
                await self.app(scope, receive, send)
                return
            job_id = path.removeprefix("/api/jobs/")
            receipt_id, separator, suffix = job_id.partition("/")
            if job_id != path and receipt_id and separator and suffix == "spend":
                await self.app(scope, receive, send)
                return
            is_job_read = path == "/api/jobs" or (job_id != path and job_id and "/" not in job_id)
            if self.pending and is_job_read:
                # GET normally also settles stale reservations. While another input owns
                # the write lane, serve the stored status without reconciling it.
                snapshot_scope = {**scope, "state": {**scope.get("state", {}), "read_only_job_status": True}}
                await self.app(snapshot_scope, receive, send)
                return

        if self.pending >= self.max_pending:
            # Leave Modal input slots free. This request never reaches an endpoint or reserves money.
            response = JSONResponse(
                {"detail": "The Modal controller is busy. Retry this request."}, status_code=429, headers={"Retry-After": "1", "X-Gaziyav-Controller": "busy"},
            )
            await response(scope, receive, send)
            return

        self.pending += 1
        try:
            await self.durable.acquire()
        except BaseException:
            self.pending -= 1
            raise
        transport = _RequestTransport(receive, send)
        task = asyncio.create_task(self._complete_request(scope, transport))
        self.running.add(task)
        task.add_done_callback(self.running.discard)
        try:
            await asyncio.shield(task)
        except asyncio.CancelledError:
            # Modal may cancel the outer ASGI input rather than deliver an HTTP disconnect.
            # The durable lane stays held until its thread-owned work has really returned.
            transport.disconnect()
            raise

    async def _complete_request(self, scope: Scope, transport: _RequestTransport) -> None:
        try:
            # ASGI returns after file streaming and FastAPI background tasks, including volume commits.
            await self.app(scope, transport.receive, transport.send)
        except _DisconnectedRequest:
            pass
        finally:
            self.durable.release()
            self.pending -= 1


def create_app(runtime: Runtime, *, controller_inputs: int = 1) -> FastAPI:
    app = FastAPI(title="Modal Studio", docs_url=None, redoc_url=None)
    if controller_inputs > 1:
        app.add_middleware(_ModalRequestAdmission, max_pending=controller_inputs // 2)
    app.state.runtime = runtime
    retention = ResultRetention(runtime.store, runtime.commit)

    def collect_results() -> None:
        try:
            retention.sweep()
        except Exception:
            # Disk or volume control-plane failures must not hide paid results.
            pass

    async def check_key(request: Request) -> None:
        if not runtime.auth_key:
            if runtime.mode == "modal":
                raise HTTPException(status_code=503, detail="STUDIO_KEY не настроен; API закрыт")
            return
        # Workspace credentials are accepted via request header only, never query strings.
        supplied = request.headers.get("x-studio-key") or ""
        if not accepts_editor_key(runtime.auth_key, supplied):
            raise HTTPException(status_code=401, detail="Неверный ключ доступа")

    def authorize_media_request(request: Request, *, canonical_rel: str, action: str) -> None:
        if not runtime.auth_key:
            if runtime.mode == "modal":
                raise HTTPException(status_code=503, detail="STUDIO_KEY не настроен; API закрыт")
            return
        header_key = request.headers.get("x-studio-key") or ""
        if header_key and accepts_editor_key(runtime.auth_key, header_key):
            return
        grant = request.query_params.get("grant") or ""
        if grant and runtime.media_grants.verify(runtime.auth_key, grant, rel=canonical_rel, action=action):
            return
        raise HTTPException(status_code=401, detail="Неверный ключ доступа")

    # ------------------------------------------------------------- meta
    @app.get("/api/health")
    async def health() -> Dict[str, Any]:
        return {
            "ok": True,
            "mode": runtime.mode,
            "version": runtime.version,
            "auth_required": runtime.mode == "modal" or bool(runtime.auth_key),
            "auth_configured": bool(runtime.auth_key),
            "time": time.time(),
        }

    @app.get("/api/connection", dependencies=[Depends(check_key)])
    async def connection() -> Dict[str, Any]:
        return {"ok": True, "version": runtime.version, "capabilities": JOB_CAPABILITIES}

    @app.get("/api/catalog", dependencies=[Depends(check_key)])
    def catalog() -> Dict[str, Any]:
        data = registry.public_catalog(runtime.missing_weights_gb)
        data["mode"] = runtime.mode
        data["auth_required"] = runtime.mode == "modal" or bool(runtime.auth_key)
        data["auth_configured"] = bool(runtime.auth_key)
        return data

    @app.post("/api/quote", dependencies=[Depends(check_key)])
    def quote(payload: JobRequest, input_seconds: Optional[float] = None) -> Dict[str, Any]:
        model = registry.get_model(payload.model_id)
        if not model or not registry.model_available(model):
            raise HTTPException(status_code=404, detail="Модель недоступна")
        if input_seconds is not None and (not math.isfinite(input_seconds) or input_seconds < 0):
            raise HTTPException(status_code=400, detail="Некорректная длительность")
        params = registry.normalize_params(model, payload.params)
        try:
            missing = runtime.missing_weights_gb(model, params) if runtime.missing_weights_gb else None
            plan = registry.execution_plan(model, params, input_seconds=input_seconds, cpu_download_gb=missing)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        _, cost_limit, _, _, _ = _job_budget(model, plan)
        return {
            "cost_usd": plan["cost_usd"],
            **({
                "tbdub_cpu_seconds": plan["tbdub_cpu_seconds"],
                "tbdub_cpu_usd": plan["tbdub_cpu_usd"],
                "tbdub_weight_download_seconds": plan["tbdub_weight_download_seconds"],
            } if model.get("task") == "tbdub" else {}),
            "cost_limit_usd": cost_limit,
            "estimated_seconds": plan["total_seconds"],
            "gpu": plan["gpu"],
            "capabilities": JOB_CAPABILITIES,
        }

    @app.get("/api/stats", dependencies=[Depends(check_key)])
    def stats(background: BackgroundTasks) -> Dict[str, Any]:
        background.add_task(collect_results)
        jobs = None
        try:
            with runtime.budget_lock:
                jobs = _sweep_jobs(runtime, runtime.store.budget_jobs(compact_finished=True))
        except Exception:  # noqa: BLE001
            pass
        result = runtime.store.stats(jobs)
        result["mode"] = runtime.mode
        try:
            usage = shutil.disk_usage(str(config.DATA_DIR))
            result["disk"] = {"total_gb": round(usage.total / 1e9, 1), "free_gb": round(usage.free / 1e9, 1)}
        except Exception:  # noqa: BLE001
            pass
        return result

    @app.get("/api/spend-summary", dependencies=[Depends(check_key)])
    def spend_summary() -> Dict[str, Any]:
        return {
            "spent_today_usd": runtime.store.spent_today(),
            "daily_cap_usd": config.DAILY_CAP_USD,
        }

    # ----------------------------------------------------------- uploads
    @app.post("/api/upload", dependencies=[Depends(check_key)])
    def upload(file: UploadFile = File(...)) -> Dict[str, Any]:
        config.ensure_dirs()
        suffix = Path(file.filename or "upload.bin").suffix.lower()
        if suffix not in {".png", ".jpg", ".jpeg", ".webp", ".mp4", ".mov", ".webm", ".wav", ".mp3", ".m4a", ".ogg"}:
            raise HTTPException(status_code=415, detail="Поддерживаются картинки, видео и аудио")
        limit = int(getattr(config, "MAX_UPLOAD_BYTES", MAX_UPLOAD) or MAX_UPLOAD)
        target = config.UPLOAD_DIR / f"{uuid.uuid4().hex}{suffix}"
        size = 0
        with open(target, "wb") as out:
            while True:
                chunk = file.file.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > limit:
                    out.close()
                    target.unlink(missing_ok=True)
                    raise HTTPException(status_code=413, detail=f"Файл больше {limit // (1024 * 1024)} МБ")
                out.write(chunk)
        if size == 0:
            target.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="Пустой файл")
        rel = f"uploads/{target.name}"
        descriptor = asset_descriptor(rel, target)
        if not _readable_media(descriptor):
            target.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail="Не удалось прочитать медиаданные файла")
        if runtime.commit:
            try:
                runtime.commit()
            except Exception as exc:
                target.unlink(missing_ok=True)
                raise HTTPException(status_code=503, detail="Modal не сохранил файл, повторите загрузку") from exc
        if hasattr(runtime.store, "register_asset"):
            asset_record = runtime.store.register_asset(rel, kind=str(descriptor.get("kind") or "file"), scope="upload")
            descriptor["asset_id"] = asset_record["asset_id"]
        return descriptor

    # -------------------------------------------------------------- files
    @app.post("/api/jobs/{job_id}/result-receipt", dependencies=[Depends(check_key)])
    def receive_results(job_id: str, payload: ResultReceiptRequest) -> Dict[str, Any]:
        job = runtime.store.get(job_id)
        if not job or job.get("result_retention_policy") != RESULT_POLICY:
            raise HTTPException(status_code=404, detail="Задача не поддерживает подтверждение доставки")
        if job.get("status") != "done":
            raise HTTPException(status_code=409, detail="Задача ещё не завершилась")
        try:
            return retention.acknowledge(job, [asset.model_dump() for asset in payload.outputs])
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    def _has_symlink_component(root: Path, rel_parts: tuple[str, ...]) -> bool:
        current = root
        for part in rel_parts:
            current = current / part
            if current.is_symlink():
                return True
        return False

    def _is_authorized_out_asset(job_id: str, canonical_rel: str) -> bool:
        job = runtime.store.get(job_id)
        if job is not None:
            outputs = job.get("outputs") or []
            if outputs:
                declared = {
                    normalize_media_rel(str(item.get("rel")))
                    for item in outputs
                    if isinstance(item, dict) and item.get("rel")
                }
                return canonical_rel in declared
            # Legacy jobs without an outputs array remain readable only if completed.
            return job.get("status") == "done"
        if hasattr(runtime.store, "get_asset_by_rel") and runtime.store.get_asset_by_rel(canonical_rel):
            return True
        return False

    def resolve_authorized_media(rel: str, reload_delay: float = 0) -> tuple[Path, str]:
        try:
            canonical_request = normalize_media_rel(rel)
            path, root_name, canonical_rel = resolve_media_rel(canonical_request)
        except ValueError:
            raise HTTPException(status_code=400, detail="Плохой путь") from None
        except PermissionError:
            raise HTTPException(status_code=403, detail="Доступ к файлу запрещён") from None

        req_parts = tuple(canonical_request.split("/"))
        canon_parts = tuple(canonical_rel.split("/"))
        approved_root = config.approved_media_roots()[root_name]

        # Check expiry first for job outputs (including symlink aliases inside out/).
        if root_name == "out" and len(canon_parts) >= 3 and retention.expired(canon_parts[1], runtime.store.get(canon_parts[1])):
            # An alias can resolve to an expired file, but only the job's own path can purge it.
            if req_parts[:2] == canon_parts[:2]:
                try:
                    retention.purge_expired(canon_parts[1])
                except Exception:
                    # Expiry still applies if disk cleanup or the volume commit must be retried.
                    pass
            raise HTTPException(
                status_code=410,
                detail="Срок хранения результата в Modal истёк",
                headers={"Cache-Control": "private, no-store"},
            )

        # Reject symlinks inside approved media roots for live reads (prevents cross-job/alias reads).
        if _has_symlink_component(approved_root, req_parts[1:]):
            raise HTTPException(status_code=403, detail="Доступ к файлу запрещён")

        if root_name == "uploads":
            if len(canon_parts) != 2:
                raise HTTPException(status_code=403, detail="Доступ к файлу запрещён")
        elif root_name == "voice-presets":
            if (
                len(canon_parts) != 3
                or voice_presets.get_preset(canon_parts[1]) is None
                or canon_parts[2] not in ("sample.m4a", "sample.wav")
            ):
                raise HTTPException(status_code=403, detail="Доступ к файлу запрещён")
        elif root_name == "out":
            if len(canon_parts) != 3:
                raise HTTPException(status_code=403, detail="Доступ к файлу запрещён")
            if not _is_authorized_out_asset(canon_parts[1], canonical_rel):
                raise HTTPException(status_code=404, detail="Файл не найден")
        else:
            raise HTTPException(status_code=403, detail="Доступ к файлу запрещён")

        if not path.exists() and runtime.on_file_missing:
            try:
                runtime.on_file_missing()
            except Exception:  # noqa: BLE001
                pass
            if reload_delay:
                time.sleep(reload_delay)
        if not path.is_file():
            if root_name == "out" and len(canon_parts) >= 3 and retention.expired(canon_parts[1], runtime.store.get(canon_parts[1])):
                raise HTTPException(
                    status_code=410,
                    detail="Срок хранения результата в Modal истёк",
                    headers={"Cache-Control": "private, no-store"},
                )
            raise HTTPException(status_code=404, detail="Файл не найден")
        return path, canonical_rel

    def _serve_authorized_media(path: Path, canonical_rel: str, *, as_download: bool) -> FileResponse:
        # Re-verify containment, regular-file kind, and expiry at open time (handles concurrent cleanup).
        try:
            st = path.stat()
            if not path.is_file() or st.st_size < 0:
                raise FileNotFoundError()
            with open(path, "rb"):
                pass
        except OSError:
            parts = canonical_rel.split("/")
            if len(parts) >= 3 and parts[0] == "out" and retention.expired(parts[1], runtime.store.get(parts[1])):
                raise HTTPException(
                    status_code=410,
                    detail="Срок хранения результата в Modal истёк",
                    headers={"Cache-Control": "private, no-store"},
                ) from None
            raise HTTPException(status_code=404, detail="Файл не найден") from None
        if as_download:
            media_type = "application/octet-stream"
        else:
            media_type = "audio/mp4" if path.suffix.lower() == ".m4a" else (mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        return FileResponse(path, media_type=media_type, filename=path.name, headers={"Cache-Control": "private, no-store"})

    @app.post("/api/media-grant", dependencies=[Depends(check_key)])
    def issue_media_grant(payload: Dict[str, Any]) -> Dict[str, Any]:
        rel = payload.get("rel")
        asset_id = payload.get("asset_id")
        if asset_id and not rel and hasattr(runtime.store, "get_asset"):
            record = runtime.store.get_asset(str(asset_id))
            if not record:
                raise HTTPException(status_code=404, detail="Файл не найден")
            rel = record.get("rel")
        if not isinstance(rel, str) or not rel.strip():
            raise HTTPException(status_code=400, detail="Не указан путь к файлу")
        action = str(payload.get("action") or "view")
        if action not in MEDIA_GRANT_ACTIONS:
            raise HTTPException(status_code=400, detail="Недопустимое действие доступа")
        raw_ttl = payload.get("ttl_seconds", DEFAULT_MEDIA_GRANT_TTL_SECONDS)
        if isinstance(raw_ttl, bool) or not isinstance(raw_ttl, (int, float)) or not math.isfinite(raw_ttl) or raw_ttl <= 0:
            raise HTTPException(status_code=400, detail="Некорректный срок действия доступа")
        _, canonical_rel = resolve_authorized_media(rel)
        prefix = "/api/download/" if action == "download" else "/api/files/"
        if not runtime.auth_key:
            return {
                "grant": None,
                "grant_id": None,
                "rel": canonical_rel,
                "action": action,
                "expires_at": None,
                "url": f"{prefix}{canonical_rel}",
            }
        issued = runtime.media_grants.issue(
            runtime.auth_key,
            rel=canonical_rel,
            action=action,
            ttl_seconds=int(raw_ttl),
        )
        return {
            **issued,
            "url": f"{prefix}{canonical_rel}?grant={issued['grant']}",
        }

    @app.post("/api/media-grant/revoke", dependencies=[Depends(check_key)])
    def revoke_media_grant(payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        body = payload or {}
        revoke_all = body.get("all") is True
        grant_id = body.get("grant_id")
        if not revoke_all and (not isinstance(grant_id, str) or not grant_id.strip()):
            raise HTTPException(status_code=400, detail="Укажите grant_id или all=true")
        runtime.media_grants.revoke(grant_id=str(grant_id).strip() if grant_id else None, revoke_all=revoke_all)
        return {"ok": True}

    @app.get("/api/files/{rel:path}")
    def files(rel: str, request: Request) -> FileResponse:
        try:
            _, _, canonical_rel = resolve_media_rel(rel)
        except (ValueError, PermissionError):
            # Still enforce auth before disclosing path authorization state.
            authorize_media_request(request, canonical_rel="", action="view")
            canonical_rel = ""
        else:
            authorize_media_request(request, canonical_rel=canonical_rel, action="view")
        path, canonical_rel = resolve_authorized_media(rel, reload_delay=0.2)
        return _serve_authorized_media(path, canonical_rel, as_download=False)

    @app.get("/api/download/{rel:path}")
    def download(rel: str, request: Request) -> FileResponse:
        try:
            _, _, canonical_rel = resolve_media_rel(rel)
        except (ValueError, PermissionError):
            authorize_media_request(request, canonical_rel="", action="download")
            canonical_rel = ""
        else:
            authorize_media_request(request, canonical_rel=canonical_rel, action="download")
        path, canonical_rel = resolve_authorized_media(rel)
        return _serve_authorized_media(path, canonical_rel, as_download=True)

    @app.get("/api/assets/{asset_id}")
    def get_asset(asset_id: str, request: Request) -> FileResponse:
        record = runtime.store.get_asset(asset_id) if hasattr(runtime.store, "get_asset") else None
        if not record or not record.get("rel"):
            authorize_media_request(request, canonical_rel="", action="view")
            raise HTTPException(status_code=404, detail="Файл не найден")
        rel = str(record["rel"])
        authorize_media_request(request, canonical_rel=normalize_media_rel(rel), action="view")
        path, canonical_rel = resolve_authorized_media(rel, reload_delay=0.2)
        return _serve_authorized_media(path, canonical_rel, as_download=False)

    @app.get("/api/assets/{asset_id}/download")
    def download_asset(asset_id: str, request: Request) -> FileResponse:
        record = runtime.store.get_asset(asset_id) if hasattr(runtime.store, "get_asset") else None
        if not record or not record.get("rel"):
            authorize_media_request(request, canonical_rel="", action="download")
            raise HTTPException(status_code=404, detail="Файл не найден")
        rel = str(record["rel"])
        authorize_media_request(request, canonical_rel=normalize_media_rel(rel), action="download")
        path, canonical_rel = resolve_authorized_media(rel)
        return _serve_authorized_media(path, canonical_rel, as_download=True)

    # -------------------------------------------------- synthetic voice library
    @app.get("/api/voice-presets", dependencies=[Depends(check_key)])
    def voice_preset_library(
        language: Optional[str] = None,
        gender: Optional[str] = None,
        age: Optional[str] = None,
        timbre: Optional[str] = None,
        delivery: Optional[str] = None,
        offset: int = Query(default=0, ge=0),
        limit: int = Query(default=40, ge=1, le=100),
    ) -> Dict[str, Any]:
        return voice_presets.list_presets(
            language=language,
            gender=gender,
            age=age,
            timbre=timbre,
            delivery=delivery,
            offset=offset,
            limit=limit,
        )

    @app.get("/api/voice-presets/{preset_id}", dependencies=[Depends(check_key)])
    def voice_preset_info(preset_id: str) -> Dict[str, Any]:
        preset = voice_presets.get_preset(preset_id)
        if not preset:
            raise HTTPException(status_code=404, detail="Unknown synthetic VoiceDesign preset")
        if voice_presets.find_sample(preset_id) is None:
            # Bundled samples ship inside the image: copy the one file instead of
            # buying a GPU synthesis for a sample we already have.
            if voice_presets.seed_sample(preset_id) is not None:
                _commit(runtime)
            if voice_presets.find_sample(preset_id) is None and runtime.on_file_missing:
                runtime.on_file_missing()
        return voice_presets.descriptor(preset)

    @app.post("/api/voice-presets/{preset_id}/sample", dependencies=[Depends(check_key)])
    def voice_preset_sample(preset_id: str) -> Dict[str, Any]:
        preset = voice_presets.get_preset(preset_id)
        if not preset:
            raise HTTPException(status_code=404, detail="Unknown synthetic VoiceDesign preset")
        if voice_presets.find_sample(preset_id) is None:
            # First try the packaged bundle (English/Russian, 240 presets), then
            # only synthesize the remaining 960 descriptions on the GPU.
            if voice_presets.seed_sample(preset_id) is not None:
                _commit(runtime)
        found = voice_presets.find_sample(preset_id)
        if found:
            path, rel = found
            return {"preset": voice_presets.descriptor(preset), "cached": True, "job": None, "sample": asset_descriptor(rel, path)}
        for existing in runtime.store.list(100):
            meta = existing.get("meta") or {}
            if (
                existing.get("status") in ("queued", "running")
                and meta.get("voice_preset_sample")
                and meta.get("voice_preset_id") == preset_id
            ):
                return {"preset": preset, "cached": False, "job": existing, "sample": None, "deduplicated": True}
        job = _submit_job(
            JobRequest(
                model_id="qwen3-tts",
                params={
                    "tts_mode": "design",
                    "tts_text": preset["sample_text"],
                    "tts_language": preset["language_name"],
                    "tts_instruct": preset["instruct"],
                },
                meta={"idempotencyKey": f"voice-preset:{preset_id}"},
            ),
            trusted_meta={"voice_preset_sample": True, "voice_preset_id": preset_id},
        )
        return {"preset": preset, "cached": False, "job": job, "sample": None}

    # --------------------------------------------------------------- jobs
    def _submit_job(payload: JobRequest, trusted_meta: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        model = registry.get_model(payload.model_id)
        if not model:
            raise HTTPException(status_code=404, detail="Неизвестная модель")
        if not registry.model_available(model):
            raise HTTPException(status_code=409, detail="Модель скрыта: запуск не подтверждён на реальной GPU")

        idempotency_key = _idempotency_key(payload)

        if model.get("task") in ("h3_video", "h3_extend", "h3_reference"):
            for key in ("resolution", "resolution_max"):
                requested = payload.params.get(key)
                if requested is not None and str(requested).lower() not in ("480p", "720p"):
                    raise HTTPException(status_code=400, detail="MiniMax video поддерживает только экономные режимы 480p и 720p")
        enabled_modes = registry.allowed_modes(model)
        if enabled_modes and str(payload.params.get("tts_mode") or "preset") not in enabled_modes:
            raise HTTPException(status_code=409, detail="Этот режим модели не поддерживается backend-адаптером")

        for spec in registry.resolved_params(model):
            key = spec["key"]
            if key not in payload.params or spec.get("type") not in ("int", "float", "seed"):
                continue
            try:
                number = float(payload.params[key])
            except (TypeError, ValueError, OverflowError):
                number = math.nan
            if not math.isfinite(number):
                raise HTTPException(status_code=400, detail=f"Поле «{spec.get('label', key)}» должно быть числом")
        params = registry.normalize_params(model, payload.params)
        for spec in registry.resolved_params(model):
            limit = spec.get("max_length")
            if limit and len(str(params.get(spec["key"]) or "")) > int(limit):
                raise HTTPException(status_code=400, detail=f"Поле «{spec.get('label', spec['key'])}» длиннее {limit} символов")
        if model.get("task") == "tbdub":
            expected_steps = 2 if model.get("id") == "tbdub-student" else 30
            raw_steps = payload.params.get("lipsync_steps")
            try:
                invalid_steps = raw_steps is not None and float(raw_steps) != expected_steps
            except (TypeError, ValueError):
                invalid_steps = True
            if invalid_steps:
                raise HTTPException(status_code=400, detail=f"TBDub поддерживает только официальные {expected_steps} шага для этого режима")
        inputs: Dict[str, List[Dict[str, Any]]] = {}
        input_identities: Dict[str, List[Dict[str, Any]]] = {}
        input_seconds = 0.0
        for slot, items in (payload.inputs or {}).items():
            rules = (model.get("inputs") or {})
            if slot not in rules:
                raise HTTPException(status_code=400, detail=f"У модели нет входа «{slot}»")
            maximum = int(rules[slot].get("max", 1))
            if len(items or []) > maximum:
                raise HTTPException(status_code=400, detail=f"Для «{slot}» можно не больше {maximum} файлов")
            checked = []
            identities = []
            for item in items or []:
                rel = str(item.get("rel") or "")
                try:
                    path, _, canonical_rel = resolve_media_rel(rel)
                except (ValueError, PermissionError):
                    raise HTTPException(status_code=400, detail="Плохой путь к файлу") from None
                for _attempt in range(3):
                    if path.is_file() or not runtime.on_file_missing:
                        break
                    try:
                        runtime.on_file_missing()
                    except Exception:  # noqa: BLE001
                        pass
                    if path.is_file():
                        break
                    time.sleep(0.25)
                if not path.is_file():
                    raise HTTPException(status_code=400, detail=f"Файл не найден: {rel}")
                descriptor = asset_descriptor(canonical_rel, path)
                required_kind = MEDIA_INPUT_KINDS.get(slot)
                if required_kind and descriptor["kind"] != required_kind:
                    raise HTTPException(status_code=400, detail=f"Для «{slot}» нужен {required_kind}")
                if not _readable_media(descriptor):
                    raise HTTPException(status_code=400, detail=f"Не удалось прочитать медиаданные «{slot}»; файл не запущен")
                duration_limit = float((model.get("max_input_seconds") or {}).get(slot) or 0)
                if duration_limit:
                    try:
                        duration = float(descriptor.get("duration") or 0)
                    except (TypeError, ValueError):
                        duration = 0.0
                    if not math.isfinite(duration) or duration <= 0:
                        raise HTTPException(status_code=400, detail=f"Не удалось определить длительность «{slot}»; файл не запущен")
                    if duration > duration_limit:
                        raise HTTPException(status_code=400, detail=f"Длительность «{slot}» больше безопасного лимита {duration_limit:g} с")
                    input_seconds = max(input_seconds, duration)
                transport = {"rel": canonical_rel, "kind": descriptor["kind"], "name": descriptor["name"]}
                if model.get("task") == "tbdub" and slot == "video" and descriptor.get("duration"):
                    transport["duration"] = descriptor["duration"]
                checked.append(transport)
                identities.append({"rel": canonical_rel, "sha256": file_sha256(path)})
            inputs[slot] = checked
            input_identities[slot] = identities

        missing = registry.missing_inputs(model, inputs)
        if missing:
            labels = registry.requirements_text()
            names = ", ".join(labels.get(m, m) for m in missing)
            raise HTTPException(status_code=400, detail=f"Не хватает входа: {names}")

        if model.get("task") == "h3_reference":
            refs = sum(len(inputs.get(slot) or []) for slot in ("ref_images", "ref_videos", "ref_audios"))
            if refs == 0:
                raise HTTPException(status_code=400, detail="Добавь хотя бы один референс: фото, видео или аудио")
            if not (inputs.get("ref_images") or inputs.get("ref_videos")) and (inputs.get("ref_audios") or []):
                raise HTTPException(status_code=400, detail="Аудио-референс должен идти вместе с фото или видео")
        if model.get("task") == "tts":
            if not str(params.get("tts_text") or "").strip():
                raise HTTPException(status_code=400, detail="Пустой текст для озвучки")
            if params.get("tts_mode") == "clone" and not (inputs.get("audio") or []):
                raise HTTPException(status_code=400, detail="Для клонирования нужен аудиореференс")
        elif "prompt" in {spec["key"] for spec in registry.resolved_params(model)} and not str(params.get("prompt") or "").strip():
            raise HTTPException(status_code=400, detail="Пустой промпт")

        canonical_params = _canonical_params_for_digest(model, payload.params, params)
        idempotency_digest = ""
        if idempotency_key:
            idempotency_digest = _idempotency_payload_digest(
                runtime,
                model["id"],
                canonical_params,
                input_identities,
            )
            # Check deduplication/collision before running new-job budget checks so
            # genuine retries attach even if caps tightened after initial acceptance.
            with runtime.budget_lock:
                existing = runtime.store.get_by_idempotency(idempotency_key, model["id"])
                held = _deduplicated_job(runtime, existing)
                if held:
                    if not _matches_idempotency_digest(
                        runtime,
                        held,
                        idempotency_digest,
                        model["id"],
                        canonical_params,
                        input_identities,
                        payload.approved_max_usd,
                    ):
                        raise HTTPException(
                            status_code=409,
                            detail={
                                "code": "idempotency_key_conflict",
                                "message": "Ключ идемпотентности уже использован для другого запроса.",
                            },
                        )
                    return {**held, "deduplicated": True}

        try:
            missing_gb = runtime.missing_weights_gb(model, params) if runtime.missing_weights_gb else None
            plan = registry.execution_plan(model, params, input_seconds=input_seconds or None, cpu_download_gb=missing_gb)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        gpu = str(plan["gpu"])
        estimate, cost_limit, gpu_budget, prep_seconds, timeout_seconds = _job_budget(model, plan)

        verification = model.get("verification", "unverified")
        if params.get("tts_mode") in (model.get("adapter_modes") or []):
            verification = "adapter-unverified"
        safe_meta = {key: value for key, value in (payload.meta or {}).items() if not str(key).startswith("voice_preset_")}
        if trusted_meta:
            safe_meta.update(trusted_meta)
        job_id = new_id()
        job = {
            "id": job_id,
            "model_id": model["id"],
            "model_title": model["title"],
            "kind": model["kind"],
            "task": model["task"],
            "gpu": gpu,
            "gpu_selection": "automatic_full_cost",
            "verification": verification,
            "params": params,
            "inputs": inputs,
            "status": "queued",
            "stage": "TBDub CPU · queued" if model.get("task") == "tbdub" else "Queued on Modal",
            "progress": 0.0,
            "created_at": now(),
            "started_at": None,
            "finished_at": None,
            "gpu_seconds": 0.0,
            "cost_usd": 0.0,
            "cost_estimate": estimate,
            "cost_limit_usd": cost_limit,
            "gpu_cost_limit_usd": gpu_budget,
            "prepare_weights": bool(prep_seconds) and model.get("task") != "tbdub",
            "weight_prep_budget_seconds": 0 if model.get("task") == "tbdub" else prep_seconds,
            **({"tbdub_cpu_budget_seconds": prep_seconds, "tbdub_cpu_idle_allowance_seconds": config.TBDUB_CPU_IDLE_SECONDS} if model.get("task") == "tbdub" else {}),
            "result_retention_policy": RESULT_POLICY,
            "estimated_seconds": plan["total_seconds"],
            "cost_breakdown": {
                key: plan[key]
                for key in ("startup_seconds", "download_seconds", "load_seconds", "generation_seconds", "total_seconds", "tbdub_cpu_seconds", "tbdub_cpu_usd")
            },
            "timeout_seconds": timeout_seconds,
            "modal_function_call_id": None,
            "dispatch_fenced": True,
            "outputs": [],
            "error": None,
            "cancel_requested": False,
            "meta": safe_meta,
        }
        if payload.approved_max_usd is not None:
            job["approved_max_usd"] = payload.approved_max_usd
        if idempotency_key:
            job["idempotency_key"] = idempotency_key
            job["idempotency_digest"] = idempotency_digest
        with runtime.budget_lock:
            cap = config.DAILY_CAP_USD
            existing = runtime.store.get_by_idempotency(idempotency_key, model["id"]) if idempotency_key else None
            held = _deduplicated_job(runtime, existing)
            if held:
                if not _matches_idempotency_digest(
                    runtime,
                    held,
                    idempotency_digest,
                    model["id"],
                    canonical_params,
                    input_identities,
                    payload.approved_max_usd,
                ):
                    raise HTTPException(
                        status_code=409,
                        detail={
                            "code": "idempotency_key_conflict",
                            "message": "Ключ идемпотентности уже использован для другого запроса.",
                        },
                    )
                return {**held, "deduplicated": True}
            if payload.approved_max_usd is not None and cost_limit > payload.approved_max_usd:
                raise HTTPException(status_code=409, detail={
                    "code": "approved_max_usd_exceeded",
                    "approved_max_usd": payload.approved_max_usd,
                    "cost_limit_usd": cost_limit,
                    "cost_usd": plan["cost_usd"],
                })
            committed = (
                runtime.store.committed_today()
                if hasattr(runtime.store, "committed_today")
                else runtime.store.spent_today()
            )
            cap_dec = Decimal(str(cap))
            limit_dec = Decimal(str(cost_limit))
            if cap_dec > 0 and Decimal(str(committed)) + limit_dec > cap_dec:
                # Forget reservations of jobs whose worker is long dead before
                # telling the user the daily cap is reached.
                try:
                    _sweep_jobs(runtime, runtime.store.budget_jobs(compact_finished=True))
                except Exception:  # noqa: BLE001
                    pass
                committed = (
                    runtime.store.committed_today()
                    if hasattr(runtime.store, "committed_today")
                    else runtime.store.spent_today()
                )
            if cap_dec > 0 and Decimal(str(committed)) + limit_dec > cap_dec:
                raise HTTPException(
                    status_code=429,
                    detail=f"Дневной лимит ${cap:.2f} будет превышен с учётом активных задач (${committed:.2f} зарезервировано).",
                )
            if idempotency_key:
                job_id = retry_job_id(model["id"], idempotency_key, existing["id"] if existing else "")
                job["id"] = job_id
                if not runtime.store.put(job, if_absent=True):
                    current = runtime.store.get(job_id)
                    if current:
                        if not _matches_idempotency_digest(
                            runtime,
                            current,
                            idempotency_digest,
                            model["id"],
                            canonical_params,
                            input_identities,
                            payload.approved_max_usd,
                        ):
                            raise HTTPException(
                                status_code=409,
                                detail={
                                    "code": "idempotency_key_conflict",
                                    "message": "Ключ идемпотентности уже использован для другого запроса.",
                                },
                            )
                        return {**current, "deduplicated": True}
                    raise HTTPException(status_code=503, detail="Не удалось проверить сохранённый запуск задачи")
            else:
                runtime.store.put(job)
            if not runtime.store.claim_dispatch(job_id):
                return runtime.store.get(job_id) or job
            try:
                function_call_id = runtime.spawn(job_id)
                if runtime.mode == "modal" and not function_call_id:
                    raise RuntimeError("Modal не вернул Function Call ID")
                if function_call_id:
                    runtime.store.update(job_id, modal_function_call_id=str(function_call_id))
            except SpawnRejected as exc:
                # The worker was never created, so no remote call exists and
                # no GPU can start billing for this job.
                runtime.store.update(
                    job_id,
                    status="error",
                    error=f"Не удалось запустить задачу: {exc}",
                    finished_at=now(),
                )
                raise HTTPException(status_code=500, detail="Не удалось запустить задачу")
            except Exception as exc:  # noqa: BLE001
                # The remote call may exist even though its id is unknown: the
                # job must not become "error", because a retry with the same
                # idempotency key would buy a second GPU run. It stays open
                # until the worker stops itself.
                runtime.store.update(
                    job_id,
                    status="submit_unknown",
                    stage="Запуск не подтверждён",
                    submit_error=f"Не удалось подтвердить запуск задачи: {exc}"[:500],
                )
                return runtime.store.get(job_id) or job
            return runtime.store.get(job_id) or job

    @app.post("/api/jobs", dependencies=[Depends(check_key)])
    def create_job(payload: JobRequest, background: BackgroundTasks) -> Dict[str, Any]:
        job = _submit_job(payload)
        # An unrelated storage sweep must never delay dispatch or the accepted job ID.
        background.add_task(collect_results)
        return job

    @app.get("/api/jobs", dependencies=[Depends(check_key)])
    def list_jobs(request: Request, limit: int = Query(default=20, ge=1, le=100)) -> Dict[str, Any]:
        jobs = runtime.store.list(limit)
        return {"jobs": jobs if getattr(request.state, "read_only_job_status", False) else _sweep_jobs(runtime, jobs)}

    @app.get("/api/jobs/{job_id}", dependencies=[Depends(check_key)])
    def get_job(job_id: str, request: Request) -> Dict[str, Any]:
        job = runtime.store.get(job_id)
        if not getattr(request.state, "read_only_job_status", False):
            job = _sweep_job(runtime, job)
        if not job:
            raise HTTPException(status_code=404, detail="Задача не найдена")
        return job

    @app.get("/api/jobs/{job_id}/spend", dependencies=[Depends(check_key)])
    def get_job_spend(job_id: str) -> Dict[str, Any]:
        # This endpoint can run while the write lane is busy. Never sweep an active row here.
        job = runtime.store.get(job_id)
        if not job or job.get("id") != job_id or job.get("status") not in TERMINAL_STATUSES or not job.get("finished_at"):
            return {"receipt": None}
        cost = job.get("cost_usd")
        if cost is None or (cost == 0 and job["status"] == "error"):
            # An early error may retain the initial zero with no settlement.
            cost = runtime.store.recorded_cost(job_id)
        if type(cost) not in (float, int) or not math.isfinite(cost) or cost < 0:
            return {"receipt": None}
        return {"receipt": {"id": job_id, "kind": job.get("kind"), "status": job["status"],
                            "finished_at": job["finished_at"], "cost_usd": cost}}

    @app.post("/api/jobs/{job_id}/cancel", dependencies=[Depends(check_key)])
    def cancel_job(job_id: str) -> Dict[str, Any]:
        with runtime.budget_lock:
            job = runtime.store.get(job_id)
            if not job:
                raise HTTPException(status_code=404, detail="Задача не найдена")
            if job["status"] in TERMINAL_STATUSES:
                return job
            if runtime.mode == "modal" and not runtime.cancel:
                raise HTTPException(status_code=503, detail="Отмена недоступна: backend не умеет останавливать Function Call")
            current = runtime.store.update(job_id, cancel_requested=True, stage="Отмена…") or job
            if not current.get("modal_function_call_id") and (
                runtime.mode != "modal" or (current.get("dispatch_fenced") and runtime.store.claim_dispatch(job_id))
            ):
                confirmed = True
            else:
                current, confirmed, error = _cancel_remote_call(runtime, current)
                if error is not None:
                    runtime.store.update(job_id, stage="Отмена не подтверждена", error=str(error)[:500])
                    raise HTTPException(status_code=502, detail="Modal не подтвердил отмену; повторите запрос")
            if current.get("status") in TERMINAL_STATUSES:
                return current
            if confirmed:
                return _settle_stopped_job(runtime, current)
            # The Function Call id is unknown, so the remote run may still be
            # alive and billing. The job stays open as "cancel_requested":
            # the worker stops itself, and the client keeps the job id.
            runtime.store.update(
                job_id,
                cancel_requested=True,
                status="cancel_requested",
                stage="Отмена запрошена",
                error=None,
            )
            return runtime.store.get(job_id) or job

    @app.post("/api/daily-cap", dependencies=[Depends(check_key)])
    def set_daily_cap(payload: Dict[str, Any]) -> Dict[str, Any]:
        value = _parse_daily_cap_request(payload)
        with runtime.budget_lock:
            runtime.store.set_daily_cap(value)
        return runtime.store.stats()

    # -------------------------------------------------------------- static
    @app.get("/api/storage", dependencies=[Depends(check_key)])
    def storage() -> Dict[str, Any]:
        from . import downloads

        return downloads.storage_report()

    @app.exception_handler(HTTPException)
    async def http_error(_request: Request, exc: HTTPException) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail}, headers=exc.headers)

    if config.WEB_DIR.exists():
        app.mount("/", StaticFiles(directory=str(config.WEB_DIR), html=True), name="web")
    return app
