"""LatentSync 1.6 wrapper.

The official repo is cloned into the image; checkpoints live on the persistent
volume and are symlinked into ``checkpoints/`` before inference. LatentSync
needs ~18 GB of VRAM, hence the L40S default.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Dict, Optional

REPO = Path(os.environ.get("LATENTSYNC_REPO", "/opt/LatentSync"))
CKPT_DIR = Path(os.environ.get("LATENTSYNC_CKPT", "/data/models/latentsync"))


def _link_checkpoints() -> None:
    target = REPO / "checkpoints"
    if target.is_symlink() or target.exists():
        if target.is_symlink():
            return
        # a real directory from the image: keep it, but make sure files exist
        return
    target.symlink_to(CKPT_DIR, target_is_directory=True)


def ready() -> bool:
    return (REPO / "scripts" / "inference.py").exists() and (CKPT_DIR / "latentsync_unet.pt").exists()


def run(
    *,
    video_path: str,
    audio_path: str,
    out_path: Path,
    steps: int = 20,
    guidance: float = 1.5,
    timeout_seconds: float = 2400,
    on_stage=None,
    should_stop=None,
) -> Dict[str, Any]:
    if not ready():
        raise RuntimeError(
            "LatentSync не установлен: нет репозитория или чекпоинтов. "
            "Запусти `python -m modal run prewarm.py --models latentsync-1.6`."
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    _link_checkpoints()
    cmd = [
        sys.executable,
        "-m",
        "scripts.inference",
        "--unet_config_path",
        "configs/unet/stage2_512.yaml",
        "--inference_ckpt_path",
        str(CKPT_DIR / "latentsync_unet.pt"),
        "--inference_steps",
        str(int(steps)),
        "--guidance_scale",
        str(float(guidance)),
        "--enable_deepcache",
        "--video_path",
        str(video_path),
        "--audio_path",
        str(audio_path),
        "--video_out_path",
        str(out_path),
    ]
    if on_stage:
        on_stage("LatentSync: считаю липсинк")
    started = time.time()
    env = dict(os.environ)
    env.setdefault("PYTHONUNBUFFERED", "1")
    proc = subprocess.Popen(
        cmd,
        cwd=str(REPO),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    deadline = time.monotonic() + max(1.0, float(timeout_seconds))
    output = ""
    try:
        while True:
            if should_stop:
                stopped = should_stop()
                if stopped:
                    raise RuntimeError("Отменено пользователем")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"LatentSync превысил лимит {float(timeout_seconds):.0f} с")
            try:
                output, _ = proc.communicate(timeout=min(1.0, max(0.05, remaining)))
                break
            except subprocess.TimeoutExpired:
                continue
    except Exception:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.communicate()
        raise
    if proc.returncode != 0:
        raise RuntimeError(f"LatentSync завершился с кодом {proc.returncode}: {(output or '')[-1200:]}")
    if not out_path.exists() or out_path.stat().st_size < 1024:
        raise RuntimeError("LatentSync не создал выходной файл")
    return {"path": str(out_path), "seconds": round(time.time() - started, 1)}


def install_hint() -> str:
    return (
        "LatentSync ставится в отдельный образ: git clone https://github.com/bytedance/LatentSync, "
        "pip install -r requirements.txt, затем чекпоинты ByteDance/LatentSync-1.6."
    )
