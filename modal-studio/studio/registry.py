"""Model catalog: loading, schema resolution, geometry helpers."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

from . import config

_CATALOG: Optional[Dict[str, Any]] = None

ASPECTS = {
    "1:1": (1, 1),
    "16:9": (16, 9),
    "9:16": (9, 16),
    "4:3": (4, 3),
    "3:4": (3, 4),
    "4:5": (4, 5),
    "5:4": (5, 4),
    "2:1": (2, 1),
    "21:9": (21, 9),
}

IMAGE_MEGAPIXELS = {"1k": 1.0, "2k": 4.0, "4k": 16.0}
VIDEO_SHORT_SIDE = {"480p": 480, "720p": 720}


def _load() -> Dict[str, Any]:
    global _CATALOG
    if _CATALOG is None:
        with open(config.PACKAGE_DIR / "models.json", "r", encoding="utf-8") as fh:
            _CATALOG = json.load(fh)
    return _CATALOG


def reload() -> Dict[str, Any]:
    global _CATALOG
    _CATALOG = None
    return _load()


def gpus() -> Dict[str, Any]:
    return _load()["gpus"]


def weights_registry() -> Dict[str, Any]:
    return _load()["weights"]


def param_defs() -> Dict[str, Any]:
    return _load()["param_defs"]


def models() -> List[Dict[str, Any]]:
    return _load()["models"]


def get_model(model_id: str) -> Optional[Dict[str, Any]]:
    for model in models():
        if model["id"] == model_id:
            return model
    return None


def model_available(model: Dict[str, Any]) -> bool:
    """Allow attested models and explicitly marked adapter-reviewed betas."""
    if model.get("hidden") or model.get("enabled", True) is False:
        return False
    verification = model.get("verification", "unverified")
    if verification == "adapter-unverified":
        return model.get("adapter_validated") is True
    return verification == "real-gpu" or (verification == "partial" and bool(model.get("verified_modes")))


def prewarm_available(model: Dict[str, Any]) -> bool:
    """Hidden, duplicate and adapter-only entries stay out of prewarm."""
    return model_available(model) and model.get("prewarm_enabled", model.get("verification") in ("real-gpu", "partial"))


def allowed_modes(model: Dict[str, Any]) -> List[str]:
    return list(model.get("verified_modes") or []) + [
        mode for mode in (model.get("adapter_modes") or []) if mode not in (model.get("verified_modes") or [])
    ]


def _measured_variant(model: Dict[str, Any], params: Optional[Dict[str, Any]]) -> Optional[str]:
    """Benchmarks may be split by a user-visible tier (an image's megapixel size)."""
    values = {**default_params(model), **(params or {})}
    task = model.get("task")
    if task == "qwen_image":
        return str(values.get("size_hd") or "2k")
    if model.get("kind") in ("image", "image_edit"):
        return str(values.get("size") or "2k")
    return None


def measured_run(
    model: Dict[str, Any], gpu: str, params: Optional[Dict[str, Any]] = None
) -> Optional[Dict[str, Any]]:
    """A successful benchmark of this exact model/inference revision on this card."""
    revision = model.get("benchmark_revision")
    if not revision:
        return None
    model_id = str(model.get("id") or "unknown")
    folder = config.DATA_DIR / "benchmarks" / model_id
    bundled = (_load().get("planner", {}).get("benchmarks", {}).get(model_id, {}))
    variant = _measured_variant(model, params)
    tags = [f"{gpu}-{variant}", gpu] if variant else [gpu]
    for tag in tags:
        try:
            local = json.loads((folder / f"{tag}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            local = None
        for record in (local, bundled.get(tag)):
            if not isinstance(record, dict) or record.get("ok") is not True or record.get("revision") != revision:
                continue
            try:
                times = (float(record.get("setup_seconds", 0)), float(record.get("load_seconds", 0)), float(record["generation_seconds"]))
            except (KeyError, TypeError, ValueError):
                continue
            if not all(math.isfinite(value) and value >= 0 for value in times) or times[-1] <= 0:
                continue
            return {**record, "_variant": variant if tag != gpu else None}
    return None


def gpu_options(model: Dict[str, Any]) -> List[str]:
    """Internal compatible candidates; never a user-selectable GPU list."""
    options = model.get("gpu_options") or [model.get("gpu")]
    verified = set(model.get("verified_gpus") or [])
    compatible = set(model.get("compatible_gpus") or [])
    hardware = verified or compatible
    measured = {gpu for gpu in options if measured_run(model, gpu)}
    if hardware:
        # Planning multipliers are not proof that a checkpoint works on a card.
        options = [option for option in options if option in hardware or option in measured]
    return [option for option in options if option in gpus()]


def resolved_params(model: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Parameter schema for the UI, with model defaults applied."""
    defs = param_defs()
    out: List[Dict[str, Any]] = []
    defaults = model.get("defaults") or {}
    for key in model.get("params", []):
        base = dict(defs.get(key) or {})
        if not base:
            continue
        base["key"] = key
        if key in defaults:
            base["default"] = defaults[key]
        if key == "lipsync_steps" and model.get("task") == "tbdub":
            official_steps = 2 if model.get("id") == "tbdub-student" else 30
            base["min"] = official_steps
            base["max"] = official_steps
            base["default"] = official_steps
        if key == "tts_mode" and allowed_modes(model):
            original_options = list(base.get("options") or [])
            original_labels = list(base.get("options_labels") or [])
            enabled_modes = allowed_modes(model)
            allowed = [option for option in original_options if option in enabled_modes]
            base["options"] = allowed
            if len(original_labels) == len(original_options):
                base["options_labels"] = [
                    label for option, label in zip(original_options, original_labels) if option in allowed
                ]
            if base.get("default") not in allowed and allowed:
                base["default"] = allowed[0]
        out.append(base)
    return out


def default_params(model: Dict[str, Any]) -> Dict[str, Any]:
    return {spec["key"]: spec.get("default") for spec in resolved_params(model)}


def required_weights(model: Dict[str, Any], params: Optional[Dict[str, Any]] = None) -> List[str]:
    """Avoid downloading all three Qwen checkpoints for a single TTS mode."""
    ids = list(model.get("weights") or [])
    if model.get("task") == "tts":
        mode = str((params or {}).get("tts_mode") or "preset")
        selected = {
            "preset": "qwen3-tts-custom",
            "clone": "qwen3-tts-base",
            "design": "qwen3-tts-design",
        }.get(mode, "qwen3-tts-custom")
        if selected in ids:
            return [selected]
    return ids


def weights_gb(model: Dict[str, Any], params: Optional[Dict[str, Any]] = None) -> float:
    return sum(float(weights_registry().get(w, {}).get("size_gb", 0)) for w in required_weights(model, params))


def _workload_factor(
    model: Dict[str, Any],
    params: Optional[Dict[str, Any]],
    input_seconds: Optional[float] = None,
    *,
    include_size: bool = True,
) -> float:
    """Scale the reference generation estimate to the requested workload.

    include_size is False when the estimate already comes from a benchmark
    that ran on the requested size tier: the size factor is part of that
    measurement and applying it again would move the estimate 4-16x.
    """
    values = {**default_params(model), **(params or {})}
    baseline = default_params(model)
    factor = 1.0

    steps = values.get("steps")
    default_steps = baseline.get("steps")
    if steps is not None and default_steps:
        factor *= max(0.1, float(steps) / float(default_steps))

    if model.get("task") in ("h3_video", "h3_extend", "h3_reference", "wan22"):
        duration = values.get("duration") or values.get("duration_max") or 5
        default_duration = baseline.get("duration") or baseline.get("duration_max") or 5
        factor *= max(0.1, parse_duration(duration) / max(0.1, parse_duration(default_duration)))
        resolution = values.get("resolution") or values.get("resolution_max") or "720p"
        default_resolution = baseline.get("resolution") or baseline.get("resolution_max") or "720p"
        factor *= (VIDEO_SHORT_SIDE.get(resolution, 720) / VIDEO_SHORT_SIDE.get(default_resolution, 720)) ** 2
    elif model.get("kind") in ("image", "image_edit"):
        if include_size:
            key = "size_hd" if model.get("task") == "qwen_image" else "size"
            tier = values.get(key) or "2k"
            default_tier = baseline.get(key) or "2k"
            factor *= IMAGE_MEGAPIXELS.get(tier, 4.0) / IMAGE_MEGAPIXELS.get(default_tier, 4.0)
    elif model.get("task") in ("tts", "chatterbox"):
        # The benchmark/reference line is ~80 characters (~5 s of speech); Qwen3
        # generates ~3.4 s per second of audio, so a long voice-over needs
        # proportionally more time and money. A flat 1000-character bucket used
        # to under-estimate long texts by an order of magnitude, which also cut
        # the worker timeout short and failed paid jobs mid-generation.
        factor *= max(1.0, len(str(values.get("tts_text") or "")) / 80.0)

    if model.get("kind") == "lipsync" and input_seconds:
        factor *= max(1.0, float(input_seconds) / 5.0)
    return max(0.01, factor)


def tbdub_preprocessing_seconds(input_seconds: Optional[float]) -> float:
    # Student 1.0.90: 39.66 s on a 4.48 s, 720x1280/25 fps clip; Teacher shares preprocessing.
    return 40.0 * max(1.0, (input_seconds or 4.48) / 4.48)


def execution_plan(
    model: Dict[str, Any],
    params: Optional[Dict[str, Any]] = None,
    *,
    input_seconds: Optional[float] = None,
    cold_start: bool = True,
    weights_cached: bool = False,
    cpu_download_gb: Optional[float] = None,
) -> Dict[str, Any]:
    """Pick the cheapest estimated end-to-end execution, not the cheapest $/hour.

    GPU profiles are planning estimates, explicitly not benchmark results. The
    default assumes a cold container and an empty weight cache. Real-GPU
    measurements can replace the profiles without changing the API.
    """
    options = gpu_options(model)
    if not options:
        raise ValueError(f"У модели {model.get('id', '?')} нет поддерживаемых GPU")
    planner = _load().get("planner") or {}
    profiles = planner.get("gpu_profiles") or {}
    weight_gb = float(model.get("weights_gb_override") or weights_gb(model, params))
    workload = _workload_factor(model, params, input_seconds)
    reference_gpu = str(model.get("estimate_gpu") or model.get("gpu") or options[0])
    reference_speed = float((profiles.get(reference_gpu) or {}).get("generation_speed", 1.0))
    candidates: List[Dict[str, Any]] = []
    cpu_download = 0.0
    if cpu_download_gb is not None and cpu_download_gb > 0:
        # Setup + persistent-volume writes measured separately from GPU inference.
        cpu_download = min(config.WEIGHT_PREP_MAX_SECONDS, 15.0 + cpu_download_gb / 0.12)

    tbdub_cpu = 0.0
    tbdub_download = 0.0
    if model.get("task") == "tbdub":
        # Do not assume the face/weights cache hits or bill its wall time to the GPU.
        # Unknown volume state: allow a cold download, including up to 25 GB. The CPU worker owns this pull.
        missing = cpu_download_gb if cpu_download_gb is not None else (0.0 if weights_cached else 25.0)
        # A first download has network + persistence latency; 50 MB/s is a planning assumption.
        tbdub_download = 15.0 + missing / 0.05 if missing > 0 else 0.0
        tbdub_cpu = tbdub_preprocessing_seconds(input_seconds) + tbdub_download
        cpu_download = 0.0

    for gpu in options:
        profile = profiles.get(gpu) or {}
        rate = float(gpus()[gpu]["usd_per_sec"])
        startup = float(profile.get("startup_seconds", 30 if cold_start else 2)) if cold_start else 2.0
        download = 0.0 if tbdub_cpu or weights_cached or cpu_download_gb is not None else weight_gb / max(0.01, float(profile.get("download_gbps", 0.15)))
        load = weight_gb / max(0.01, float(profile.get("load_gbps", 1.0)))
        speed = max(0.01, float(profile.get("generation_speed", 1.0)))
        generation = float(model.get("estimate_seconds", 0)) * workload * reference_speed / speed
        measured = measured_run(model, gpu, params)
        if measured:
            startup = float(measured["setup_seconds"]) if cold_start else 2.0
            load = float(measured.get("load_seconds", 0.0)) if cold_start else 0.0
            # A tier benchmark already measured this exact size: scaling its
            # generation time by the size factor again would under- or
            # over-estimate the price by 4-16x.
            factor = _workload_factor(
                model, params, input_seconds, include_size=not measured.get("_variant")
            )
            generation = float(measured["generation_seconds"]) * factor
        # The small Qwen benchmark exercised inference in isolation. Production also
        # reloads the volume, opens the checkpoint and stages the result. The first
        # short preset job hit its budget at 58.5 s using the 34.9 s benchmark alone.
        # Include staging and speech variability without affecting the amount billed.
        if model.get("id") == "qwen3-tts":
            if cold_start:
                startup += 12.0
            generation *= 1.25
        gpu_total = startup + download + load + generation
        total = gpu_total + cpu_download + tbdub_cpu
        gpu_cost = gpu_total * rate
        cpu_cost = cpu_download * config.WEIGHT_PREP_USD_PER_SECOND
        tbdub_cost = (tbdub_cpu + config.TBDUB_CPU_IDLE_SECONDS) * config.TBDUB_CPU_USD_PER_SECOND if tbdub_cpu else 0.0
        candidates.append(
            {
                "gpu": gpu,
                "startup_seconds": round(startup, 2),
                "download_seconds": round(download + cpu_download, 2),
                "load_seconds": round(load, 2),
                "generation_seconds": round(generation, 2),
                "total_seconds": round(total, 2),
                "gpu_seconds": round(gpu_total, 2),
                "gpu_cost_usd": round(gpu_cost, 6),
                "cpu_prep_seconds": round(cpu_download, 2),
                "cpu_prep_usd": round(cpu_cost, 6),
                "tbdub_cpu_seconds": round(tbdub_cpu, 2),
                "tbdub_weight_download_seconds": round(tbdub_download, 2),
                "tbdub_cpu_usd": round(tbdub_cost, 6),
                "cost_usd": round(gpu_cost + cpu_cost + tbdub_cost, 6),
                "measured": measured is not None,
            }
        )

    # Prefer evidence on the requested checkpoint to speculative throughput.
    # Bound the speed trade-off so saving a few cents can't make a job take much longer.
    ranked = [item for item in candidates if item["measured"]] or candidates
    fastest = min(item["gpu_seconds"] for item in ranked)
    within_latency = [item for item in ranked if item["gpu_seconds"] <= max(1.0, fastest * 1.6)]
    best = min(within_latency, key=lambda item: (item["cost_usd"], item["total_seconds"], item["gpu"]))
    best_measured = best["measured"]
    return {
        **best,
        "gpu_label": gpus()[best["gpu"]].get("label", best["gpu"]),
        "weights_gb": round(weight_gb, 2),
        "workload_factor": round(workload, 4),
        "estimate_kind": "measured_gpu_benchmark" if best_measured else ("unverified_cold_start_estimate" if cold_start and not weights_cached else "unverified_planning_estimate"),
        "profile_source": "successful real-GPU benchmark on this inference revision" if best_measured else planner.get("source", "unverified planning estimates"),
        "candidates": candidates,
    }


def default_gpu(model: Dict[str, Any]) -> str:
    return str(execution_plan(model)["gpu"])


def resolve_gpu(
    model: Dict[str, Any], requested: Optional[str] = None, params: Optional[Dict[str, Any]] = None
) -> str:
    """Resolve automatically; legacy ``requested`` is intentionally ignored."""
    del requested
    return str(execution_plan(model, params)["gpu"])


def price_usd(
    model: Dict[str, Any], gpu: Optional[str] = None, params: Optional[Dict[str, Any]] = None
) -> float:
    plan = execution_plan(model, params)
    if gpu:
        selected = next((item for item in plan["candidates"] if item["gpu"] == gpu), None)
        if selected is not None:
            return round(float(selected["cost_usd"]), 4)
    return round(float(plan["cost_usd"]), 4)


def public_catalog(missing_weights_gb=None) -> Dict[str, Any]:
    items = []
    available: Dict[str, bool] = {}
    for model in models():
        if not model_available(model):
            continue
        available[str(model.get("id"))] = True
        try:
            params = default_params(model)
            missing = missing_weights_gb(model, params) if missing_weights_gb else None
            plan = execution_plan(model, params, cpu_download_gb=missing)
        except Exception:  # noqa: BLE001
            # One broken catalog row must not take the whole model list down.
            continue
        entry = {k: v for k, v in model.items() if k not in ("weights", "gpu_options")}
        entry["params"] = resolved_params(model)
        entry["gpu"] = plan["gpu"]
        entry["gpu_resolved"] = plan["gpu"]
        entry["gpu_label"] = plan["gpu_label"]
        entry["gpu_options"] = []
        entry["gpu_selection"] = "automatic"
        entry["estimate_seconds"] = plan["total_seconds"]
        entry["generation_estimate_seconds"] = plan["generation_seconds"]
        entry["price_usd"] = round(float(plan["cost_usd"]), 4)
        entry["cost_breakdown"] = {
            key: plan[key]
            for key in ("startup_seconds", "download_seconds", "load_seconds", "generation_seconds", "total_seconds")
        }
        entry["estimate_kind"] = plan["estimate_kind"]
        entry["verification"] = model.get("verification", "unverified")
        entry["verified"] = entry["verification"] == "real-gpu"
        entry["weights_gb"] = round(weights_gb(model, params), 1)
        if missing is not None:
            entry["weight_cache"] = "first-run" if missing > 0 else "cached"
        items.append(entry)
    # A model that is enabled and running must not be announced as unsupported:
    # stale notes here are worse than no note (they contradict the catalog row).
    unsupported = {
        key: value
        for key, value in (_load().get("unsupported_features") or {}).items()
        if not available.get(str(key))
    }
    return {
        "models": items,
        "gpus": gpus(),
        "updated": _load().get("updated"),
        "version": _load().get("version"),
        "gpu_selection": "automatic_full_cost",
        "estimates_verified": False,
        "unsupported_features": unsupported,
    }


# ---------------------------------------------------------------- geometry


def _round(value: float, step: int = 32) -> int:
    return max(step, int(round(value / step)) * step)


def image_size(aspect: str, tier: str = "2k") -> tuple[int, int]:
    """Aspect + megapixel tier -> width/height on the model's 32 px grid."""
    mp = IMAGE_MEGAPIXELS.get(tier, 4.0)
    aw, ah = ASPECTS.get(aspect, (1, 1))
    ratio = aw / ah
    height = math.sqrt(mp * 1_000_000 / ratio)
    width = height * ratio
    width, height = _round(width), _round(height)
    # keep the long side inside 4096 px like the ComfyUI templates
    longest = max(width, height)
    if longest > 4096:
        scale = 4096 / longest
        width, height = _round(width * scale), _round(height * scale)
    return width, height


def video_size(aspect: str, resolution: str = "720p") -> tuple[int, int]:
    short = VIDEO_SHORT_SIDE.get(resolution, 720)
    aw, ah = ASPECTS.get(aspect, (16, 9))
    if aw >= ah:
        height = short
        width = short * aw / ah
    else:
        width = short
        height = short * ah / aw
    # H3 wants a 32 px grid; 720p 16:9 becomes 1280x736
    return _round(width), _round(height)


def video_frames(seconds: float, fps: int = 24) -> int:
    """H3 valid lengths are 17k + 5 frames (124 ≈ 5 s, 243 ≈ 10 s)."""
    raw = max(5, int(round(seconds * fps)))
    return raw + (5 - raw % 17) % 17


def video_fps() -> int:
    return 24


def parse_duration(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 5.0


def normalize_params(model: Dict[str, Any], raw: Dict[str, Any]) -> Dict[str, Any]:
    """Coerce and validate user params against the model schema."""
    raw = raw or {}
    params: Dict[str, Any] = {}
    for spec in resolved_params(model):
        key = spec["key"]
        value = raw.get(key, spec.get("default"))
        kind = spec.get("type")
        if kind in ("int",) and not isinstance(value, bool):
            try:
                value = int(float(value))
            except (TypeError, ValueError):
                value = int(spec.get("default") or 0)
            lo, hi = spec.get("min"), spec.get("max")
            if lo is not None:
                value = max(int(lo), value)
            if hi is not None:
                value = min(int(hi), value)
        elif kind == "float":
            try:
                value = float(value)
            except (TypeError, ValueError):
                value = float(spec.get("default") or 0)
            lo, hi = spec.get("min"), spec.get("max")
            if lo is not None:
                value = max(float(lo), value)
            if hi is not None:
                value = min(float(hi), value)
        elif kind == "bool":
            value = bool(value)
        elif kind == "seed":
            try:
                value = int(value)
            except (TypeError, ValueError):
                value = -1
        elif kind in ("enum", "text", "textarea"):
            value = "" if value is None else str(value)
            options = spec.get("options")
            if kind == "enum" and options and value not in options:
                value = spec.get("default") or options[0]
        params[key] = value

    if params.get("seed", -1) in (-1, None):
        import secrets

        params["seed"] = secrets.randbelow(2**32)
    return params


def size_for_model(model: Dict[str, Any], params: Dict[str, Any], first_image: Optional[tuple[int, int]] = None) -> tuple[int, int]:
    task = model.get("task")
    if task == "wan22":
        aspect = params.get("aspect", "16:9")
        sizes = {"16:9": (1280, 720), "9:16": (720, 1280), "1:1": (960, 960), "4:3": (1024, 768), "3:4": (768, 1024)}
        return sizes.get(aspect, (1280, 720))
    if task == "qwen_image":
        return image_size(params.get("aspect", "1:1"), params.get("size_hd", "2k"))
    if task in ("h3_video", "h3_extend", "h3_reference"):
        resolution = params.get("resolution") or params.get("resolution_max") or "720p"
        return video_size(params.get("aspect", "16:9"), resolution)
    if model.get("mode") == "edit":
        if first_image:
            w, h = first_image
            # cap at the selected megapixel tier, keep the source aspect
            tier = IMAGE_MEGAPIXELS.get(params.get("size", "2k"), 4.0)
            current = max(1.0, (w * h) / 1_000_000)
            scale = min(1.0, math.sqrt(tier / current))
            return _round(w * scale), _round(h * scale)
        return image_size("1:1", params.get("size", "2k"))
    return image_size(params.get("aspect", "1:1"), params.get("size", "2k"))


def missing_inputs(model: Dict[str, Any], inputs: Dict[str, List[Dict[str, Any]]]) -> List[str]:
    missing: List[str] = []
    for slot, rule in (model.get("inputs") or {}).items():
        items = inputs.get(slot) or []
        need = int(rule.get("min", 1 if rule.get("required") else 0))
        if len(items) < need:
            missing.append(slot)
    return missing


def requirements_text() -> Dict[str, str]:
    return {"image": "картинка", "first_frame": "первый кадр", "last_frame": "последний кадр", "audio": "аудио", "video": "видео"}
