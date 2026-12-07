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
import stat
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from . import config, registry
from .weight_integrity import FILE_BYTES, REVISIONS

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


def _valid_file(path: Path, size: Optional[int]) -> bool:
    try:
        info = path.stat()
    except FileNotFoundError:
        return False
    return stat.S_ISREG(info.st_mode) and (info.st_size == size if size is not None else info.st_size > 0)


def _missing_files(weight: Dict[str, Any], root: Path) -> List[str]:
    sizes = FILE_BYTES.get(weight["repo"])
    names = sizes if weight.get("kind") == "snapshot" and sizes else weight.get("files", [])
    return [name for name in names if not _valid_file(root / name, sizes[name] if sizes is not None else None)]


def is_present(weight_id: str) -> bool:
    weight = registry.weights_registry()[weight_id]
    if weight.get("kind") == "snapshot":
        target = _snapshot_dir(weight)
        return (target / ".complete").is_file() and not _missing_files(weight, target)
    return not _missing_files(weight, config.COMFY_MODELS)


def missing_weights_gb(model: Dict[str, Any], params: Optional[Dict[str, Any]] = None) -> float:
    return sum(
        float(registry.weights_registry()[weight_id]["size_gb"])
        for weight_id in registry.required_weights(model, params)
        if not is_present(weight_id)
    )


def preparation_file_counts(model: Dict[str, Any], params: Optional[Dict[str, Any]] = None) -> Optional[tuple[int, int]]:
    """Count complete files on the current volume. Unknown snapshots have no reliable total."""
    files: Dict[Path, Optional[int]] = {}
    for weight_id in registry.required_weights(model, params):
        weight = registry.weights_registry()[weight_id]
        sizes = FILE_BYTES.get(weight["repo"])
        if weight.get("kind") == "snapshot":
            if not sizes:
                return None
            root, names = _snapshot_dir(weight), sizes
        else:
            root, names = config.COMFY_MODELS, weight.get("files", [])
        for name in names:
            files[root / name] = sizes.get(name) if sizes is not None else None
    if not files:
        return None
    return sum(_valid_file(path, size) for path, size in files.items()), len(files)


def weight_paths(weight_id: str) -> List[Path]:
    weight = registry.weights_registry()[weight_id]
    if weight.get("kind") == "snapshot":
        return [_snapshot_dir(weight)]
    return [_file_path(weight, name) for name in weight.get("files", [])]


def ensure_weight(weight_id: str, progress: Progress = None, label: str = "") -> List[Path]:
    weight = registry.weights_registry()[weight_id]
    label = label or weight_id
    config.ensure_dirs()

    repo = weight["repo"]
    revision = {"revision": REVISIONS[repo]} if repo in REVISIONS else {}
    if weight.get("kind") == "snapshot":
        target = _snapshot_dir(weight)
        target.mkdir(parents=True, exist_ok=True)
        marker = target / ".complete"
        missing = _missing_files(weight, target)
        if missing or not marker.is_file():
            marker.unlink(missing_ok=True)
            if missing or not revision:
                _emit(progress, f"Скачиваю {label} ({weight.get('size_gb', '?')} ГБ)", 0.02)
                # Request only missing runtime files. Force past stale HF metadata if a local file is truncated.
                _, snapshot_download = _ensure_hf()
                snapshot_download(
                    repo_id=repo, local_dir=str(target), allow_patterns=missing or weight.get("allow"),
                    force_download=any((target / name).exists() for name in missing),
                    max_workers=4, **revision,
                )
            incomplete = _missing_files(weight, target)
            if incomplete:
                raise RuntimeError(f"Incomplete snapshot {weight_id}: {', '.join(incomplete)}")
            marker.write_text(str(int(time.time())), encoding="utf-8")
        _emit(progress, f"{label} на месте", 1.0)
        return [target]

    files: List[str] = weight.get("files", [])
    missing = _missing_files(weight, config.COMFY_MODELS)
    if not missing:
        _emit(progress, f"{label} на месте", 1.0)
        return [_file_path(weight, name) for name in files]
    hf_hub_download, _ = _ensure_hf()
    for index, name in enumerate(missing):
        path = _file_path(weight, name)
        _emit(
            progress,
            f"Скачиваю {label} · {name.split('/')[-1]} ({weight.get('size_gb', '?')} ГБ)",
            0.02 + 0.9 * index / len(missing),
        )
        path.parent.mkdir(parents=True, exist_ok=True)
        hf_hub_download(
            repo_id=repo, filename=name, local_dir=str(config.COMFY_MODELS),
            force_download=path.exists(), **revision,
        )
    incomplete = _missing_files(weight, config.COMFY_MODELS)
    if incomplete:
        raise RuntimeError(f"Incomplete weights {weight_id}: {', '.join(incomplete)}")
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
