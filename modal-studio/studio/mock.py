"""Local mock generator: lets the whole UI work without a GPU or Modal.

It produces real PNG/MP4/WAV files so uploads, previews, chaining and cost
accounting behave exactly like the deployed version.
"""

from __future__ import annotations

import math
import random
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import config, registry
from .store import asset_descriptor, now

FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/System/Library/Fonts/Helvetica.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
]

PALETTES = [
    ((18, 24, 38), (64, 110, 255), (120, 220, 255)),
    ((32, 18, 24), (255, 94, 138), (255, 190, 120)),
    ((16, 30, 26), (46, 204, 160), (170, 255, 210)),
    ((28, 20, 40), (160, 110, 255), (255, 170, 240)),
]


def _font(size: int):
    from PIL import ImageFont

    for path in FONT_CANDIDATES:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:  # noqa: BLE001
                continue
    return ImageFont.load_default()


def _wrap(draw, text: str, font, width: int) -> List[str]:
    words = text.replace("\n", " \n ").split(" ")
    lines: List[str] = []
    line = ""
    for word in words:
        if word == "\n":
            lines.append(line)
            line = ""
            continue
        candidate = (line + " " + word).strip()
        if draw.textlength(candidate, font=font) <= width:
            line = candidate
        else:
            if line:
                lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines[:14]


