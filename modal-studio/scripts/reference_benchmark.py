"""Explicit real-GPU H3 image-reference video measurement."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

import modal

from studio import config, downloads, registry, workflows
from studio.comfy import ComfyError, ComfyServer
from studio.modal_app import COMFY_IMAGE

app = modal.App("gaziyav-reference-benchmarks")
volume = modal.Volume.from_name(config.VOLUME_NAME, create_if_missing=True)
secret = modal.Secret.from_name("studio-secrets")
image = COMFY_IMAGE.add_local_file(str(Path(__file__).resolve()), "/root/reference_benchmark.py")


def benchmark(gpu: str) -> dict:
    started = time.time()
    config.ensure_dirs()
    volume.reload()
    model = registry.get_model("h3-video-ref-quick")
    reference = config.DATA_DIR / "benchmarks" / "qwen-image-2.1" / "A100-80GB-1k.png"
    if not model or not reference.is_file():
        raise RuntimeError("H3 reference model or its reference image is missing")
    params = {"aspect": "1:1", "resolution": "480p", "duration": 5, "audio": False, "steps": 4, "seed": 42}
    files = downloads.materialize(model, lambda stage, fraction: print(f"[weights] {stage} {fraction:.0%}"), params=params)
    config.COMFY_INPUT.mkdir(parents=True, exist_ok=True)
    reference_name = "qwen_reference.png"
    shutil.copyfile(reference, config.COMFY_INPUT / reference_name)
    server = ComfyServer()
    output = None
    try:
        server.start()
        width, height = registry.size_for_model(model, params)
        frames = registry.video_frames(5, registry.video_fps())
        graph = workflows.build_h3_reference(
            files=files,
            prompt="The same apple from the reference rotates gently on the white table, preserving its exact appearance, soft window light",
            width=width,
            height=height,
            frames=frames,
            fps=registry.video_fps(),
            steps=4,
            seed=42,
            prefix="h3_reference_benchmark",
            ref_images=[reference_name],
            audio=False,
        )
        queued = time.time()
        prompt_id = server.queue(graph)
        outputs = server.wait(prompt_id, timeout=1200)
        generation = time.time() - queued
        if not outputs:
            raise ComfyError("H3 Reference returned no output")
        item = outputs[0]
        source = config.COMFY_OUTPUT / item.get("subfolder", "") / item["filename"]
        if not source.is_file() or source.stat().st_size < 10_000:
            raise ComfyError("H3 Reference output is missing or empty")
        folder = config.DATA_DIR / "benchmarks" / model["id"]
        folder.mkdir(parents=True, exist_ok=True)
        output = folder / f"{gpu}.mp4"
        shutil.copyfile(source, output)
    finally:
        server.stop()
    volume.commit()
    total = time.time() - started
    record = {
        "model_id": model["id"],
        "gpu": gpu,
        "revision": "h3-reference-quick-int8-v1",
        "ok": True,
        "width": width,
        "height": height,
        "frames": frames,
        "steps": 4,
        "setup_seconds": round(max(0.0, total - generation), 3),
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
    def run():
        return benchmark(gpu)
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


WORKERS = {gpu: worker(gpu) for gpu in ("A100-80GB", "H100")}


@app.local_entrypoint()
def main(gpu: str = "H100") -> None:
    if gpu not in WORKERS:
        raise ValueError("Choose A100-80GB or H100 explicitly")
    print(json.dumps(WORKERS[gpu].remote(), indent=2))
