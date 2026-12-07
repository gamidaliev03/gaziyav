"""Real Qwen3-TTS GPU measurements on the app's persistent Volume.

Run explicitly, for example: ``modal run scripts/gpu_benchmark.py --gpus L4``.
No benchmark is started by Gaziyav or by importing this file.
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import modal

from studio import config, downloads, registry, tts_engine
from studio.modal_app import TTS_IMAGE

app = modal.App("gaziyav-gpu-benchmarks")
volume = modal.Volume.from_name(config.VOLUME_NAME, create_if_missing=True)
secret = modal.Secret.from_name("studio-secrets")
image = TTS_IMAGE.add_local_file(str(Path(__file__).resolve()), "/root/gpu_benchmark.py")


def benchmark(gpu: str) -> dict:
    started = time.time()
    model = registry.get_model("qwen3-tts")
    if not model:
        raise RuntimeError("Qwen3 TTS is missing")
    params = {
        "tts_mode": "design",
        "tts_text": "Welcome to today's program. I hope this voice feels natural and engaging.",
        "tts_language": "English",
        "tts_instruct": "A warm and rounded adult female voice, calm, measured delivery. Speak natural English with clear pronunciation.",
    }
    downloads.materialize(model, lambda _stage, _fraction: None, params=params)
    output = config.DATA_DIR / "benchmarks" / model["id"] / f"{gpu}.wav"
    result = tts_engine.synthesize(
        text=params["tts_text"],
        language=params["tts_language"],
        mode="design",
        instruct=params["tts_instruct"],
        out_path=output,
    )
    if not output.is_file() or output.stat().st_size <= 1000 or float(result.get("duration", 0)) <= 0:
        raise RuntimeError("Benchmark produced no usable audio")
    total = time.time() - started
    record = {
        "model_id": model["id"],
        "gpu": gpu,
        "revision": tts_engine.INFERENCE_REVISION,
        "ok": True,
        "setup_seconds": round(max(0, total - float(result["load_seconds"]) - float(result["generation_seconds"])), 3),
        "load_seconds": result["load_seconds"],
        "generation_seconds": result["generation_seconds"],
        "total_seconds": round(total, 3),
        "cost_usd": round(total * float(registry.gpus()[gpu]["usd_per_sec"]), 6),
        "audio_seconds": result["duration"],
        "precision": result["precision"],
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
    run.__name__ = f"benchmark_{gpu.replace('-', '_').lower()}"
    run.__qualname__ = run.__name__
    globals()[run.__name__] = run
    return app.function(
        image=image,
        gpu=gpu,
        volumes={"/data": volume},
        secrets=[secret],
        timeout=900,
        min_containers=0,
        buffer_containers=0,
        scaledown_window=30,
        serialized=True,
    )(run)


WORKERS = {gpu: worker(gpu) for gpu in registry.gpus()}


@app.local_entrypoint()
def main(gpus: str = "") -> None:
    selected = [gpu.strip() for gpu in gpus.split(",") if gpu.strip()]
    if not selected:
        raise ValueError("Choose benchmark GPUs explicitly, for example --gpus L4")
    for gpu in selected:
        if gpu not in WORKERS:
            raise ValueError(f"Unknown GPU {gpu}")
        print(json.dumps(WORKERS[gpu].remote(), indent=2))
