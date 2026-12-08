"""Explicit real-GPU TBDub Teacher measurements with shared CPU preprocessing."""

from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import numpy as np

import modal

from studio import config, registry, tbdub_engine
from studio.modal_app import TBDUB_IMAGE

app = modal.App("gaziyav-lipsync-benchmarks")
volume = modal.Volume.from_name(config.VOLUME_NAME, create_if_missing=True)
secret = modal.Secret.from_name("studio-secrets")
face_photo = Path("/root/benchmark-face.jpg") if Path(__file__).resolve() == Path("/root/lipsync_benchmark.py") else Path(__file__).resolve().parents[2] / "apps" / "web" / "public" / "model-checks" / "retouch.jpg"
image = TBDUB_IMAGE.add_local_file(str(face_photo), "/root/benchmark-face.jpg").add_local_file(str(Path(__file__).resolve()), "/root/lipsync_benchmark.py")
INPUT_DIR = config.DATA_DIR / "benchmarks" / "tbdub-input"


def pcm(path: Path) -> np.ndarray:
    import numpy as np

    data = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"])
    return np.frombuffer(data, dtype=np.float32)


def validate(output: Path, driving: Path) -> dict:
    import numpy as np

    probe = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(output)], text=True))
    streams = probe.get("streams") or []
    if not any(item.get("codec_type") == "video" for item in streams) or not any(item.get("codec_type") == "audio" for item in streams):
        raise RuntimeError("TBDub output is missing video or audio")
    hashed = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(output), "-map", "0:v:0", "-f", "framemd5", "-"], text=True)
    rows = [line for line in hashed.splitlines() if line.strip() and not line.startswith("#")]
    unique = len({line.rsplit(",", 1)[-1].strip() for line in rows})
    expected = pcm(driving)
    actual = pcm(output)
    count = min(len(expected), len(actual))
    correlation = float(np.corrcoef(expected[:count], actual[:count])[0, 1]) if count > 1000 else 0.0
    duration = float((probe.get("format") or {}).get("duration") or 0)
    if len(rows) < 100 or unique < int(len(rows) * 0.95) or correlation < 0.95 or not 4.5 <= duration <= 6:
        raise RuntimeError(f"Invalid TBDub media: frames={len(rows)}, unique={unique}, correlation={correlation}, duration={duration}")
    return {"duration_seconds": round(duration, 3), "frames": len(rows), "unique_frames": unique, "audio_correlation": round(correlation, 5)}


@app.function(image=image, volumes={"/data": volume}, secrets=[secret], timeout=900, cpu=4, memory=32768, min_containers=0, buffer_containers=0, scaledown_window=2)
def prepare() -> dict:
    config.ensure_dirs()
    volume.reload()
    INPUT_DIR.mkdir(parents=True, exist_ok=True)
    video = INPUT_DIR / "source.mp4"
    driving = INPUT_DIR / "driving.wav"
    if not video.is_file():
        subprocess.run([
            "ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=0x4a4a4a:s=720x1280:r=25:d=5",
            "-loop", "1", "-i", "/root/benchmark-face.jpg",
            "-filter_complex", "[1:v]scale=480:480[f];[0:v][f]overlay=x='120+40*sin(t)':y='400+20*cos(t)':shortest=1,format=yuv420p[v]",
            "-map", "[v]", "-t", "5", "-c:v", "libx264", "-preset", "veryfast", str(video),
        ], check=True)
    if not driving.is_file():
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=5", "-af", "vibrato=f=5:d=0.5", "-ar", "16000", "-ac", "1", str(driving)], check=True)
    cache = INPUT_DIR / "preprocess.pkl"
    tbdub_engine.preprocess(video=str(video), output_dir=INPUT_DIR / "preprocess", cache_path=cache, timeout_seconds=900)
    volume.commit()
    return {"video": str(video), "audio": str(driving), "cache": str(cache)}


def benchmark(gpu: str, variant: str) -> dict:
    started = time.time()
    config.ensure_dirs()
    volume.reload()
    if variant not in ("teacher", "student"):
        raise ValueError("Choose teacher or student")
    model = registry.get_model(f"tbdub-{variant}")
    if not model:
        raise RuntimeError(f"TBDub {variant} is missing")
    output = config.DATA_DIR / "benchmarks" / model["id"] / f"{gpu}.mp4"
    timings = []
    result = tbdub_engine.run(
        video=str(INPUT_DIR / "source.mp4"),
        audio=str(INPUT_DIR / "driving.wav"),
        out_path=output,
        steps=30 if variant == "teacher" else 2,
        mode=variant,
        preprocess_cache=str(INPUT_DIR / "preprocess.pkl"),
        benchmark_hook=timings.append,
    )
    media = validate(output, INPUT_DIR / "driving.wav")
    total = time.time() - started
    load = sum(float(item.get("seconds") or 0) for item in timings if item.get("phase") == "model_load")
    generation = float(result["seconds"])
    record = {
        "model_id": model["id"],
        "gpu": gpu,
        "revision": f"tbdub-{variant}-bf16-{30 if variant == 'teacher' else 2}step-v1",
        "ok": True,
        "steps": 30 if variant == "teacher" else 2,
        "setup_seconds": round(max(0.0, total - load - generation), 3),
        "load_seconds": round(load, 3),
        "generation_seconds": round(generation, 3),
        "total_seconds": round(total, 3),
        "cost_usd": round(total * float(registry.gpus()[gpu]["usd_per_sec"]), 6),
        "bytes": output.stat().st_size,
        **media,
        "measured_at": int(time.time()),
    }
    target = output.with_suffix(".json")
    temporary = target.with_suffix(".part")
    temporary.write_text(json.dumps(record, indent=2), encoding="utf-8")
    temporary.replace(target)
    volume.commit()
    return record


def worker(gpu: str):
    def run(variant: str = "teacher"):
        return benchmark(gpu, variant)
    name = f"benchmark_{gpu.replace('-', '_').lower()}"
    run.__name__ = name
    run.__qualname__ = name
    globals()[name] = run
    return app.function(image=image, gpu=gpu, volumes={"/data": volume}, secrets=[secret], timeout=1800, min_containers=0, buffer_containers=0, max_containers=1, scaledown_window=2)(run)


WORKERS = {gpu: worker(gpu) for gpu in ("L40S", "A100-40GB", "A100-80GB", "H100")}


@app.local_entrypoint()
def main(gpu: str = "", prepare_inputs: bool = False, variant: str = "teacher") -> None:
    if prepare_inputs:
        print(json.dumps(prepare.remote(), indent=2))
        return
    if gpu not in WORKERS:
        raise ValueError("Use --prepare-inputs or choose L40S, A100-40GB, A100-80GB or H100 explicitly")
    print(json.dumps(WORKERS[gpu].remote(variant), indent=2))
