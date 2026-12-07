"""Explicit real-GPU H3 video measurements on the persistent Volume.

Covers the visible H3 video models (quick generation and the Extend
adapter). The revision written here must match `benchmark_revision` in
studio/models.json, otherwise `registry.measured_run()` ignores the
measurement and the price estimate falls back to the planner profiles.

Run, for example:

    modal run scripts/video_benchmark.py --gpu H100 --model h3-video-extend
"""

from __future__ import annotations

import json
import shutil
import subprocess
import time
from pathlib import Path

import modal

from studio import config, downloads, registry, video_extend, workflows
from studio.comfy import ComfyError, ComfyServer
from studio.modal_app import COMFY_IMAGE

VIDEO_MODELS = {
    "h3-video-quick": {"revision": "h3-video-quick-int8-turbo8-v1"},
    "h3-video-extend": {"revision": "h3-video-extend-int8-turbo8-v1"},
}

app = modal.App("gaziyav-video-benchmarks")
volume = modal.Volume.from_name(config.VOLUME_NAME, create_if_missing=True)
secret = modal.Secret.from_name("studio-secrets")
image = COMFY_IMAGE.add_local_file(str(Path(__file__).resolve()), "/root/video_benchmark.py")
EXTEND_INPUT_DIR = config.DATA_DIR / "benchmarks" / "extend-input"

PROMPT = (
    "A photorealistic red apple rotates gently on a clean white ceramic table, "
    "soft window light, fixed camera. Audio: quiet room tone and a soft gentle rotation whoosh."
)


def media_info(path: Path) -> dict:
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
        check=True,
        capture_output=True,
        text=True,
    )
    data = json.loads(probe.stdout)
    streams = data.get("streams") or []
    video = next((item for item in streams if item.get("codec_type") == "video"), None)
    audio = next((item for item in streams if item.get("codec_type") == "audio"), None)
    if not video or not audio:
        raise ComfyError("H3 Quick output is missing video or native audio")
    hashed = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:v:0", "-f", "framemd5", "-"],
        check=True,
        capture_output=True,
        text=True,
    )
    rows = [line for line in hashed.stdout.splitlines() if line.strip() and not line.startswith("#")]
    unique = len({line.rsplit(",", 1)[-1].strip() for line in rows})
    duration = float((data.get("format") or {}).get("duration") or 0)
    if len(rows) < 100 or unique < int(len(rows) * 0.95) or not 4.5 <= duration <= 6:
        raise ComfyError(f"H3 produced invalid media: frames={len(rows)}, unique={unique}, duration={duration}")
    return {
        "duration_seconds": round(duration, 3),
        "frames": len(rows),
        "unique_frames": unique,
        "width": int(video.get("width") or 0),
        "height": int(video.get("height") or 0),
        "audio_channels": int(audio.get("channels") or 0),
    }


def extend_source() -> Path:
    """A short synthetic source clip for the Extend adapter."""
    EXTEND_INPUT_DIR.mkdir(parents=True, exist_ok=True)
    source = EXTEND_INPUT_DIR / "source.mp4"
    if not source.is_file():
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=5",
                "-f", "lavfi", "-i", "sine=frequency=220:duration=5",
                "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-shortest", str(source),
            ],
            check=True,
        )
    return source


def benchmark(gpu: str, model_id: str) -> dict:
    if model_id not in VIDEO_MODELS:
        raise ValueError(f"Unknown video model {model_id}")
    spec = VIDEO_MODELS[model_id]
    started = time.time()
    config.ensure_dirs()
    volume.reload()
    model = registry.get_model(model_id)
    if not model:
        raise RuntimeError(f"{model_id} is missing")
    params = {
        "aspect": "16:9",
        "resolution": "480p",
        "duration": 5,
        "audio": True,
        "steps": 8,
        "seed": 42,
    }
    files = downloads.materialize(model, lambda stage, fraction: print(f"[weights] {stage} {fraction:.0%}"), params=params)
    server = ComfyServer()
    output = None
    try:
        server.start()
        first_frame = None
        last_frame = None
        source_video = None
        if model_id == "h3-video-extend":
            # The Extend adapter starts from the last frame of a source clip.
            source_video = extend_source()
            config.COMFY_INPUT.mkdir(parents=True, exist_ok=True)
            extend_info = video_extend.prepare_h3_input(
                video=source_video,
                comfy_input=config.COMFY_INPUT,
                job_id=f"benchmark_{gpu.replace('-', '_').lower()}",
                resolution=str(params.get("resolution") or "480p"),
            )
            first_frame = extend_info["first_frame"]
            params["aspect"] = extend_info["aspect"]
        width, height = registry.size_for_model(model, params)
        frames = registry.video_frames(5, registry.video_fps())
        graph = workflows.build_h3_video(
            files=files,
            prompt=PROMPT,
            width=width,
            height=height,
            frames=frames,
            fps=registry.video_fps(),
            steps=int(params["steps"]),
            seed=42,
            prefix=f"h3_benchmark_{gpu.replace('-', '_').lower()}_{model_id.replace('-', '_')}",
            first_frame=first_frame,
            last_frame=last_frame,
            audio=bool(params.get("audio", True)),
        )
        queued = time.time()
        prompt_id = server.queue(graph)
        outputs = server.wait(prompt_id, timeout=1200)
        generation = time.time() - queued
        if not outputs:
            raise ComfyError(f"{model_id} returned no output")
        item = outputs[0]
        source = config.COMFY_OUTPUT / item.get("subfolder", "") / item.get("filename")
        if not source.is_file() or source.stat().st_size < 100_000:
            raise ComfyError(f"{model_id} output is missing or empty")
        folder = config.DATA_DIR / "benchmarks" / model["id"]
        folder.mkdir(parents=True, exist_ok=True)
        output = folder / f"{gpu}.mp4"
        shutil.move(str(source), str(output))
        if source_video is not None:
            # The Extend adapter also stitches source and generated video.
            video_extend.stitch(
                source=source_video,
                generated=output,
                out_path=folder / f"{gpu}-extended.mp4",
            )
    finally:
        server.stop()
    volume.commit()
    total = time.time() - started
    record = {
        "model_id": model["id"],
        "gpu": gpu,
        "revision": spec["revision"],
        "ok": True,
        "steps": 8,
        "resolution": "480p",
        "duration": 5,
        "setup_seconds": round(max(0.0, total - generation), 3),
        "load_seconds": 0.0,
        "generation_seconds": round(generation, 3),
        "total_seconds": round(total, 3),
        "cost_usd": round(total * float(registry.gpus()[gpu]["usd_per_sec"]), 6),
        "bytes": output.stat().st_size,
        **media_info(output),
        "measured_at": int(time.time()),
    }
    target = output.with_suffix(".json")
    temporary = target.with_suffix(".part")
    temporary.write_text(json.dumps(record, indent=2), encoding="utf-8")
    temporary.replace(target)
    volume.commit()
    return record


def worker(gpu: str):
    def run(model_id: str = "h3-video-quick"):
        return benchmark(gpu, model_id)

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
        scaledown_window=2,
        serialized=True,
    )(run)


WORKERS = {gpu: worker(gpu) for gpu in ("L40S", "A100-80GB", "H100")}


@app.local_entrypoint()
def main(gpu: str = "L40S", model: str = "h3-video-quick") -> None:
    if gpu not in WORKERS:
        raise ValueError("Choose L40S, A100-80GB or H100 explicitly")
    if model not in VIDEO_MODELS:
        raise ValueError(f"Choose a model: {', '.join(VIDEO_MODELS)}")
    print(json.dumps(WORKERS[gpu].remote(model), indent=2))
