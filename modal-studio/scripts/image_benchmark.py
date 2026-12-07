"""Explicit real-GPU image measurements on the persistent Volume.

Covers every visible image model of the catalogue. The revision written here
must match `benchmark_revision` in studio/models.json, otherwise
`registry.measured_run()` ignores the measurement and the price estimate
falls back to the (much higher) planner profiles.

Run, for example:

    modal run scripts/image_benchmark.py --gpu H100 --model h3-image-quick --size 1k
"""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

import modal

from studio import config, downloads, registry, workflows
from studio.comfy import ComfyError, ComfyServer
from studio.modal_app import COMFY_IMAGE

# model id -> revision, size parameter, workflow builder, needs a reference image
IMAGE_MODELS = {
    "qwen-image-2.1": {
        "revision": "qwen-image-2.1-bf16-v1",
        "size_key": "size_hd",
        "workflow": "qwen_image",
        "edit": False,
    },
    "h3-image-quick": {
        "revision": "h3-image-quick-int8-v1",
        "size_key": "size",
        "workflow": "h3_image",
        "edit": False,
    },
    "h3-image-edit-quick": {
        "revision": "h3-image-edit-quick-int8-v1",
        "size_key": "size",
        "workflow": "h3_image",
        "edit": True,
    },
}

app = modal.App("gaziyav-image-benchmarks")
volume = modal.Volume.from_name(config.VOLUME_NAME, create_if_missing=True)
secret = modal.Secret.from_name("studio-secrets")
REFERENCE_PHOTO = (
    Path("/root/benchmark-photo.jpg")
    if Path(__file__).resolve() == Path("/root/image_benchmark.py")
    else Path(__file__).resolve().parents[2] / "gaziyav-modal" / "apps" / "web" / "public" / "faces" / "hero.jpg"
)
image = (
    COMFY_IMAGE.add_local_file(str(Path(__file__).resolve()), "/root/image_benchmark.py")
    .add_local_file(str(REFERENCE_PHOTO), "/root/benchmark-photo.jpg")
)

PROMPT = (
    "A photorealistic red apple on a clean white ceramic table, soft window light, "
    "natural skin-like surface detail"
)
NEGATIVE = "text, watermark, logo, blurry, deformed"


def benchmark(gpu: str, model_id: str, size: str, steps: int) -> dict:
    if model_id not in IMAGE_MODELS:
        raise ValueError(f"Unknown image model {model_id}")
    spec = IMAGE_MODELS[model_id]
    started = time.time()
    config.ensure_dirs()
    volume.reload()
    model = registry.get_model(model_id)
    if not model:
        raise RuntimeError(f"{model_id} is missing")
    params = {"aspect": "1:1", spec["size_key"]: size, "steps": steps, "seed": 42}
    files = downloads.materialize(model, lambda stage, fraction: print(f"[weights] {stage} {fraction:.0%}"), params=params)
    images: list[str] = []
    if spec["edit"]:
        # The edit model works on a reference image: use the packaged photo.
        config.COMFY_INPUT.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(REFERENCE_PHOTO, config.COMFY_INPUT / "benchmark_edit_input.jpg")
        images = ["benchmark_edit_input.jpg"]
    server = ComfyServer()
    output = None
    try:
        server.start()
        width, height = registry.size_for_model(model, params)
        if spec["workflow"] == "qwen_image":
            graph = workflows.build_qwen_image(
                files=files,
                prompt=PROMPT,
                negative=NEGATIVE,
                width=width,
                height=height,
                steps=steps,
                seed=42,
                prefix=f"qwen_benchmark_{gpu.replace('-', '_').lower()}_{size}",
            )
        else:
            graph = workflows.build_h3_image(
                files=files,
                prompt=PROMPT,
                width=width,
                height=height,
                steps=steps,
                seed=42,
                prefix=f"h3_image_benchmark_{gpu.replace('-', '_').lower()}_{size}",
                images=images,
            )
        queued = time.time()
        prompt_id = server.queue(graph)
        outputs = server.wait(prompt_id, timeout=1200)
        generation = time.time() - queued
        if not outputs:
            raise ComfyError(f"{model_id} returned no output")
        item = outputs[0]
        source = config.COMFY_OUTPUT / item.get("subfolder", "") / item.get("filename")
        if not source.is_file() or source.stat().st_size < 10_000:
            raise ComfyError(f"{model_id} output is missing or empty")
        folder = config.DATA_DIR / "benchmarks" / model["id"]
        folder.mkdir(parents=True, exist_ok=True)
        output = folder / f"{gpu}-{size}.png"
        shutil.copyfile(source, output)
    finally:
        server.stop()
    volume.commit()
    total = time.time() - started
    record = {
        "model_id": model["id"],
        "gpu": gpu,
        "revision": spec["revision"],
        "ok": True,
        "width": width,
        "height": height,
        "size": size,
        "steps": steps,
        "setup_seconds": round(max(0.0, total - generation), 3),
        "load_seconds": 0.0,
        "generation_seconds": round(generation, 3),
        "total_seconds": round(total, 3),
        "cost_usd": round(total * float(registry.gpus()[gpu]["usd_per_sec"]), 6),
        "bytes": output.stat().st_size,
        "measured_at": int(time.time()),
    }
    target = output.with_suffix(".json")
    temporary = target.with_suffix(".part")
    temporary.write_text(json.dumps(record, indent=2), encoding="utf-8")
    temporary.replace(target)
    volume.commit()
    return record


def worker(gpu: str):
    def run(model_id: str = "qwen-image-2.1", size: str = "1k", steps: int = 20):
        return benchmark(gpu, model_id, size, steps)

    name = f"benchmark_{gpu.replace('-', '_').lower()}"
    run.__name__ = name
    run.__qualname__ = name
    globals()[name] = run
    return app.function(
        image=image,
        gpu=gpu,
        volumes={"/data": volume},
        secrets=[secret],
        timeout=1800,
        min_containers=0,
        buffer_containers=0,
        max_containers=1,
        scaledown_window=30,
        serialized=True,
    )(run)


WORKERS = {gpu: worker(gpu) for gpu in ("A100-80GB", "H100", "L40S", "A100-40GB")}


def catalogue_steps(model_id: str) -> int:
    """The catalogue's own step count.

    A record measured at other steps prices every default job wrong, because the
    estimate scales generation time by the requested steps.
    """
    model = registry.get_model(model_id) or {}
    return int((model.get("defaults") or {}).get("steps") or 20)


@app.local_entrypoint()
def main(gpu: str = "H100", model: str = "qwen-image-2.1", size: str = "1k", steps: int = 0) -> None:
    if gpu not in WORKERS:
        raise ValueError("Choose an explicit GPU: A100-80GB, H100, L40S or A100-40GB")
    if model not in IMAGE_MODELS:
        raise ValueError(f"Choose a model: {', '.join(IMAGE_MODELS)}")
    if size not in ("1k", "2k", "4k"):
        raise ValueError("Choose 1k, 2k or 4k")
    if steps <= 0:
        steps = catalogue_steps(model)
    if steps < 1 or steps > 50:
        raise ValueError("Steps must be between 1 and 50")
    print(json.dumps(WORKERS[gpu].remote(model, size, steps), indent=2))
