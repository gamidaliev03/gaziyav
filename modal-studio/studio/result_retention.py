"""Expire only versioned Gaziyav job output directories.

The delivery receipt records a durable local copy. Job state and output
descriptors remain in the job store when the volume bytes are removed.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

from . import config
from .store import TERMINAL_STATUSES

RESULT_POLICY = 1
MARKER = ".gaziyav-result-retention.json"
_JOB_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")


def output_folder(job_id: str) -> Optional[Path]:
    if not _JOB_ID.fullmatch(job_id):
        return None
    root = config.OUT_DIR.resolve()
    directory = root / job_id
    if directory.is_symlink():
        return None
    return directory


def write_marker(job: dict[str, Any], finished_at: float) -> None:
    """An independent volume record prevents expiry from requiring a live Dict row."""
    if job.get("result_retention_policy") != RESULT_POLICY:
        return
    directory = output_folder(job["id"])
    if directory is None or not directory.is_dir():
        return
    temporary = directory / f"{MARKER}.{os.getpid()}.tmp"
    try:
        temporary.write_text(json.dumps({"policy": RESULT_POLICY, "id": job["id"], "finished_at": finished_at}))
        temporary.replace(directory / MARKER)
    except OSError:
        # A marker failure must not invalidate an already-paid result with valid media.
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            pass


class ResultRetention:
    def __init__(self, store: Any, commit: Optional[Callable[[], None]]) -> None:
        self.store = store
        self.commit = commit
        self.lock = threading.Lock()
        self.next_scan = 0.0
        self.after = ""
        self.dirty = False

    def receipt(self, job_id: str) -> Optional[dict[str, Any]]:
        return self.store.get_result_receipt(job_id)

    def acknowledge(self, job: dict[str, Any], outputs: list[dict[str, Any]]) -> dict[str, Any]:
        expected = [
            {"rel": asset.get("rel"), "bytes": asset.get("bytes")}
            for asset in job.get("outputs") or []
        ]
        if not expected or outputs != expected:
            raise ValueError("Подтверждение должно включать все файлы задачи с правильным размером")
        job_id = job["id"]
        if output_folder(job_id) is None or any(
            not isinstance(asset["rel"], str) or not asset["rel"].startswith(f"out/{job_id}/")
            for asset in expected
        ):
            raise ValueError("Результаты задачи находятся вне её выходной папки")
        now = time.time()
        receipt = {"received_at": now, "expires_at": now + config.RESULT_RECEIPT_GRACE_SECONDS}
        return self.store.record_result_receipt(job_id, receipt)

    def expired(self, job_id: str, job: Optional[dict[str, Any]], now: Optional[float] = None) -> bool:
        if now is None:
            now = time.time()
        if job is not None:
            if job.get("result_retention_policy") != RESULT_POLICY or job.get("status") not in TERMINAL_STATUSES:
                return False
            finished = job.get("finished_at")
        else:
            directory = output_folder(job_id)
            if directory is None:
                return False
            try:
                marker = json.loads((directory / MARKER).read_text())
                if marker.get("policy") != RESULT_POLICY or marker.get("id") != job_id:
                    return False
                finished = marker.get("finished_at")
            except (OSError, ValueError, AttributeError):
                return False
        if not isinstance(finished, (int, float)) or not finished > 0:
            return False
        due = finished + config.RESULT_UNCLAIMED_TTL_SECONDS
        if receipt := self.receipt(job_id):
            due = min(due, float(receipt["expires_at"]))
        return now >= due

    def sweep(self) -> None:
        if not self.lock.acquire(blocking=False):
            return
        try:
            now = time.time()
            if now < self.next_scan:
                return
            self.next_scan = now + 60
            oldest = now - min(config.RESULT_RECEIPT_GRACE_SECONDS, config.RESULT_UNCLAIMED_TTL_SECONDS)
            with os.scandir(config.OUT_DIR) as entries:
                candidates = sorted(
                    entry.name for entry in entries
                    if entry.name > self.after and _JOB_ID.fullmatch(entry.name)
                    and entry.is_dir(follow_symlinks=False) and entry.stat(follow_symlinks=False).st_mtime <= oldest
                )[:32]
            self.after = candidates[-1] if len(candidates) == 32 else ""
            for job_id in candidates:
                job = self.store.get(job_id)
                directory = output_folder(job_id)
                if directory is not None and self.expired(job_id, job, now):
                    if directory.is_dir() and not directory.is_symlink():
                        try:
                            shutil.rmtree(directory)
                            self.dirty = True
                        except FileNotFoundError:
                            continue
            if self.dirty and self.commit:
                self.commit()
                self.dirty = False
        finally:
            self.lock.release()
