"""In-house synthetic Qwen VoiceDesign presets and persistent sample cache.

Presets are combinations of our own neutral descriptions. They contain no
speaker names, reference audio, or cloned third-party voices. English and
Russian samples can be seeded from an explicitly prebuilt audio bundle.
"""

from __future__ import annotations

import itertools
import json
import os
import shutil
import uuid
from pathlib import Path
from typing import Any, Dict, Iterator, Optional, Tuple

from . import config

LANGUAGES = {
    "chinese": "Chinese",
    "english": "English",
    "japanese": "Japanese",
    "korean": "Korean",
    "german": "German",
    "french": "French",
    "russian": "Russian",
    "portuguese": "Portuguese",
    "spanish": "Spanish",
    "italian": "Italian",
}
GENDERS = {"female": "female", "male": "male"}
AGES = {
    "young-adult": "young adult",
    "adult": "adult",
    "senior": "older adult",
}
TIMBRES = {
    "warm": "warm and rounded",
    "bright": "bright and clear",
    "deep": "deep and resonant",
    "soft": "soft and breathy",
    "husky": "slightly husky",
}
DELIVERIES = {
    "calm": "calm, measured delivery",
    "energetic": "energetic, lively delivery",
    "narrative": "natural documentary narration",
    "confident": "confident, articulate delivery",
}
SAMPLE_TEXT = {
    "chinese": "欢迎来到今天的节目，希望这段声音能让你感到自然和亲切。",
    "english": "Welcome to today's program. I hope this voice feels natural and engaging.",
    "japanese": "今日の番組へようこそ。この声が自然で親しみやすく聞こえることを願っています。",
    "korean": "오늘 프로그램에 오신 것을 환영합니다. 이 목소리가 자연스럽고 친근하게 들리기를 바랍니다.",
    "german": "Willkommen zu unserer Sendung. Ich hoffe, diese Stimme klingt natürlich und angenehm.",
    "french": "Bienvenue dans notre émission. J'espère que cette voix semble naturelle et agréable.",
    "russian": "Добро пожаловать в нашу программу. Надеюсь, этот голос звучит естественно и приятно.",
    "portuguese": "Bem-vindo ao nosso programa. Espero que esta voz pareça natural e agradável.",
    "spanish": "Bienvenido a nuestro programa. Espero que esta voz suene natural y agradable.",
    "italian": "Benvenuto al nostro programma. Spero che questa voce suoni naturale e piacevole.",
}
SAMPLE_SUFFIXES = (".m4a", ".wav")
BUNDLE_LANGUAGES = ("english", "russian")


def iter_presets(
    *,
    language: Optional[str] = None,
    gender: Optional[str] = None,
    age: Optional[str] = None,
    timbre: Optional[str] = None,
    delivery: Optional[str] = None,
) -> Iterator[Dict[str, Any]]:
    filters = {
        "language": language,
        "gender": gender,
        "age": age,
        "timbre": timbre,
        "delivery": delivery,
    }
    for values in itertools.product(LANGUAGES, GENDERS, AGES, TIMBRES, DELIVERIES):
        keys = ("language", "gender", "age", "timbre", "delivery")
        attributes = dict(zip(keys, values))
        if any(filters[key] is not None and filters[key] != attributes[key] for key in keys):
            continue
        preset_id = "vd-" + "-".join(values)
        instruct = (
            f"A {TIMBRES[attributes['timbre']]} {AGES[attributes['age']]} "
            f"{GENDERS[attributes['gender']]} voice, {DELIVERIES[attributes['delivery']]}. "
            f"Speak natural {LANGUAGES[attributes['language']]} with clear pronunciation."
        )
        yield {
            "id": preset_id,
            **attributes,
            "language_name": LANGUAGES[attributes["language"]],
            "instruct": instruct,
            "sample_text": SAMPLE_TEXT[attributes["language"]],
            "origin": "in-house-synthetic-voice-design",
            "model_repo": "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
            "reference_audio": None,
        }


