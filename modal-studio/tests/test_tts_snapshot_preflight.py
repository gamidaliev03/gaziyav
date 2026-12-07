import pytest

from studio import config, downloads


@pytest.mark.parametrize("weight_id", ["qwen3-tts-base", "qwen3-tts-custom", "qwen3-tts-design"])
def test_snapshot_must_contain_model_and_tokenizer(tmp_path, monkeypatch, weight_id):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "ensure_dirs", lambda: None)
    target, = downloads.weight_paths(weight_id)
    target.mkdir(parents=True)
    marker = target / ".complete"
    marker.touch()
    assert not downloads.is_present(weight_id)
    calls = []

    def fetch(**kwargs):
        calls.append(kwargs)
        for name in downloads._TTS_SNAPSHOT_FILES:
            path = target / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b"" if len(calls) == 1 and name == "speech_tokenizer/model.safetensors" else b"x")

    monkeypatch.setattr(downloads, "_ensure_hf", lambda: (None, fetch))
    with pytest.raises(RuntimeError, match="speech_tokenizer/model.safetensors"):
        downloads.ensure_weight(weight_id)
    assert not marker.exists()
    assert downloads.ensure_weight(weight_id) == [target]
    assert downloads.is_present(weight_id)
    downloads.ensure_weight(weight_id)
    assert len(calls) == 2
