"""Qwen3-TTS on a Modal GPU.

One checkpoint covers three modes used by the UI:

* ``preset`` — nine built-in speakers,
* ``clone``  — voice cloning from a 3–10 s reference clip,
* ``design`` — a voice described in words.

The model is loaded once per container and kept warm until Modal scales the
container down, so a batch of lines costs one model load, not one per line.
"""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, Dict, Optional

from .audio_utils import as_wav
from .tts_sdpa import patch_qwen_manual_attention

_MODELS = {}
_PRECISION = {}
_MODE_FOLDERS = {
    "preset": "qwen3-tts-custom",
    "design": "qwen3-tts-design",
    "clone": "qwen3-tts-base",
}
INFERENCE_REVISION = "qwen3-tts-bf16-sdpa-v2"
_MODE_REPOS = {
    "preset": "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
    "design": "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
    "clone": "Qwen/Qwen3-TTS-12Hz-1.7B-Base",
}

# Qwen3-TTS ICL cloning copies the manner of the reference clip's transcript: an
# English transcript under Russian text came out Russian with an English accent.
# x-vector-only mode keeps the timbre and lets the target language win.
_WRITINGS = (
    ("cyrillic", r"[\u0400-\u04ff]"),
    ("latin", r"[a-z\u00c0-\u024f]"),
    ("greek", r"[\u0370-\u03ff]"),
    ("arabic", r"[\u0600-\u06ff]"),
    ("hebrew", r"[\u0590-\u05ff]"),
    ("cjk", r"[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]"),
    ("thai", r"[\u0e00-\u0e7f]"),
    ("devanagari", r"[\u0900-\u097f]"),
)


def writing_system(text: str) -> Optional[str]:
    """The writing system most of a text's letters are in (None when it has none)."""
    import re

    best: Optional[str] = None
    most = 0
    for name, pattern in _WRITINGS:
        count = len(re.findall(pattern, text or "", flags=re.IGNORECASE))
        if count > most:
            best, most = name, count
    return best


# Stopwords of the languages the editor offers. They identify the language
# of a donor transcript, which the writing system alone cannot do: English,
# French and German all use Latin letters but carry a different accent.
_LANGUAGE_STOPWORDS = {
    "English": {
        "the", "and", "is", "this", "that", "with", "you", "are", "for", "have",
        "not", "was", "hello", "voice", "sample", "from", "your", "we", "it", "of",
        "to", "my", "me", "they", "his", "her", "our",
    },
    "Russian": {
        "это", "и", "в", "не", "на", "я", "голос", "референс", "текст", "привет",
        "как", "что", "мы", "вы", "он", "она", "это", "здесь", "сказал", "сказала",
    },
    "German": {
        "der", "die", "das", "und", "ist", "nicht", "ein", "eine", "mit", "sie",
        "ich", "wir", "von", "für", "hallo", "stimme", "diese", "sich",
    },
    "French": {
        "le", "la", "les", "et", "est", "une", "un", "pour", "avec", "vous",
        "je", "nous", "bonjour", "cette", "voix", "qui", "dans", "sur", "pas",
    },
    "Spanish": {
        "el", "la", "los", "las", "y", "es", "una", "un", "para", "con", "usted",
        "hola", "esta", "por", "que", "voz", "como", "más",
    },
    "Italian": {
        "il", "lo", "la", "gli", "e", "è", "una", "un", "per", "con", "ciao",
        "questa", "sono", "voce", "che", "come", "più",
    },
    "Portuguese": {
        "o", "a", "os", "as", "e", "é", "uma", "um", "para", "com", "olá",
        "esta", "são", "voz", "que", "como", "não",
    },
}
_LANGUAGE_ALIASES = {
    "russian": "Russian",
    "ru": "Russian",
    "english": "English",
    "en": "English",
    "german": "German",
    "de": "German",
    "french": "French",
    "fr": "French",
    "spanish": "Spanish",
    "es": "Spanish",
    "italian": "Italian",
    "it": "Italian",
    "portuguese": "Portuguese",
    "pt": "Portuguese",
}


def detect_language(text: str) -> Optional[str]:
    """The language of a text, when its stopwords point at exactly one."""
    import re

    words = re.findall(r"[\w']+", (text or "").lower())
    if not words:
        return None
    hits = {
        name: sum(1 for word in words if word in table)
        for name, table in _LANGUAGE_STOPWORDS.items()
    }
    ranked = sorted(hits.items(), key=lambda item: item[1], reverse=True)
    if ranked[0][1] == 0:
        return None
    if len(ranked) > 1 and ranked[1][1] >= ranked[0][1]:
        # Two languages fit the text equally well: the stopwords cannot decide.
        return None
    return ranked[0][0]


