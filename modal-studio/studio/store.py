"""Job store + asset helpers (no Modal / GPU imports)."""

from __future__ import annotations

import datetime
from decimal import Decimal, InvalidOperation
import hashlib
import json
import math
import mimetypes
import os
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import config

MAX_DAILY_CAP_CENTS = 100_000_000


def validate_daily_cap_usd(value: Any) -> Tuple[float, int, bool]:
    """Validate a strict USD daily limit with exact cent precision.

    Returns ``(usd, cents, unlimited)`` where ``0`` is only accepted as a
    deliberate numeric zero (never a boolean, string, or underflowing value).
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("daily_cap_usd must be a finite non-negative number")
    if not math.isfinite(value):
        raise ValueError("daily_cap_usd must be finite")
    if value < 0 or (value == 0 and math.copysign(1.0, float(value)) < 0):
        raise ValueError("daily_cap_usd must be non-negative")
    try:
        dec = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError("daily_cap_usd is invalid") from exc
    if dec == 0:
        return 0.0, 0, True
    if dec < Decimal("0.01"):
        raise ValueError("daily_cap_usd cannot be a fractional cent below $0.01")
    cents_dec = dec * 100
    if cents_dec != cents_dec.to_integral_value():
        raise ValueError("daily_cap_usd cannot contain fractional cents")
    cents = int(cents_dec)
    if cents > MAX_DAILY_CAP_CENTS:
        raise ValueError("daily_cap_usd exceeds the supported maximum")
    return cents / 100.0, cents, False


def daily_cap_metadata(cap_usd: float) -> Dict[str, Any]:
    """Return effective cap fields including integer cents and explicit unlimited flag."""
    try:
        usd, cents, unlimited = validate_daily_cap_usd(cap_usd)
    except ValueError:
        usd = float(cap_usd) if isinstance(cap_usd, (int, float)) and not isinstance(cap_usd, bool) and math.isfinite(cap_usd) and cap_usd >= 0 else 0.0
        cents = int(round(usd * 100))
        unlimited = usd == 0.0
    return {
        "daily_cap_usd": usd,
        "daily_cap_cents": cents,
        "daily_cap_unlimited": unlimited,
    }


TERMINAL_STATUSES = {"done", "error", "canceled"}
# Non-terminal states that still own a budget reservation. A retry with the
# same idempotency key must return such a job instead of buying a second run.
ACTIVE_STATUSES = ("queued", "running", "cancel_requested", "submit_unknown")
# ffmpeg's volumedetect reports about -91 dB for a digital-silent track.
SILENCE_DB = -90.0


def _is_today(timestamp: Any, today: Any) -> bool:
    if not timestamp:
        return False
    try:
        return datetime.datetime.fromtimestamp(float(timestamp), datetime.timezone.utc).date() == today
    except (TypeError, ValueError, OSError):
        return False


def actual_spend_today(jobs: List[Dict[str, Any]]) -> float:
    today = datetime.datetime.now(datetime.timezone.utc).date()
    return round(
        sum(
            float(job.get("cost_usd") or 0)
            for job in jobs
            if job.get("status") in TERMINAL_STATUSES and _is_today(job.get("finished_at"), today)
        ),
        4,
    )


def committed_spend_today(jobs: List[Dict[str, Any]]) -> float:
    """Actual terminal spend plus worst-case reservations for active jobs."""
    today = datetime.datetime.now(datetime.timezone.utc).date()
    total = 0.0
    for job in jobs:
        if job.get("status") in TERMINAL_STATUSES:
            if _is_today(job.get("finished_at"), today):
                # A finished job reserves nothing extra: the daily cap counts
                # what was really spent.
                total += float(job.get("cost_usd") or 0)
        elif job.get("status") in ACTIVE_STATUSES:
            total += float(job.get("cost_limit_usd") or job.get("cost_estimate") or 0)
    return round(total, 4)


def _utc_day() -> str:
    return datetime.datetime.now(datetime.timezone.utc).date().isoformat()


def retry_job_id(model_id: str, key: str, previous_id: str = "") -> str:
    """Give concurrent submissions for the same retry generation one job id."""
    return hashlib.sha256(json.dumps([model_id, key, previous_id]).encode()).hexdigest()


# --------------------------------------------------------------------- store


class MemoryStore:
    """Thread-safe in-process store used by `python dev.py`."""

    def __init__(self) -> None:
        self._data: Dict[str, Dict[str, Any]] = {}
        self._index: List[str] = []
        self._idempotency: Dict[tuple[str, str], str] = {}
        self._lock = threading.Lock()
        # Job ids whose cost is already in the ledger: a job is billed once.
        self._billed: set[str] = set()
        self._tbdub_handoffs: Dict[str, str] = {}
        self._dispatches: set[str] = set()
        self._result_receipts: Dict[str, Dict[str, Any]] = {}
        self._result_sweep_cursor = ""
        self._assets: Dict[str, Dict[str, Any]] = {}
        self._assets_by_rel: Dict[str, str] = {}

    def register_asset(self, rel: str, *, kind: str, scope: str, job_id: Optional[str] = None, asset_id: Optional[str] = None) -> Dict[str, Any]:
        with self._lock:
            existing_id = self._assets_by_rel.get(rel)
            if existing_id and existing_id in self._assets:
                return dict(self._assets[existing_id])
            aid = asset_id or new_id("ast_")
            record = {
                "asset_id": aid,
                "rel": rel,
                "kind": kind,
                "scope": scope,
                "job_id": job_id,
                "created_at": now(),
            }
            self._assets[aid] = record
            self._assets_by_rel[rel] = aid
            return dict(record)

    def get_asset(self, asset_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            row = self._assets.get(asset_id)
            return dict(row) if row else None

    def get_asset_by_rel(self, rel: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            aid = self._assets_by_rel.get(rel)
            row = self._assets.get(aid) if aid else None
            return dict(row) if row else None

    def get_result_sweep_cursor(self) -> str:
        with self._lock:
            return self._result_sweep_cursor

    def set_result_sweep_cursor(self, job_id: str) -> None:
        with self._lock:
            self._result_sweep_cursor = job_id

    def get_result_receipt(self, job_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            return self._result_receipts.get(job_id)

    def record_result_receipt(self, job_id: str, receipt: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            return self._result_receipts.setdefault(job_id, receipt)

    def put(self, job: Dict[str, Any], *, if_absent: bool = False) -> bool:
        with self._lock:
            is_new = job["id"] not in self._data
            if if_absent and not is_new:
                return False
            self._data[job["id"]] = dict(job)
            if is_new:
                self._index.insert(0, job["id"])
                del self._index[200:]
                key = str(job.get("idempotency_key") or "")
                if key:
                    self._idempotency[(str(job.get("model_id") or ""), key)] = job["id"]
            return True

    def get_by_idempotency(self, key: str, model_id: str = "") -> Optional[Dict[str, Any]]:
        with self._lock:
            job_id = self._idempotency.get((model_id, key))
            job = self._data.get(job_id) if job_id else None
            return dict(job) if job else None

    def get(self, job_id: str, *, worker_limits: bool = False) -> Optional[Dict[str, Any]]:
        with self._lock:
            job = self._data.get(job_id)
            return self._with_gpu_call(job) if job else None

    @staticmethod
    def _with_gpu_call(job: Dict[str, Any]) -> Dict[str, Any]:
        copy = dict(job)
        if copy.get("tbdub_gpu_call_id"):
            copy["modal_function_call_id"] = copy["tbdub_gpu_call_id"]
        return copy

    def update(self, job_id: str, *, return_job: bool = True, **fields: Any) -> Optional[Dict[str, Any]]:
        with self._lock:
            job = self._data.get(job_id)
            if not job:
                return None
            job.update(fields)
            self._data[job_id] = job
            return self._with_gpu_call(job) if return_job else None

    def claim_dispatch(self, job_id: str) -> bool:
        with self._lock:
            if job_id in self._dispatches:
                return False
            self._dispatches.add(job_id)
            return True

    def claim_tbdub_handoff(self, job_id: str, owner: str) -> bool:
        with self._lock:
            if job_id in self._tbdub_handoffs:
                return False
            self._tbdub_handoffs[job_id] = owner
            return True

    def tbdub_handoff_owner(self, job_id: str) -> Optional[str]:
        with self._lock:
            return self._tbdub_handoffs.get(job_id)

    def list(self, limit: int = 20) -> List[Dict[str, Any]]:
        with self._lock:
            ids = self._index[:limit]
            return [dict(self._data[i]) for i in ids if i in self._data]

    def budget_jobs(self, *, compact_finished: bool = False) -> List[Dict[str, Any]]:
        with self._lock:
            return [self._with_gpu_call(job) for job in self._data.values()]

    def record_cost(self, job_id: str, seconds: float, usd: float, ok: bool = True) -> bool:
        """Bill a job once. The job row keeps the cost, so the ledger is the row."""
        with self._lock:
            if job_id in self._billed:
                return False
            self._billed.add(job_id)
            return True

    def recorded_cost(self, job_id: str) -> Optional[float]:
        with self._lock:
            return self._data.get(job_id, {}).get("cost_usd") if job_id in self._billed else None

    def stats(self, jobs: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        if jobs is None:
            with self._lock:
                jobs = list(self._data.values())
        done = [j for j in jobs if j.get("status") == "done"]
        return {
            "jobs": len(jobs),
            "done": len(done),
            "gpu_seconds": round(sum(float(j.get("gpu_seconds") or 0) for j in jobs), 1),
            "spent_usd": round(sum(float(j.get("cost_usd") or 0) for j in jobs if j.get("status") in TERMINAL_STATUSES), 4),
            "spent_today_usd": actual_spend_today(jobs),
            "committed_today_usd": committed_spend_today(jobs),
            **daily_cap_metadata(config.DAILY_CAP_USD),
        }

    def spent_today(self) -> float:
        with self._lock:
            jobs = list(self._data.values())
        return actual_spend_today(jobs)

    def committed_today(self) -> float:
        with self._lock:
            jobs = list(self._data.values())
        return committed_spend_today(jobs)

    def set_daily_cap(self, value: float) -> None:
        usd, _, _ = validate_daily_cap_usd(value)
        config.DAILY_CAP_USD = usd


class DictStore:
    """Thin wrapper over a Modal Dict with a small index for listing.

    The web container and the GPU workers are different processes, so a plain
    read-modify-write of one job row lets a late worker write erase a cancel
    flag, a Function Call id, a terminal status or the billed cost. The
    money-critical fields therefore live in their own Dict keys, and the cost
    ledger keeps one record per job id so a job can never be billed twice.
    """

    INDEX_KEY = "__index__"
    DAY_INDEX_KEY = "__day_index__"
    STATS_KEY = "__stats__"
    IDEMPOTENCY_KEY = "__idempotency__"
    IDEMPOTENCY_PREFIX = "__idempotency_v2__:"
    # One key per billed job: the ledger is keyed by the job id, so a job can
    # never be billed twice (the worker and the sweeper may both close it).
    BILLED_PREFIX = "__billed__:"
    ASSET_PREFIX = "__asset__:"
    ASSET_REL_PREFIX = "__asset_rel__:"
    # A short lived lock that serialises the aggregate update between the
    # GPU worker containers. Without it two workers that finish at the same
    # moment overwrite each other's contribution.
    STATS_LOCK_KEY = "__stats_lock__:aggregate"
    STATS_RECEIPT_SECONDS = 8 * 24 * 60 * 60
    STATS_LOCK_TTL = 30.0
    STATS_LOCK_WAIT = 15.0

    STATUS_SUFFIX = ":status"
    DISPATCH_SUFFIX = ":dispatch"
    RESULT_RECEIPT_SUFFIX = ":result_receipt"
    RESULT_SWEEP_CURSOR = "__result_sweep_cursor__"
    TERMINAL_SUFFIX = ":terminal"
    CANCEL_SUFFIX = ":cancel"
    CALL_SUFFIX = ":call"
    TBDUB_GPU_CALL_SUFFIX = ":tbdub_gpu_call"
    TBDUB_HANDOFF_SUFFIX = ":tbdub_handoff"
    COST_SUFFIX = ":cost"
    LIMITS_SUFFIX = ":limits"

    # Field -> own Dict key. Everything else stays in the job row.
    FIELD_SUFFIX = {
        "status": STATUS_SUFFIX,
        "cancel_requested": CANCEL_SUFFIX,
        "modal_function_call_id": CALL_SUFFIX,
        "tbdub_gpu_call_id": TBDUB_GPU_CALL_SUFFIX,
        "gpu_seconds": COST_SUFFIX,
        "cost_usd": COST_SUFFIX,
        "timeout_seconds": LIMITS_SUFFIX,
        "tbdub_driving_audio": LIMITS_SUFFIX,
        "tbdub_preprocess_cache": LIMITS_SUFFIX,
        "tbdub_preprocess_cache_hit": LIMITS_SUFFIX,
    }

    def __init__(self, name: str, jobs: Any = None) -> None:
        if jobs is not None:
            self._dict = jobs
        else:
            import modal

            self._dict = modal.Dict.from_name(name, create_if_missing=True)
        self._lock = threading.Lock()
        try:
            saved_cap = self._dict.get("__daily_cap_usd__")
            if saved_cap is not None:
                usd, _, _ = validate_daily_cap_usd(saved_cap)
                config.DAILY_CAP_USD = usd
        except Exception:  # noqa: BLE001
            pass

    def register_asset(self, rel: str, *, kind: str, scope: str, job_id: Optional[str] = None, asset_id: Optional[str] = None) -> Dict[str, Any]:
        rel_key = self.ASSET_REL_PREFIX + hashlib.sha256(rel.encode("utf-8")).hexdigest()
        existing_id = self._dict.get(rel_key)
        if isinstance(existing_id, str):
            existing = self._dict.get(self.ASSET_PREFIX + existing_id)
            if isinstance(existing, dict):
                return dict(existing)
        aid = asset_id or new_id("ast_")
        record = {
            "asset_id": aid,
            "rel": rel,
            "kind": kind,
            "scope": scope,
            "job_id": job_id,
            "created_at": now(),
        }
        self._dict[self.ASSET_PREFIX + aid] = record
        self._dict[rel_key] = aid
        return dict(record)

    def get_asset(self, asset_id: str) -> Optional[Dict[str, Any]]:
        row = self._dict.get(self.ASSET_PREFIX + asset_id)
        return dict(row) if isinstance(row, dict) else None

    def get_asset_by_rel(self, rel: str) -> Optional[Dict[str, Any]]:
        rel_key = self.ASSET_REL_PREFIX + hashlib.sha256(rel.encode("utf-8")).hexdigest()
        aid = self._dict.get(rel_key)
        if not isinstance(aid, str):
            return None
        row = self._dict.get(self.ASSET_PREFIX + aid)
        return dict(row) if isinstance(row, dict) else None

    # ------------------------------------------------------------- job rows
    def _merge(self, job_id: str, row: Dict[str, Any], *, worker_limits: bool = False) -> Dict[str, Any]:
        job = dict(row)
        status = self._dict.get(job_id + self.STATUS_SUFFIX)
        if isinstance(status, dict) and status.get("status"):
            job["status"] = status["status"]
        cancel = self._dict.get(job_id + self.CANCEL_SUFFIX)
        if isinstance(cancel, dict) and "cancel_requested" in cancel:
            job["cancel_requested"] = bool(cancel["cancel_requested"])
        # The GPU checks live stop and spending limits between inference stages.
        # Call IDs and already recorded charges are used by the API and settlement.
        if not worker_limits:
            call = self._dict.get(job_id + self.CALL_SUFFIX)
            if isinstance(call, dict) and "modal_function_call_id" in call:
                job["modal_function_call_id"] = call["modal_function_call_id"]
            # A CPU worker also hands cold image, video and speech requests to a separate GPU call.
            if job.get("task") == "tbdub" or job.get("prepare_weights"):
                gpu_call = self._dict.get(job_id + self.TBDUB_GPU_CALL_SUFFIX)
                if gpu_call and gpu_call.get("tbdub_gpu_call_id"):
                    job.update(gpu_call)
                    job["modal_function_call_id"] = gpu_call["tbdub_gpu_call_id"]
            cost = self._dict.get(job_id + self.COST_SUFFIX)
            if isinstance(cost, dict):
                job.update({key: value for key, value in cost.items() if value is not None})
        limits = self._dict.get(job_id + self.LIMITS_SUFFIX)
        if isinstance(limits, dict):
            job.update({key: value for key, value in limits.items() if value is not None})
        terminal = self._dict.get(job_id + self.TERMINAL_SUFFIX)
        if terminal:
            job.update(terminal)
        return job

    def get_result_sweep_cursor(self) -> str:
        return self._dict.get(self.RESULT_SWEEP_CURSOR) or ""

    def set_result_sweep_cursor(self, job_id: str) -> None:
        self._dict[self.RESULT_SWEEP_CURSOR] = job_id

    def get_result_receipt(self, job_id: str) -> Optional[Dict[str, Any]]:
        return self._dict.get(job_id + self.RESULT_RECEIPT_SUFFIX)

    def record_result_receipt(self, job_id: str, receipt: Dict[str, Any]) -> Dict[str, Any]:
        key = job_id + self.RESULT_RECEIPT_SUFFIX
        if self._claim(key, receipt):
            return receipt
        return self._dict[key]

    def put(self, job: Dict[str, Any], *, if_absent: bool = False) -> bool:
        job_id = job["id"]
        if if_absent:
            # A single atomic write owns both the launch and a retrievable job
            # row, even if the web container dies before writing its indexes.
            if not self._claim(job_id, job):
                return False
            is_new = True
        else:
            is_new = job_id not in self._dict
            self._dict[job_id] = job
        if is_new:
            with self._lock:
                index = list(self._dict.get(self.INDEX_KEY) or [])
                index.insert(0, job_id)
                self._dict[self.INDEX_KEY] = index[:200]
                day = _utc_day()
                daily = dict(self._dict.get(self.DAY_INDEX_KEY) or {})
                if daily.get("day") != day:
                    # A live job can cross midnight; keep it in the book until
                    # its terminal cost has been attributed to the finish day.
                    today = datetime.date.fromisoformat(day)
                    carry = [
                        row["id"] for row in self._jobs_for_ids(self._budget_ids(daily))
                        if row.get("status") in ACTIVE_STATUSES or _is_today(row.get("finished_at"), today)
                    ]
                    daily = {"day": day, "ids": [], "carry": carry}
                daily["ids"] = list(daily.get("ids") or []) + [job_id]
                self._dict[self.DAY_INDEX_KEY] = daily
                key = str(job.get("idempotency_key") or "")
                if key:
                    self._dict[self._idempotency_key(key, str(job.get("model_id") or ""))] = job_id
        return True

    @classmethod
    def _idempotency_key(cls, key: str, model_id: str) -> str:
        digest = hashlib.sha256(json.dumps([model_id, key]).encode()).hexdigest()
        return cls.IDEMPOTENCY_PREFIX + digest

    def get_by_idempotency(self, key: str, model_id: str = "") -> Optional[Dict[str, Any]]:
        """Keep each model's active retry index independent of recent history."""
        job_id = self._dict.get(self._idempotency_key(key, model_id))
        if not job_id:
            # Deployments upgraded in place still have the old index.
            legacy = self._dict.get(self.IDEMPOTENCY_KEY) or {}
            job_id = legacy.get(str(key))
        job = self.get(job_id) if job_id else None
        if job and str(job.get("model_id") or "") != model_id:
            job = None
        # Follow a claim if its writer has not yet published the index, or if
        # the index still points at an earlier retry generation.
        while True:
            successor = self.get(retry_job_id(model_id, key, job["id"] if job else ""))
            if not successor:
                return job
            job = successor

    def get(self, job_id: str, *, worker_limits: bool = False) -> Optional[Dict[str, Any]]:
        row = self._dict.get(job_id)
        if not row:
            return None
        return self._merge(job_id, row, worker_limits=worker_limits)

    def update(self, job_id: str, *, return_job: bool = True, **fields: Any) -> Optional[Dict[str, Any]]:
        row = self._dict.get(job_id)
        if row is None:
            return None
        previous = self._dict.get(job_id + self.STATUS_SUFFIX) or row
        terminal_key = job_id + self.TERMINAL_SUFFIX
        if not fields or previous.get("status") in TERMINAL_STATUSES or self._dict.get(terminal_key):
            return self._merge(job_id, row) if return_job else None
        if fields.get("status") in TERMINAL_STATUSES:
            # The whole terminal result is a write-once value. A competing
            # worker, cancel or sweeper can neither change its status nor
            # replace its output, duration or cost with a stale estimate.
            terminal = {key: row[key] for key in ("stage", "progress", "error", "outputs", "finished_at") if key in row}
            terminal.update(fields)
            self._claim(terminal_key, terminal)
            return self.get(job_id) if return_job else None
        groups: Dict[str, Dict[str, Any]] = {}
        for name, value in fields.items():
            groups.setdefault(self.FIELD_SUFFIX.get(name, ""), {})[name] = value
        for suffix, values in groups.items():
            if not suffix:
                row = dict(row)
                row.update(values)
                self._dict[job_id] = row
                continue
            key = job_id + suffix
            current = self._dict.get(key)
            current = dict(current) if isinstance(current, dict) else {}
            if suffix == self.STATUS_SUFFIX:
                new_status = values.get("status")
                old_status = current.get("status")
                # A terminal status is never overwritten: a late worker write
                # must not resurrect a cancelled or finished job.
                if old_status == "running" and new_status == "submit_unknown":
                    continue
                if old_status == "cancel_requested" and new_status in ("queued", "running", "submit_unknown"):
                    continue
            current.update(values)
            self._dict[key] = current
        return self.get(job_id) if return_job else None

    def claim_dispatch(self, job_id: str) -> bool:
        """Authorize either dispatch or closure before dispatch, exactly once."""
        key = job_id + self.DISPATCH_SUFFIX
        # A read also keeps an existing fence alive while the job is pending.
        return not self._dict.get(key) and self._claim(key, {"claimed": True})

    def claim_tbdub_handoff(self, job_id: str, owner: str) -> bool:
        return self._claim(job_id + self.TBDUB_HANDOFF_SUFFIX, {"owner": owner})

    def tbdub_handoff_owner(self, job_id: str) -> Optional[str]:
        return (self._dict.get(job_id + self.TBDUB_HANDOFF_SUFFIX) or {}).get("owner")

    def _get_for_budget(self, job_id: str) -> Optional[Dict[str, Any]]:
        # The terminal record is write-once. Its actual cost replaces the reservation.
        # Older records may still keep their cost or finish time on a different key.
        receipt = self._dict.get(job_id + self.TERMINAL_SUFFIX)
        if (isinstance(receipt, dict) and receipt.get("status") in TERMINAL_STATUSES
                and receipt.get("cost_usd") is not None and receipt.get("finished_at")):
            return {"id": job_id, **receipt}
        return self.get(job_id)

    def _jobs_for_ids(self, ids: List[str], *, compact_finished: bool = False) -> List[Dict[str, Any]]:
        if not ids:
            return []
        from concurrent.futures import ThreadPoolExecutor

        with ThreadPoolExecutor(max_workers=min(10, len(ids))) as pool:
            read_job = self._get_for_budget if compact_finished else self.get
            docs = list(pool.map(read_job, ids))
        return [job for job in docs if job]

    def list(self, limit: int = 20) -> List[Dict[str, Any]]:
        return self._jobs_for_ids(list(self._dict.get(self.INDEX_KEY) or [])[:limit])

    @staticmethod
    def _budget_ids(daily: Dict[str, Any]) -> List[str]:
        return list(dict.fromkeys((daily.get("ids") or []) + (daily.get("carry") or [])))

    def budget_jobs(self, *, compact_finished: bool = False) -> List[Dict[str, Any]]:
        daily = self._dict.get(self.DAY_INDEX_KEY) or {}
        ids = self._budget_ids(daily)
        if not ids:
            ids = list(self._dict.get(self.INDEX_KEY) or [])[:200]
        return self._jobs_for_ids(ids, compact_finished=compact_finished)

    # ----------------------------------------------------------- cost ledger
    def _claim(self, key: str, record: Dict[str, Any]) -> bool:
        """Insert a key only if it is absent (atomic on a Modal Dict)."""
        put = getattr(self._dict, "put", None)
        if put is not None:
            try:
                return bool(put(key, record, skip_if_exists=True))
            except TypeError:
                pass
        if self._dict.get(key) is not None:
            return False
        self._dict[key] = record
        return True

    def record_cost(self, job_id: str, seconds: float, usd: float, ok: bool = True) -> bool:
        """Keep one durable charge per job and retry an interrupted summary write."""
        key = f"{self.BILLED_PREFIX}{job_id}"
        record = {
            "job_id": job_id,
            "day": _utc_day(),
            "usd": round(float(usd), 6),
            "seconds": round(float(seconds), 3),
            "ok": bool(ok),
            "at": time.time(),
        }
        new_record = self._claim(key, record)
        if not new_record:
            existing = self._dict.get(key) or {}
            # Old charges predate the aggregate receipts. Their original
            # aggregate is carried forward, so don't add them again.
            if existing.get("job_id") != job_id:
                return False
            record = existing
        self._bump_stats(record)
        return new_record

    def _bump_stats(self, record: Dict[str, Any]) -> None:
        """Store the receipt and updated totals in one aggregate write."""
        job_id = record["job_id"]
        cutoff = time.time() - self.STATS_RECEIPT_SECONDS
        if float(record.get("at") or 0) < cutoff:
            return
        lock_key = self.STATS_LOCK_KEY
        token = f"{os.getpid()}-{time.time()}-{uuid.uuid4().hex}"
        deadline = time.time() + self.STATS_LOCK_WAIT
        while True:
            if self._claim(lock_key, {"token": token, "at": time.time()}):
                break
            current = self._dict.get(lock_key) or {}
            try:
                age = time.time() - float(current.get("at") or 0)
            except (TypeError, ValueError):
                age = 0.0
            if current and age > self.STATS_LOCK_TTL:
                self._dict.pop(lock_key, None)
                continue
            if time.time() > deadline:
                return
            time.sleep(0.01)
        try:
            stats = dict(self._dict.get(self.STATS_KEY) or {})
            receipts = dict(stats.get("receipts") or {})
            if job_id in receipts:
                return
            day = _utc_day()
            if stats.get("day") != day:
                stats["day"] = day
                stats["spent_today_usd"] = 0.0
                receipts = {key: at for key, at in receipts.items() if at >= cutoff}
            stats["jobs"] = int(stats.get("jobs", 0)) + 1
            # Older rows only count finished jobs; seed the done counter from them once.
            if "done" not in stats:
                stats["done"] = int(stats.get("jobs", 1)) - 1
            if record.get("ok"):
                stats["done"] = int(stats.get("done", 0)) + 1
            stats["gpu_seconds"] = round(
                float(stats.get("gpu_seconds", 0)) + float(record.get("seconds") or 0), 1
            )
            stats["spent_usd"] = round(float(stats.get("spent_usd", 0)) + float(record.get("usd") or 0), 4)
            if record["day"] == day:
                stats["spent_today_usd"] = round(
                    float(stats.get("spent_today_usd", 0)) + float(record.get("usd") or 0), 4
                )
            receipts[job_id] = record["at"]
            stats["receipts"] = receipts
            if (self._dict.get(lock_key) or {}).get("token") == token:
                self._dict[self.STATS_KEY] = stats
        finally:
            if (self._dict.get(lock_key) or {}).get("token") == token:
                self._dict.pop(lock_key, None)

    def recorded_cost(self, job_id: str) -> Optional[float]:
        record = self._dict.get(f"{self.BILLED_PREFIX}{job_id}")
        return record.get("usd") if isinstance(record, dict) and record.get("job_id") == job_id else None

    def spent_today(self) -> float:
        stats = dict(self._dict.get(self.STATS_KEY) or {})
        if stats.get("day") != _utc_day():
            return 0.0
        return round(float(stats.get("spent_today_usd", 0)), 4)

    def committed_today(self) -> float:
        return committed_spend_today(self.budget_jobs(compact_finished=True))

    def stats(self, jobs: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        if jobs is None:
            jobs = self.budget_jobs(compact_finished=True)
        daily_cost = actual_spend_today(jobs)
        stats = dict(self._dict.get(self.STATS_KEY) or {})
        day = _utc_day()
        recorded_today = float(stats.get("spent_today_usd") or 0) if stats.get("day") == day else 0.0
        if daily_cost > recorded_today:
            # A worker may have died between recording a charge and adding
            # it to the summary. A later read repairs it using the ledger.
            receipts = stats.get("receipts") or {}
            for job in jobs:
                if job["id"] in receipts or job.get("status") not in TERMINAL_STATUSES:
                    continue
                if not _is_today(job.get("finished_at"), datetime.date.fromisoformat(day)):
                    continue
                record = self._dict.get(f"{self.BILLED_PREFIX}{job['id']}") or {}
                if record.get("job_id") == job["id"]:
                    self._bump_stats(record)
            stats = dict(self._dict.get(self.STATS_KEY) or {})
            recorded_today = float(stats.get("spent_today_usd") or 0) if stats.get("day") == day else 0.0
        return {
            "jobs": int(stats.get("jobs", 0)),
            "done": int(stats.get("done", stats.get("jobs", 0))),
            "gpu_seconds": round(float(stats.get("gpu_seconds", 0)), 1),
            "spent_usd": round(float(stats.get("spent_usd", 0)) + max(0, daily_cost - recorded_today), 4),
            "spent_today_usd": round(max(daily_cost, recorded_today), 4),
            "committed_today_usd": committed_spend_today(jobs),
            **daily_cap_metadata(config.DAILY_CAP_USD),
        }

    def set_daily_cap(self, value: float) -> None:
        usd, _, _ = validate_daily_cap_usd(value)
        with self._lock:
            self._dict["__daily_cap_usd__"] = usd
            config.DAILY_CAP_USD = usd


class LocalDict:
    """Minimal Dict-like backend used by the tests and the local dev server."""

    def __init__(self) -> None:
        self._data: Dict[Any, Any] = {}
        self._lock = threading.Lock()

    def get(self, key: Any, default: Any = None) -> Any:
        with self._lock:
            return self._data.get(key, default)

    def __getitem__(self, key: Any) -> Any:
        with self._lock:
            return self._data[key]

    def __setitem__(self, key: Any, value: Any) -> None:
        with self._lock:
            self._data[key] = value

    def __contains__(self, key: Any) -> bool:
        with self._lock:
            return key in self._data

    def put(self, key: Any, value: Any, *, skip_if_exists: bool = False) -> bool:
        with self._lock:
            if skip_if_exists and key in self._data:
                return False
            self._data[key] = value
            return True

    def items(self):
        with self._lock:
            return list(self._data.items())

    def keys(self):
        with self._lock:
            return list(self._data.keys())

    def pop(self, key: Any, default: Any = None) -> Any:
        with self._lock:
            return self._data.pop(key, default)


# -------------------------------------------------------------------- assets

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
VIDEO_EXT = {".mp4", ".mov", ".webm", ".mkv"}
AUDIO_EXT = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".aac"}


