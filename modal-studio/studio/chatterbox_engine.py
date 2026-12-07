"""Chatterbox Multilingual V3 — 500M, MIT, 23 languages, zero-shot clone."""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, Dict, Optional

from .audio_utils import as_wav

_MODEL = None

LANG_CODES = {
    "Auto": "en", "Russian": "ru", "English": "en", "German": "de", "French": "fr",
    "Spanish": "es", "Italian": "it", "Portuguese": "pt", "Polish": "pl", "Turkish": "tr",
    "Dutch": "nl", "Swedish": "sv", "Danish": "da", "Finnish": "fi", "Norwegian": "no",
    "Greek": "el", "Hebrew": "he", "Hindi": "hi", "Japanese": "ja", "Korean": "ko",
    "Chinese": "zh", "Arabic": "ar", "Malay": "ms", "Swahili": "sw",
}


def _load():
    global _MODEL
    if _MODEL is not None:
        return _MODEL
    from chatterbox.mtl_tts import ChatterboxMultilingualTTS

    _MODEL = ChatterboxMultilingualTTS.from_pretrained(device="cuda", t3_model="v3")
    return _MODEL


def synthesize(
    *,
    text: str,
    language: str = "Russian",
    ref_audio: Optional[str] = None,
    exaggeration: float = 0.5,
    cfg_weight: float = 0.5,
    out_path: Path,
    on_stage=None,
) -> Dict[str, Any]:
    if not text.strip():
        raise ValueError("Пустой текст")
    if not ref_audio:
        raise ValueError("Chatterbox клонирует голос — добавь референс 3–10 секунд")
    if on_stage:
        on_stage("Загружаю Chatterbox V3")
    started = time.time()
    ref_audio = as_wav(ref_audio)
    model = _load()
    if on_stage:
        on_stage("Клонирую голос и синтезирую")
    import torchaudio as ta

    wav = model.generate(
        text=text,
        language_id=LANG_CODES.get(language, "en"),
        audio_prompt_path=str(ref_audio),
        exaggeration=float(exaggeration),
        cfg_weight=float(cfg_weight),
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ta.save(str(out_path), wav.cpu(), model.sr)
    try:
        duration = float(wav.shape[-1]) / float(model.sr)
    except Exception:  # noqa: BLE001
        duration = 0.0
    return {"path": str(out_path), "duration": round(duration, 2), "seconds": round(time.time() - started, 1)}
