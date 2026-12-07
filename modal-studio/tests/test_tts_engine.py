import sys
import types

import pytest

from studio import tts_engine


def test_voice_design_uses_official_full_1_7b_bf16_checkpoint(tmp_path, monkeypatch):
    loaded = []
    generated = []

    class FakeArray:
        ndim = 1

        def reshape(self, _size):
            return self

        def __len__(self):
            return 2400

    class FakeModel:
        @staticmethod
        def from_pretrained(source, **kwargs):
            loaded.append((source, kwargs))
            return FakeModel()

        def generate_voice_design(self, **kwargs):
            generated.append(kwargs)
            return [FakeArray()], 24000

    fake_torch = types.SimpleNamespace(
        bfloat16=object(),
        float32=object(),
        cuda=types.SimpleNamespace(is_available=lambda: True),
    )
    fake_qwen = types.SimpleNamespace(Qwen3TTSModel=FakeModel)
    fake_soundfile = types.SimpleNamespace(
        write=lambda path, array, rate, subtype=None: tmp_path.joinpath("speech.wav").write_bytes(b"0" * 2048)
    )
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "qwen_tts", fake_qwen)
    monkeypatch.setitem(sys.modules, "soundfile", fake_soundfile)
    monkeypatch.setitem(sys.modules, "numpy", types.SimpleNamespace(asarray=lambda value: value))
    monkeypatch.setattr(tts_engine, "_MODELS", {})
    monkeypatch.setattr(tts_engine, "_PRECISION", {})
    monkeypatch.setattr(tts_engine, "patch_qwen_manual_attention", lambda: None)
    monkeypatch.setenv("QWEN_TTS_PATH", str(tmp_path / "models"))

    result = tts_engine.synthesize(
        text="Synthetic sample",
        language="English",
        mode="design",
        instruct="Warm adult voice",
        out_path=tmp_path / "speech.wav",
    )
    assert loaded[0][0] == "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"
    assert "0.6B" not in loaded[0][0]
    assert "turbo" not in loaded[0][0].lower()
    assert loaded[0][1]["device_map"] == "cuda:0"
    assert loaded[0][1]["dtype"] is fake_torch.bfloat16
    assert loaded[0][1]["attn_implementation"] == "sdpa"
    assert result["load_seconds"] >= 0
    assert result["generation_seconds"] >= 0
    assert generated[0]["instruct"] == "Warm adult voice"
    assert result["precision"] == "bfloat16"
    assert result["model_repo"].endswith("1.7B-VoiceDesign")


def test_all_tts_modes_are_official_1_7b_and_unknown_mode_fails(tmp_path):
    assert set(tts_engine._MODE_REPOS.values()) == {
        "Qwen/Qwen3-TTS-12Hz-1.7B-Base",
        "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
        "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
    }
    with pytest.raises(ValueError, match="mode"):
        tts_engine.synthesize(text="test", mode="turbo", out_path=tmp_path / "speech.wav")


def _fake_clone_model(monkeypatch, tmp_path):
    generated = []

    class FakeArray:
        ndim = 1

        def __len__(self):
            return 2400

    class FakeModel:
        @staticmethod
        def from_pretrained(source, **kwargs):
            return FakeModel()

        def generate_voice_clone(self, **kwargs):
            generated.append(kwargs)
            return [FakeArray()], 24000

    fake_torch = types.SimpleNamespace(
        bfloat16=object(),
        float32=object(),
        cuda=types.SimpleNamespace(is_available=lambda: True),
    )
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "qwen_tts", types.SimpleNamespace(Qwen3TTSModel=FakeModel))
    monkeypatch.setitem(
        sys.modules,
        "soundfile",
        types.SimpleNamespace(write=lambda path, array, rate, subtype=None: tmp_path.joinpath("speech.wav").write_bytes(b"0" * 2048)),
    )
    monkeypatch.setitem(sys.modules, "numpy", types.SimpleNamespace(asarray=lambda value: value))
    monkeypatch.setattr(tts_engine, "_MODELS", {})
    monkeypatch.setattr(tts_engine, "_PRECISION", {})
    monkeypatch.setattr(tts_engine, "patch_qwen_manual_attention", lambda: None)
    monkeypatch.setenv("QWEN_TTS_PATH", str(tmp_path / "models"))
    reference = tmp_path / "donor.wav"
    reference.write_bytes(b"0" * 2048)
    return generated, reference


def test_clone_drops_a_foreign_language_reference_transcript(tmp_path, monkeypatch):
    generated, reference = _fake_clone_model(monkeypatch, tmp_path)
    result = tts_engine.synthesize(
        text="Привет, это проверка клонированного голоса.",
        language="Russian",
        mode="clone",
        ref_audio=str(reference),
        ref_text="Hello, this is the donor voice sample.",
        out_path=tmp_path / "speech.wav",
    )
    assert generated[0]["x_vector_only_mode"] is True
    assert generated[0]["ref_text"] == ""
    assert generated[0]["language"] == "Russian"
    assert result["ref_text_dropped_foreign_language"] is True
    assert result["ref_text_used_for_clone"] is False


def test_clone_keeps_a_same_language_reference_transcript(tmp_path, monkeypatch):
    generated, reference = _fake_clone_model(monkeypatch, tmp_path)
    result = tts_engine.synthesize(
        text="Это тот же язык, что и в референсе.",
        language="Russian",
        mode="clone",
        ref_audio=str(reference),
        ref_text="Это референсная фраза донора.",
        out_path=tmp_path / "speech.wav",
    )
    assert generated[0]["x_vector_only_mode"] is False
    assert generated[0]["ref_text"] == "Это референсная фраза донора."
    assert result["ref_text_used_for_clone"] is True


def test_clone_drops_a_same_alphabet_but_other_language_reference(tmp_path, monkeypatch):
    generated, reference = _fake_clone_model(monkeypatch, tmp_path)
    result = tts_engine.synthesize(
        text="Bonjour, ceci est un test de voix clonee.",
        language="French",
        mode="clone",
        ref_audio=str(reference),
        ref_text="Hello, this is the donor voice sample.",
        out_path=tmp_path / "speech.wav",
    )
    # Latin is not a language: the English donor would win over the French text.
    assert generated[0]["x_vector_only_mode"] is True
    assert result["ref_text_dropped_foreign_language"] is True


def test_language_detection_needs_an_unambiguous_signal():
    assert tts_engine.detect_language("Hello, this is the donor voice sample.") == "English"
    assert tts_engine.detect_language("Bonjour, ceci est un test de voix.") == "French"
    assert tts_engine.detect_language("Это референсная фраза донора.") == "Russian"
    assert tts_engine.detect_language("12345") is None


def test_writing_system_detection():
    assert tts_engine.writing_system("Привет мир") == "cyrillic"
    assert tts_engine.writing_system("Hello world") == "latin"
    assert tts_engine.writing_system("こんにちは") == "cjk"
    assert tts_engine.writing_system("12345") is None