def kind_for_path(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix in IMAGE_EXT:
        return "image"
    if suffix in VIDEO_EXT:
        return "video"
    if suffix in AUDIO_EXT:
        return "audio"
    return "file"


def _ffprobe(path: Path) -> Dict[str, Any]:
    info: Dict[str, Any] = {}
    try:
        out = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(path),
            ],
            capture_output=True,
            text=True,
            timeout=20,
        )
        if out.returncode != 0:
            return info
        data = json.loads(out.stdout or "{}")
        streams = data.get("streams") or []
        video = next((s for s in streams if s.get("codec_type") == "video"), None)
        audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
        if video:
            info["width"] = int(video.get("width") or 0)
            info["height"] = int(video.get("height") or 0)
            info["fps"] = video.get("avg_frame_rate")
        if audio:
            info["channels"] = int(audio.get("channels") or 0)
            try:
                # Only a reported duration is a fact; "N/A" stays unknown so a
                # valid track is never rejected for a missing metadata field.
                info["audio_duration"] = round(float(audio["duration"]), 2)
            except (KeyError, TypeError, ValueError):
                pass
        duration = (data.get("format") or {}).get("duration") or (video or {}).get("duration")
        if duration:
            info["duration"] = round(float(duration), 2)
    except Exception:  # noqa: BLE001
        pass
    return info