def _target_language(language: str) -> Optional[str]:
    key = str(language or "").strip().lower()
    if not key or key == "auto":
        return None
    return _LANGUAGE_ALIASES.get(key)


def _usable_ref_text(text: str, ref_text: str, language: str = "") -> bool:
    """Only ICL-clone when the sample transcript is written like the target text."""
    own = writing_system(ref_text)
    if not own or own != writing_system(text):
        return False
    # The same alphabet is not the same language: an English donor under French
    # text keeps the donor accent.
    detected = detect_language(ref_text)
    target = _target_language(language)
    if detected and target and detected != target:
        return False
    return True



def _load(mode: str = "preset"):
    if mode not in _MODE_FOLDERS:
        raise ValueError(f"Неподдерживаемый Qwen3 TTS mode: {mode}")
    if mode in _MODELS:
        return _MODELS[mode]
    import torch
    from qwen_tts import Qwen3TTSModel

    dtype = torch.bfloat16 if torch.cuda.is_available() else torch.float32
    folder = os.environ.get("QWEN_TTS_PATH", "/data/models") + "/" + _MODE_FOLDERS[mode]
    source = folder if os.path.isdir(folder) and os.listdir(folder) else _MODE_REPOS[mode]
    patch_qwen_manual_attention()
    _MODELS[mode] = Qwen3TTSModel.from_pretrained(source, device_map="cuda:0", dtype=dtype, attn_implementation="sdpa")
    _PRECISION[mode] = "bfloat16" if torch.cuda.is_available() else "float32"
    return _MODELS[mode]


def synthesize(
    *,
    text: str,
    language: str = "Auto",
    mode: str = "preset",
    speaker: str = "Ryan",
    instruct: str = "",
    ref_audio: Optional[str] = None,
    ref_text: str = "",
    out_path: Path,
    on_stage=None,
) -> Dict[str, Any]:
    if mode not in _MODE_FOLDERS:
        raise ValueError(f"Неподдерживаемый Qwen3 TTS mode: {mode}")
    if not text.strip():
        raise ValueError("Пустой текст для озвучки")
    if mode == "clone" and not ref_audio:
        raise ValueError("Для клона нужен референсный аудиофайл (3–10 секунд)")
    if on_stage:
        on_stage("Загружаю Qwen3-TTS")
    started = time.time()
    model = _load(mode)
    loaded_at = time.time()
    if on_stage:
        on_stage("Синтезирую речь")

    language = language or "Auto"
    ref_text_used = ""
    ref_text_dropped = False
    if mode == "clone":
        ref_audio = as_wav(ref_audio) if ref_audio else None
        if ref_text and _usable_ref_text(text, ref_text, language):
            ref_text_used = ref_text
        elif ref_text:
            # The donor transcript is in another language: keep the voice timbre
            # only, otherwise the donor's accent wins over the text language.
            ref_text_dropped = True
        wavs, sr = model.generate_voice_clone(
            text=text,
            language=language,
            ref_audio=str(ref_audio),
            ref_text=ref_text_used,
            x_vector_only_mode=not bool(ref_text_used),
        )
    elif mode == "design":
        wavs, sr = model.generate_voice_design(
            text=text,
            language=language,
            instruct=instruct or "warm, natural, conversational voice",
        )
    else:
        wavs, sr = model.generate_custom_voice(
            text=text,
            language=language,
            speaker=speaker or "Ryan",
            instruct=instruct or "",
        )

    first = wavs[0] if isinstance(wavs, (list, tuple)) else wavs
    out_path.parent.mkdir(parents=True, exist_ok=True)
    import numpy as np
    import soundfile as sf

    array = first
    for attr in ("detach", "cpu", "numpy"):
        if hasattr(array, attr):
            array = getattr(array, attr)()
    array = np.asarray(array)
    if array.ndim > 1:
        array = array.reshape(-1)
    sf.write(str(out_path), array, int(sr), subtype="PCM_16")
    return {
        "path": str(out_path),
        "duration": round(len(array) / float(sr or 1), 2),
        "sample_rate": int(sr),
        "seconds": round(time.time() - started, 1),
        "load_seconds": round(loaded_at - started, 3),
        "generation_seconds": round(time.time() - loaded_at, 3),
        "mode": mode,
        "model_repo": _MODE_REPOS[mode],
        "precision": _PRECISION.get(mode, "bfloat16"),
        "revision": INFERENCE_REVISION,
        "ref_text_used_for_clone": bool(ref_text_used),
        "ref_text_dropped_foreign_language": ref_text_dropped,
    }
