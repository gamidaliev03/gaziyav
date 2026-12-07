"""Resumable, idempotent weight downloads into the persistent volume.

The volume keeps the Hugging Face layout that ComfyUI expects:

    /data/comfy/models/diffusion_models/...safetensors
    /data/comfy/models/text_encoders/...safetensors
    /data/comfy/models/vae/...safetensors

Weights are downloaded once. Later containers (and later months) just read
them, so the $30 Starter credits are spent on GPU seconds, not downloads.
"""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from . import config, registry

Progress = Optional[Callable[[str, float], None]]


def _ensure_hf():
    os.environ.setdefault("HF_HOME", str(config.HF_HOME))
    os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")
    from huggingface_hub import hf_hub_download, snapshot_download

    return hf_hub_download, snapshot_download


def _emit(progress: Progress, stage: str, fraction: float) -> None:
    if progress:
        try:
            progress(stage, max(0.0, min(1.0, fraction)))
        except Exception:  # noqa: BLE001
            pass


def _file_path(weight: Dict[str, Any], filename: str) -> Path:
    return config.COMFY_MODELS / filename


def _snapshot_dir(weight: Dict[str, Any]) -> Path:
    return config.DATA_DIR / "models" / weight.get("target", weight["repo"].split("/")[-1])


_TTS_SNAPSHOT_FILES = (
    "config.json", "generation_config.json", "merges.txt", "model.safetensors",
    "preprocessor_config.json", "tokenizer_config.json", "vocab.json",
    "speech_tokenizer/config.json", "speech_tokenizer/configuration.json",
    "speech_tokenizer/model.safetensors", "speech_tokenizer/preprocessor_config.json",
)


def _missing_snapshot_files(weight_id: str, target: Path) -> List[str]:
    required = _TTS_SNAPSHOT_FILES if weight_id.startswith("qwen3-tts-") else ()
    return [name for name in required if not (target / name).is_file() or (target / name).stat().st_size == 0]


def is_present(weight_id: str) -> bool:
    weight = registry.weights_registry()[weight_id]
    if weight.get("kind") == "snapshot":
        target = _snapshot_dir(weight)
        return (target / ".complete").is_file() and not _missing_snapshot_files(weight_id, target)
    return all(_file_path(weight, name).is_file() and _file_path(weight, name).stat().st_size > 0 for name in weight.get("files", []))


def missing_weights_gb(model: Dict[str, Any], params: Optional[Dict[str, Any]] = None) -> float:
    return sum(
        float(registry.weights_registry()[weight_id]["size_gb"])
        for weight_id in registry.required_weights(model, params)
        if not is_present(weight_id)
    )


def weight_paths(weight_id: str) -> List[Path]:
    weight = registry.weights_registry()[weight_id]
    if weight.get("kind") == "snapshot":
        return [_snapshot_dir(weight)]
    return [_file_path(weight, name) for name in weight.get("files", [])]


def ensure_weight(weight_id: str, progress: Progress = None, label: str = "") -> List[Path]:
    hf_hub_download, snapshot_download = _ensure_hf()
    weight = registry.weights_registry()[weight_id]
    label = label or weight_id
    config.ensure_dirs()

    if weight.get("kind") == "snapshot":
        target = _snapshot_dir(weight)
        target.mkdir(parents=True, exist_ok=True)
        marker = target / ".complete"
        if not is_present(weight_id):
            marker.unlink(missing_ok=True)
            _emit(progress, f"Скачиваю {label} ({weight.get('size_gb', '?')} ГБ)", 0.02)
            snapshot_download(
                repo_id=weight["repo"],
                local_dir=str(target),
                allow_patterns=weight.get("allow"),
                max_workers=4,
            )
            missing_files = _missing_snapshot_files(weight_id, target)
            if missing_files:
                raise RuntimeError(f"Incomplete snapshot {weight_id}: {', '.join(missing_files)}")
            marker.write_text(str(int(time.time())), encoding="utf-8")
        _emit(progress, f"{label} на месте", 1.0)
        return [target]

    files: List[Path] = weight.get("files", [])
    missing = [name for name in files if not _file_path(weight, name).is_file() or _file_path(weight, name).stat().st_size == 0]
    if missing:
        total = len(files)
        for index, name in enumerate(files):
            path = _file_path(weight, name)
            if name not in missing:
                continue
            path.unlink(missing_ok=True)
            _emit(
                progress,
                f"Скачиваю {label} · {name.split('/')[-1]} ({weight.get('size_gb', '?')} ГБ)",
                0.02 + 0.9 * (index / max(1, total)),
            )
            path.parent.mkdir(parents=True, exist_ok=True)
            hf_hub_download(
                repo_id=weight["repo"],
                filename=name,
                local_dir=str(config.COMFY_MODELS),
            )
    _emit(progress, f"{label} на месте", 1.0)
    return [_file_path(weight, name) for name in files]


def materialize(
    model: Dict[str, Any], progress: Progress = None, params: Optional[Dict[str, Any]] = None,
    *, local_only: bool = False,
) -> Dict[str, str]:
    """Download the selected mode's weights and map roles to absolute paths."""
    ids = registry.required_weights(model, params)
    total = max(1, len(ids))
    resolved: Dict[str, List[str]] = {}
    for index, weight_id in enumerate(ids):
        base = index / total

        def scoped(stage: str, fraction: float, _base=base, _total=total) -> None:
            _emit(progress, stage, _base + fraction / _total)

        if local_only:
            if not is_present(weight_id):
                raise RuntimeError("Model weights are not ready; retry to prepare them before GPU rental.")
            paths = weight_paths(weight_id)
        else:
            paths = ensure_weight(weight_id, scoped, label=weight_id)
        resolved[weight_id] = [str(p) for p in paths]

    files: Dict[str, str] = {}
    for weight_id, paths in resolved.items():
        if weight_id.startswith("h3-te"):
            files["clip"] = paths[0]
        elif weight_id == "h3-image-vae":
            files["vae"] = paths[0]
        elif weight_id == "h3-video-vae":
            for path in paths:
                if "audio_vae" in path:
                    files["audio_vae"] = path
                else:
                    files["video_vae"] = path
        elif weight_id == "h3-turbo-lora" or weight_id == "h3-ref-turbo":
            files["lora"] = paths[0]
        elif weight_id.startswith("wan22-"):
            files[weight_id[6:]] = paths[0]
        elif weight_id == "qwen-image-2.1-unet":
            files["unet"] = paths[0]
        elif weight_id == "qwen-image-2.1-te":
            files["clip"] = paths[0]
        elif weight_id == "qwen-image-2.1-vae":
            files["vae"] = paths[0]
        elif weight_id.startswith("h3-image") or weight_id.startswith("h3-video") or weight_id.startswith("h3-ref"):
            files["unet"] = paths[0]
        else:
            files[weight_id] = paths[0]
    return files


def storage_report() -> Dict[str, Any]:
    """Cheap inventory for the UI (sizes are taken from the manifest)."""
    items = []
    total = 0.0
    for weight_id, weight in registry.weights_registry().items():
        present = is_present(weight_id)
        size = float(weight.get("size_gb", 0))
        items.append({"id": weight_id, "present": present, "size_gb": size, "repo": weight["repo"]})
        if present:
            total += size
    return {"items": items, "present_gb": round(total, 1)}


def disk_usage_gb() -> float:
    total = 0
    for root, _dirs, files in os.walk(config.DATA_DIR):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return round(total / (1024**3), 2)
