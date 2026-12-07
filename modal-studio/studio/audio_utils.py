"""Small audio helpers shared by TTS engines."""

from __future__ import annotations

import subprocess
from pathlib import Path


def as_wav(path: str | Path, sample_rate: int = 16000) -> Path:
    """Return a mono WAV path; transcode m4a/mp3/ogg/etc. via ffmpeg."""
    source = Path(path)
    if source.suffix.lower() == ".wav":
        return source
    target = source.with_suffix(".ref.wav")
    if target.exists() and target.stat().st_size > 1000:
        return target
    result = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(source), "-ar", str(sample_rate), "-ac", "1", str(target)],
        capture_output=True,
        text=True,
        timeout=120,
    )
    if result.returncode != 0 or not target.exists():
        raise RuntimeError(f"Не удалось прочитать аудио {source.name}: {result.stderr[-300:]}")
    return target


def media_duration(path: str | Path) -> float:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
        capture_output=True, text=True, timeout=60,
    )
    try:
        return max(0.0, float(result.stdout.strip()))
    except ValueError:
        return 0.0


def fit_audio_to_video(video: str | Path, audio: str | Path, out_dir: str | Path) -> Path:
    """Trim or silence-pad the driving audio to the source video duration."""
    video_duration = media_duration(video)
    audio_duration = media_duration(audio)
    if video_duration <= 0:
        return Path(audio)
    if abs(audio_duration - video_duration) < 0.08:
        return Path(audio)
    target = Path(out_dir) / "driving-fitted.wav"
    target.parent.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(audio),
         "-af", "apad", "-t", f"{video_duration:.3f}", "-ar", "16000", "-ac", "1", str(target)],
        capture_output=True, text=True, timeout=180,
    )
    if result.returncode != 0 or not target.exists():
        return Path(audio)
    return target
