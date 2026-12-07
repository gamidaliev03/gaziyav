"""Pure worker-side cancellation and hard-limit checks (no Modal imports)."""

from __future__ import annotations

import time
from typing import Any, Dict, Optional

from .store import TERMINAL_STATUSES


class SpawnRejected(ValueError):
    """Local admission failed before any remote invocation was attempted."""


class JobStopped(RuntimeError):
    """Base class for an intentional worker stop."""


class JobCanceled(JobStopped):
    pass


class JobTimeout(JobStopped):
    pass


class JobCostLimit(JobStopped):
    pass


def elapsed_seconds(started: float, now: Optional[float] = None) -> float:
    return max(0.0, (time.time() if now is None else now) - float(started))


def check_job_state(job: Dict[str, Any]) -> None:
    if job.get("cancel_requested") or job.get("status") == "canceled":
        raise JobCanceled("Отменено пользователем")
    if job.get("status") in TERMINAL_STATUSES:
        raise JobStopped("Задача уже завершена")


def check_job_limits(
    job: Dict[str, Any],
    *,
    started: float,
    gpu_rate: float,
    now: Optional[float] = None,
) -> bool:
    """Return False to continue; raise a typed exception to stop the worker.

    Modal's per-call timeout is the outer backstop. This in-process check also
    stops costly runaway jobs before the container timeout and makes cooperative
    cancellation distinguishable from a generation error.
    """
    check_job_state(job)
    elapsed = elapsed_seconds(started, now)
    timeout = float(job.get("timeout_seconds") or 0)
    if timeout > 0 and elapsed >= timeout:
        raise JobTimeout(f"Превышен лимит длительности задачи ({int(timeout)} с)")
    cost_limit = float(job.get("gpu_cost_limit_usd") or job.get("cost_limit_usd") or 0)
    billed_from = job.get("gpu_started_at")
    billed_elapsed = elapsed_seconds(billed_from, now) if billed_from is not None else elapsed
    if cost_limit > 0 and billed_elapsed * max(0.0, float(gpu_rate)) >= cost_limit:
        raise JobCostLimit(f"Достигнут жёсткий лимит стоимости задачи (${cost_limit:.4f})")
    return False