def _image(job: Dict[str, Any], out: Path) -> Dict[str, Any]:
    from PIL import Image, ImageDraw, ImageFilter

    model = registry.get_model(job["model_id"]) or {}
    params = job["params"]
    width, height = registry.size_for_model(model, params)
    width, height = min(width, 1536), min(height, 1536)
    seed = int(params.get("seed") or 0)
    background, accent, glow = PALETTES[seed % len(PALETTES)]

    image = Image.new("RGB", (width, height), background)
    draw = ImageDraw.Draw(image)
    # soft diagonal glow
    for i in range(48):
        alpha = int(2.2 * (48 - i))
        draw.line(
            [(0, int(height * 0.15) + i * 8), (width, int(height * 0.42) + i * 8)],
            fill=tuple(min(255, c + alpha // 3) for c in background),
            width=10,
        )
    halo = Image.new("RGB", (width, height), (0, 0, 0))
    hdraw = ImageDraw.Draw(halo)
    for radius, color in ((int(width * 0.42), accent), (int(width * 0.22), glow)):
        hdraw.ellipse(
            [width // 2 - radius, height // 3 - radius, width // 2 + radius, height // 3 + radius],
            fill=color,
        )
    halo = halo.filter(ImageFilter.GaussianBlur(80))
    image = Image.blend(image, halo, 0.35)
    draw = ImageDraw.Draw(image)

    title_font = _font(max(20, width // 34))
    body_font = _font(max(16, width // 54))
    small_font = _font(max(12, width // 80))

    draw.text((width * 0.06, height * 0.07), "MOCK · " + (model.get("title") or job["model_id"]), font=title_font, fill=(255, 255, 255))
    draw.text(
        (width * 0.06, height * 0.07 + width // 26),
        f"{width}×{height} · seed {seed}",
        font=small_font,
        fill=tuple(min(255, c + 120) for c in background),
    )

    prompt = str(params.get("prompt") or "no prompt")
    lines = _wrap(draw, prompt, body_font, int(width * 0.86))
    y = height * 0.62
    for line in lines:
        draw.text((width * 0.06, y), line, font=body_font, fill=(238, 242, 255))
        y += body_font.size * 1.45

    draw.text((width * 0.06, height * 0.93), "local mock · подключи Modal, чтобы получить настоящую модель", font=small_font, fill=(170, 180, 200))
    out.parent.mkdir(parents=True, exist_ok=True)
    image.save(out, "PNG", optimize=True)
    return {"width": width, "height": height, "kind": "image"}


def _video(job: Dict[str, Any], out: Path) -> Dict[str, Any]:
    model = registry.get_model(job["model_id"]) or {}
    params = job["params"]
    width, height = registry.video_size(params.get("aspect", "16:9"), params.get("resolution", "720p"))
    width, height = min(width, 1280), min(height, 736)
    if width % 2:
        width -= 1
    if height % 2:
        height -= 1
    duration = registry.parse_duration(params.get("duration", 5))
    duration = min(duration, 6.0)
    audio = bool(params.get("audio", True))
    palette = PALETTES[int(params.get("seed") or 0) % len(PALETTES)]
    c0 = "0x%02x%02x%02x" % palette[0]
    c1 = "0x%02x%02x%02x" % palette[1]

    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-f", "lavfi", "-i", f"gradients=s={width}x{height}:c0={c0}:c1={c1}:x0=0:y0=0:x1={width}:y1={height}:speed=0.06:d={duration}:r=24",
    ]
    if audio:
        cmd += ["-f", "lavfi", "-i", f"sine=frequency=220:sample_rate=44100:duration={duration}"]
    cmd += ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
    if audio:
        cmd += ["-c:a", "aac", "-b:a", "96k", "-shortest"]
    cmd += [str(out)]
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(cmd, check=True, timeout=120)
    return {"width": width, "height": height, "duration": round(duration, 2), "kind": "video"}


def _tts(job: Dict[str, Any], out: Path) -> Dict[str, Any]:
    text = str(job["params"].get("tts_text") or "").strip()[:600]
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".aiff")
    say = shutil.which("say")
    made = False
    if say and text:
        try:
            subprocess.run([say, "-o", str(tmp), text], check=True, timeout=60)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp), "-ar", "24000", "-ac", "1", str(out)],
                check=True,
                timeout=60,
            )
            made = True
        except Exception:  # noqa: BLE001
            made = False
        finally:
            tmp.unlink(missing_ok=True)
    if not made:
        seconds = max(1.0, min(8.0, len(text) / 14))
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-f", "lavfi", "-i", f"sine=frequency=320:duration={seconds}",
                "-ar", "24000", "-ac", "1", str(out),
            ],
            check=True,
            timeout=60,
        )
    duration = 0.0
    try:
        from .store import probe_file

        duration = float(probe_file(out).get("duration") or 0)
    except Exception:  # noqa: BLE001
        pass
    return {"kind": "audio", "duration": duration}


def _lipsync(job: Dict[str, Any], out: Path) -> Dict[str, Any]:
    video = (job["inputs"].get("video") or [{}])[0].get("rel")
    audio = (job["inputs"].get("audio") or [{}])[0].get("rel")
    if not video or not audio:
        raise RuntimeError("Для липсинка нужны видео и аудио")
    from .store import resolve_rel

    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", str(resolve_rel(video)),
            "-i", str(resolve_rel(audio)),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart",
            str(out),
        ],
        check=True,
        timeout=300,
    )
    info = {"kind": "video"}
    try:
        from .store import probe_file

        info.update({k: v for k, v in probe_file(out).items() if k in ("width", "height", "duration")})
    except Exception:  # noqa: BLE001
        pass
    return info


def run_job(job_id: str, runtime) -> None:
    job = runtime.store.get(job_id)
    if not job or job.get("status") == "canceled":
        return
    started = time.time()
    runtime.store.update(job_id, status="running", started_at=now(), stage="Готовлю", progress=0.05)
    try:
        model = registry.get_model(job["model_id"]) or {}
        task = job["task"]
        config.ensure_dirs()
        folder = config.OUT_DIR / job_id
        folder.mkdir(parents=True, exist_ok=True)

        stages = ["Готовлю", "Считаю", "Собираю файл"]
        for index, stage in enumerate(stages):
            if runtime.store.get(job_id).get("cancel_requested"):
                runtime.store.update(job_id, status="canceled", finished_at=now(), stage="Отменено", progress=0)
                return
            runtime.store.update(job_id, stage=stage, progress=0.15 + index * 0.3)
            time.sleep(0.35 if task != "h3_video" else 0.7)

        if task == "h3_image":
            target = folder / "image.png"
            info = _image(job, target)
            outputs = [asset_descriptor(f"out/{job_id}/image.png", target)]
        elif task == "h3_video":
            target = folder / "video.mp4"
            info = _video(job, target)
            outputs = [asset_descriptor(f"out/{job_id}/video.mp4", target)]
        elif task == "tts":
            target = folder / "speech.wav"
            info = _tts(job, target)
            outputs = [asset_descriptor(f"out/{job_id}/speech.wav", target)]
        elif task == "lipsync":
            target = folder / "lipsync.mp4"
            info = _lipsync(job, target)
            outputs = [asset_descriptor(f"out/{job_id}/lipsync.mp4", target)]
        else:
            raise RuntimeError(f"Неизвестная задача: {task}")

        elapsed = time.time() - started
        estimate = float(job.get("cost_estimate") or 0) or 0.02
        cost = round(estimate * random.uniform(0.75, 1.15), 4)
        runtime.store.update(
            job_id,
            status="done",
            stage="Готово",
            progress=1.0,
            finished_at=now(),
            gpu_seconds=round(elapsed, 1),
            cost_usd=cost,
            outputs=outputs,
            error=None,
        )
        if hasattr(runtime.store, "record_cost"):
            # The ledger is keyed by the job id: a job is billed exactly once.
            runtime.store.record_cost(job_id, elapsed, cost)
    except Exception as exc:  # noqa: BLE001
        runtime.store.update(job_id, status="error", error=str(exc), finished_at=now(), stage="Ошибка", progress=0)
