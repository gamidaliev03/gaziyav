import pytest

from studio import config, downloads, registry


@pytest.mark.parametrize("weight_id", ["qwen3-tts-base", "qwen3-tts-custom", "qwen3-tts-design"])
def test_snapshot_must_contain_model_and_tokenizer(tmp_path, monkeypatch, weight_id):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "ensure_dirs", lambda: None)
    target, = downloads.weight_paths(weight_id)
    target.mkdir(parents=True)
    marker = target / ".complete"
    marker.touch()
    assert not downloads.is_present(weight_id)
    repo = registry.weights_registry()[weight_id]["repo"]
    sizes = {name: 8 for name in downloads.FILE_BYTES[repo]}
    monkeypatch.setitem(downloads.FILE_BYTES, repo, sizes)
    calls = []

    def fetch(**kwargs):
        calls.append(kwargs)
        for name in kwargs["allow_patterns"]:
            path = target / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b"x" if len(calls) == 1 and name == "speech_tokenizer/model.safetensors" else b"x" * 8)

    monkeypatch.setattr(downloads, "_ensure_hf", lambda: (None, fetch))
    with pytest.raises(RuntimeError, match="speech_tokenizer/model.safetensors"):
        downloads.ensure_weight(weight_id)
    assert not marker.exists()
    assert downloads.ensure_weight(weight_id) == [target]
    assert downloads.is_present(weight_id)
    downloads.ensure_weight(weight_id)
    assert len(calls) == 2
    assert set(calls[0]["allow_patterns"]) == set(sizes)
    assert calls[1]["allow_patterns"] == ["speech_tokenizer/model.safetensors"]
    assert calls[1]["force_download"] is True
    assert all(call["revision"] == downloads.REVISIONS[repo] for call in calls)
    # A legacy complete layout without the timestamp can be marked ready without redownloading it.
    marker.unlink()
    downloads.ensure_weight(weight_id)
    assert len(calls) == 2 and downloads.is_present(weight_id)