def audio_peak_db(path: Path) -> Optional[float]:
    """Peak level of the first audio track in dB (None when it cannot be read)."""
    try:
        out = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "info",
                "-i",
                str(path),
                "-map",
                "0:a:0",
                "-af",
                "volumedetect",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            timeout=120,
        )
    except Exception:  # noqa: BLE001
        return None
    peak: Optional[float] = None
    for line in (out.stderr or "").splitlines():
        if "max_volume:" not in line:
            continue
        raw = line.split("max_volume:")[1].split("dB")[0].strip()
        try:
            peak = float(raw)
        except ValueError:
            # "-inf dB" is how ffmpeg reports a digital-silent track.
            peak = float("-inf")
    return peak


def probe_file(path: Path) -> Dict[str, Any]:
    kind = kind_for_path(path)
    info: Dict[str, Any] = {"kind": kind, "bytes": path.stat().st_size if path.exists() else 0}
    if kind == "image":
        try:
            from PIL import Image

            with Image.open(path) as image:
                width, height = image.size
                image.verify()
                info.update(width=width, height=height)
        except Exception:  # noqa: BLE001
            pass
    elif kind in ("video", "audio"):
        info.update(_ffprobe(path))
    return info


def asset_descriptor(rel: str, path: Path, *, info: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if info is None:
        info = probe_file(path)
    return {
        "rel": rel,
        "name": path.name,
        "url": f"/api/files/{rel}",
        **info,
    }


def resolve_rel(rel: str) -> Path:
    """Resolve a relative asset path and keep it inside the data volume."""
    if not isinstance(rel, str) or not rel or "\x00" in rel or "\\" in rel:
        raise ValueError("bad path")
    if rel.startswith("/") or ".." in rel.split("/"):
        raise ValueError("bad path")
    path = (config.DATA_DIR / rel).resolve()
    try:
        path.relative_to(config.DATA_DIR.resolve())
    except ValueError:
        raise ValueError("bad path") from None
    return path


def normalize_media_rel(rel: str) -> str:
    """Normalize a relative media path (rejecting traversal, backslashes, or null bytes)."""
    if not isinstance(rel, str) or not rel or "\x00" in rel or "\\" in rel or rel.startswith("/"):
        raise ValueError("bad path")
    parts = [part for part in rel.split("/") if part]
    if not parts or any(part in (".", "..") for part in parts):
        raise ValueError("bad path")
    return "/".join(parts)


def resolve_media_rel(rel: str) -> Tuple[Path, str, str]:
    """Resolve a relative media path strictly inside an approved media root.

    Returns ``(resolved_path, root_name, canonical_rel)``. Rejects paths outside
    approved roots (``uploads``, ``out``, ``voice-presets``), hidden/dot files,
    non-media file kinds, and symlinks that escape the approved root.
    """
    canonical_request = normalize_media_rel(rel)
    parts = canonical_request.split("/")
    root_name = parts[0]
    roots = config.approved_media_roots()
    if root_name not in roots or len(parts) < 2:
        raise PermissionError("unapproved media root")
    if any(part.startswith(".") for part in parts):
        raise PermissionError("hidden path denied")

    approved_root = roots[root_name]
    raw_candidate = approved_root.joinpath(*parts[1:])
    resolved = raw_candidate.resolve()
    try:
        rel_inside = resolved.relative_to(approved_root)
    except ValueError:
        raise PermissionError("path escapes approved media root") from None
    if any(part.startswith(".") for part in rel_inside.parts):
        raise PermissionError("hidden target denied")
    if kind_for_path(resolved) == "file":
        raise PermissionError("disallowed media file kind")
    canonical_rel = "/".join((root_name, *rel_inside.parts))
    return resolved, root_name, canonical_rel


def file_sha256(path: Path) -> str:
    """Return the hex SHA-256 digest of a file's bytes."""
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def copy_to_outputs(source: Path, job_id: str, target_name: Optional[str] = None) -> Dict[str, Any]:
    folder = config.OUT_DIR / job_id
    folder.mkdir(parents=True, exist_ok=True)
    name = target_name or source.name
    target = folder / name
    if source.resolve() != target.resolve():
        shutil.copyfile(source, target)
    return asset_descriptor(f"out/{job_id}/{name}", target)


def cleanup_job_inputs(job_id: str) -> None:
    folder = config.COMFY_INPUT / f"job_{job_id}"
    shutil.rmtree(folder, ignore_errors=True)


def new_id(prefix: str = "") -> str:
    return f"{prefix}{uuid.uuid4().hex[:12]}"


def now() -> float:
    return time.time()
