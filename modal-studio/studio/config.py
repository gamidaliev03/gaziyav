"""Paths and environment shared by the local dev server and the Modal app.

Everything the app needs to persist lives under ``STUDIO_DATA_DIR``:

    <data>/comfy/models     weights, one folder per ComfyUI model type
    <data>/comfy/input      images handed to ComfyUI
    <data>/comfy/output     raw ComfyUI output
    <data>/out/<job_id>     finished files served by the API
    <data>/uploads          user uploads
    <data>/hf               Hugging Face cache

On Modal the directory is the ``studio-data`` volume mounted at ``/data``.
Locally it defaults to ``./.data``.
"""

from __future__ import annotations

import math
import os
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
PROJECT_DIR = PACKAGE_DIR.parent
WEB_DIR = Path(os.environ.get("STUDIO_WEB_DIR", PROJECT_DIR / "web"))

DATA_DIR = Path(os.environ.get("STUDIO_DATA_DIR", PROJECT_DIR / ".data")).resolve()
COMFY_HOME = Path(os.environ.get("STUDIO_COMFY_HOME", DATA_DIR / "comfy")).resolve()
COMFY_MODELS = COMFY_HOME / "models"
COMFY_INPUT = COMFY_HOME / "input"
COMFY_OUTPUT = COMFY_HOME / "output"
OUT_DIR = DATA_DIR / "out"
UPLOAD_DIR = DATA_DIR / "uploads"
VOICE_PRESETS_DIR = DATA_DIR / "voice-presets"
HF_HOME = Path(os.environ.get("HF_HOME", DATA_DIR / "hf")).resolve()


def approved_media_roots() -> dict[str, Path]:
    """Approved media roots resolved dynamically from the current DATA_DIR/OUT_DIR/UPLOAD_DIR."""
    data_root = DATA_DIR.resolve()
    out_root = OUT_DIR.resolve()
    upload_root = UPLOAD_DIR.resolve()
    # Keep uploads/voice-presets anchored to DATA_DIR if a test monkeypatched DATA_DIR alone.
    try:
        upload_root.relative_to(data_root)
    except ValueError:
        upload_root = (data_root / "uploads").resolve()
    try:
        out_root.relative_to(data_root)
    except ValueError:
        out_root = (data_root / "out").resolve()
    return {
        "uploads": upload_root,
        "out": out_root,
        "voice-presets": (data_root / "voice-presets").resolve(),
    }

COMFY_SRC = Path(os.environ.get("STUDIO_COMFY_SRC", "/opt/ComfyUI"))
COMFY_PORT = int(os.environ.get("STUDIO_COMFY_PORT", "8188"))
COMFY_URL = f"http://127.0.0.1:{COMFY_PORT}"

def _finite_setting(name: str, default: str, minimum: float = 0.0) -> float:
    value = float(os.environ.get(name, default))
    if not math.isfinite(value) or value < minimum:
        raise ValueError(f"{name} must be finite and at least {minimum:g}")
    return value


# Budgets are deliberately conservative. Active jobs reserve their full hard
# limit, not only their current spend, so a burst cannot silently exceed the cap.
DAILY_CAP_USD = _finite_setting("STUDIO_DAILY_CAP_USD", "0.8")
MAX_JOB_COST_USD = _finite_setting("STUDIO_MAX_JOB_COST_USD", "0.8")
MAX_JOB_SECONDS = int(os.environ.get("STUDIO_MAX_JOB_SECONDS", "1800"))
JOB_COST_SAFETY_FACTOR = _finite_setting("STUDIO_JOB_COST_SAFETY_FACTOR", "1.5", minimum=1.0)
# Provisioned CPU pull (1 core, 2 GiB) has a fixed small budget and scales to zero.
# Modal lists physical cores and GiB; the estimate uses requested resources, before credits.
TBDUB_CPU_CORES = 4
TBDUB_MEMORY_MIB = 32768
TBDUB_CPU_USD_PER_SECOND = TBDUB_CPU_CORES * 0.0000131 + (TBDUB_MEMORY_MIB / 1024) * 0.00000222
TBDUB_CPU_IDLE_SECONDS = 2
WEIGHT_PREP_MAX_SECONDS = 600
WEIGHT_PREP_USD_PER_SECOND = 0.000020
MAX_UPLOAD_BYTES = int(os.environ.get("STUDIO_MAX_UPLOAD_MB", "256")) * 1024 * 1024

# A retried or double-clicked submit with the same `meta.idempotencyKey` returns
# the existing job instead of buying a second GPU run. The window only starts
# once the job finished, so a deliberate regeneration is still possible.
IDEMPOTENCY_DONE_TTL_SECONDS = _finite_setting("STUDIO_IDEMPOTENCY_TTL_SECONDS", "600")
# A job whose worker container died without writing a terminal state (Modal
# timeout, OOM, lost container) is closed by the read paths after this grace.
STALE_JOB_GRACE_SECONDS = _finite_setting("STUDIO_STALE_JOB_GRACE_SECONDS", "180")

# Older results have no policy marker and are never affected by this expiry.
RESULT_UNCLAIMED_TTL_SECONDS = _finite_setting("STUDIO_RESULT_UNCLAIMED_TTL_SECONDS", "86400", minimum=60)
RESULT_RECEIPT_GRACE_SECONDS = _finite_setting("STUDIO_RESULT_RECEIPT_GRACE_SECONDS", "600", minimum=60)

APP_NAME = os.environ.get("STUDIO_APP_NAME", "modal-studio")
VOLUME_NAME = os.environ.get("STUDIO_VOLUME", "studio-data")
JOBS_DICT_NAME = os.environ.get("STUDIO_JOBS_DICT", "studio-jobs")
STATS_DICT_NAME = os.environ.get("STUDIO_STATS_DICT", "studio-stats")

DEFAULT_COMFY_REF = os.environ.get("STUDIO_COMFY_REF", "master")


def ensure_dirs() -> None:
    for folder in (COMFY_MODELS, COMFY_INPUT, COMFY_OUTPUT, OUT_DIR, UPLOAD_DIR, HF_HOME):
        folder.mkdir(parents=True, exist_ok=True)
