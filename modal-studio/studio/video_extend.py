"""Real H3 i2v extension adapter: last frame -> generation -> A/V stitching."""

from __future__ import annotations

import subprocess
import time
from pathlib import Path
from typing import Any, Dict, Optional

from . import registry
from .store import probe_file


def _fps(value: Any, default: float = 24.0) -> float:
    try:
        text = str(value or "")
        if "/" in text:
            numerator, denominator = text.split("/", 1)
            rate = float(numerator) / float(denominator)
        else:
            rate = float(text)
        return rate if rate > 0 else default
    except (TypeError, ValueError, ZeroDivisionError):
        return default


def _execute(command: list[str], *, timeout_seconds: float, should_stop=None) -> str:
    proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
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
                raise TimeoutError("FFmpeg превысил лимит Extend adapter")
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
        raise RuntimeError(f"FFmpeg Extend failed: {(output or '')[-1600:]}")
    return output


def prepare_h3_input(
    *,
    video: Path,
    comfy_input: Path,
    job_id: str,
    resolution: str,
    timeout_seconds: float = 120,
    should_stop=None,
) -> Dict[str, Any]:
    """Extract the actual source last frame and derive H3-compatible geometry."""
    info = probe_file(video)
    if not info.get("width") or not info.get("height"):
        raise ValueError("Не удалось определить размер исходного видео")
    source_ratio = float(info["width"]) / float(info["height"])
    aspect = min(registry.ASPECTS, key=lambda key: abs(source_ratio - registry.ASPECTS[key][0] / registry.ASPECTS[key][1]))
    width, height = registry.video_size(aspect, resolution)
    frame_name = f"job_{job_id}_extend_last.png"
    target = comfy_input / frame_name
    target.parent.mkdir(parents=True, exist_ok=True)
    command = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-sseof",
        "-0.1",
        "-i",
        str(video),
        "-frames:v",
        "1",
        "-update",
        "1",
        str(target),
    ]
    _execute(command, timeout_seconds=timeout_seconds, should_stop=should_stop)
    if not target.exists() or target.stat().st_size == 0:
        raise RuntimeError("Не удалось извлечь последний кадр исходного видео")
    return {
        "first_frame": frame_name,
        "aspect": aspect,
        "width": width,
        "height": height,
        "fps": _fps(info.get("fps")),
        "source_duration": float(info.get("duration") or 0),
    }


def stitch(
    *,
    source: Path,
    generated: Path,
    out_path: Path,
    timeout_seconds: float = 300,
    should_stop=None,
) -> Dict[str, Any]:
    """Drop the duplicated first generated frame and concatenate both A/V."""
    source_info = probe_file(source)
    generated_info = probe_file(generated)
    fps = _fps(source_info.get("fps"))
    generated_fps = _fps(generated_info.get("fps"))
    source_duration = float(source_info.get("duration") or 0)
    generated_duration = float(generated_info.get("duration") or 0)
    if source_duration <= 0 or generated_duration <= 1.0 / generated_fps:
        raise ValueError("Некорректная длительность исходного или сгенерированного видео")
    width = int(source_info.get("width") or 0)
    height = int(source_info.get("height") or 0)
    if width <= 0 or height <= 0:
        raise ValueError("Не удалось определить размер исходного видео")

    base_audio = "0" if source_info.get("channels") else "2"
    generated_audio = "1" if generated_info.get("channels") else "3"
    duplicate_seconds = 1.0 / generated_fps
    filters = (
        f"[0:v]setpts=PTS-STARTPTS,fps={fps:.6f},scale={width}:{height}:flags=lanczos,format=yuv420p[basev];"
        f"[1:v]trim=start_frame=1,setpts=PTS-STARTPTS,fps={fps:.6f},"
        f"scale={width}:{height}:flags=lanczos,format=yuv420p[extv];"
        "[basev][extv]concat=n=2:v=1:a=0[outv];"
    )
    if base_audio == "0":
        filters += "[0:a]aresample=48000,asetpts=PTS-STARTPTS[basea];"
    else:
        filters += f"[2:a]atrim=duration={source_duration:.6f},aresample=48000,asetpts=PTS-STARTPTS[basea];"
    if generated_audio == "1":
        filters += f"[1:a]atrim=start={duplicate_seconds:.6f},aresample=48000,asetpts=PTS-STARTPTS[exta];"
    else:
        filters += f"[3:a]atrim=duration={generated_duration:.6f},aresample=48000,asetpts=PTS-STARTPTS[exta];"
    filters += "[basea][exta]concat=n=2:v=0:a=1[outa]"

    out_path.parent.mkdir(parents=True, exist_ok=True)
    total_duration = source_duration + generated_duration - duplicate_seconds
    command = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-i",
        str(source),
        "-i",
        str(generated),
        "-f",
        "lavfi",
        "-i",
        "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=channel_layout=stereo:sample_rate=48000",
        "-filter_complex",
        filters,
        "-map",
        "[outv]",
        "-map",
        "[outa]",
        "-t",
        f"{total_duration:.6f}",
        "-c:v",
        "libx264",
        "-crf",
        "18",
        "-preset",
        "medium",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        str(out_path),
    ]
    _execute(command, timeout_seconds=timeout_seconds, should_stop=should_stop)
    if not out_path.exists() or out_path.stat().st_size < 1024:
        raise RuntimeError("Extend adapter не создал склеенный видеофайл")
    return {
        "path": str(out_path),
        "source_seconds": source_duration,
        "generated_seconds": generated_duration,
        "duplicate_frame_seconds": duplicate_seconds,
        "seconds": total_duration,
    }