def get_preset(preset_id: str) -> Optional[Dict[str, Any]]:
    return next((preset for preset in iter_presets() if preset["id"] == preset_id), None)


def cache_rel(preset_id: str) -> str:
    if get_preset(preset_id) is None:
        raise ValueError("Неизвестный synthetic VoiceDesign preset")
    return f"voice-presets/{preset_id}/sample.wav"


def sample_path(preset_id: str) -> Path:
    return config.DATA_DIR / cache_rel(preset_id)


def find_sample(preset_id: str) -> Optional[Tuple[Path, str]]:
    for suffix in SAMPLE_SUFFIXES:
        rel = f"voice-presets/{preset_id}/sample{suffix}"
        path = config.DATA_DIR / rel
        if path.is_file() and path.stat().st_size > 1000:
            return path, rel
    return None


def descriptor(preset: Dict[str, Any]) -> Dict[str, Any]:
    result = dict(preset)
    sample = find_sample(preset["id"])
    result["sample_ready"] = sample is not None
    result["sample_url"] = f"/api/files/{sample[1]}" if sample else None
    return result


def seed_sample(preset_id: str) -> Optional[Tuple[Path, str]]:
    """Copy one packaged preset sample into the cache; never synthesizes it.

    Only English and Russian samples ship with the app (240 of 1200 presets).
    """
    preset = get_preset(preset_id)
    if preset is None or preset["language"] not in BUNDLE_LANGUAGES:
        return None
    existing = find_sample(preset_id)
    if existing:
        return existing
    source_root = config.PACKAGE_DIR / "voice_samples" / preset_id
    for suffix in SAMPLE_SUFFIXES:
        source = source_root / f"sample{suffix}"
        if not source.is_file() or source.stat().st_size <= 1000:
            continue
        target = config.DATA_DIR / f"voice-presets/{preset_id}/sample{suffix}"
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_name(f".{target.name}.{uuid.uuid4().hex}.part")
        try:
            shutil.copyfile(source, temporary)
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
        return target, f"voice-presets/{preset_id}/sample{suffix}"
    return None


def seed_samples() -> Dict[str, Any]:
    source_root = config.PACKAGE_DIR / "voice_samples"
    report: Dict[str, Any] = {
        "available": source_root.is_dir(),
        "copied": 0,
        "skipped": 0,
        "missing": 0,
    }
    if not source_root.is_dir():
        return report
    for language in BUNDLE_LANGUAGES:
        for preset in iter_presets(language=language):
            if find_sample(preset["id"]):
                report["skipped"] += 1
                continue
            if seed_sample(preset["id"]) is not None:
                report["copied"] += 1
            else:
                report["missing"] += 1
    return report


def list_presets(*, offset: int = 0, limit: int = 40, **filters: Any) -> Dict[str, Any]:
    selected = list(iter_presets(**filters))
    return {
        "total": len(selected),
        "offset": offset,
        "limit": limit,
        "items": [descriptor(preset) for preset in selected[offset : offset + limit]],
    }


def cache_sample(preset_id: str, source: Path) -> Path:
    """Atomically cache a generated sample on the persistent Volume."""
    target = sample_path(preset_id)
    if not source.is_file() or source.stat().st_size <= 1000:
        raise ValueError("VoiceDesign sample пуст или слишком короткий")
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(f".{uuid.uuid4().hex}.part")
    try:
        shutil.copyfile(source, temporary)
        os.replace(temporary, target)
        preset = get_preset(preset_id)
        metadata = target.with_suffix(".json")
        metadata.write_text(
            json.dumps(
                {
                    "id": preset_id,
                    "origin": preset["origin"],
                    "model_repo": preset["model_repo"],
                    "instruct": preset["instruct"],
                    "sample_text": preset["sample_text"],
                    "reference_audio": None,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    finally:
        temporary.unlink(missing_ok=True)
    return target
