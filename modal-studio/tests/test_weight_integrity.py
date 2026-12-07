from types import SimpleNamespace

import pytest

from studio import config, downloads, modal_app, registry
from studio.store import MemoryStore


def test_pinned_layout_covers_every_h3_and_qwen_catalog_entry():
    for key, weight in registry.weights_registry().items():
        if not key.startswith(("h3-", "qwen")):
            continue
        repo = weight["repo"]
        assert len(downloads.REVISIONS[repo]) == 40
        sizes = downloads.FILE_BYTES[repo]
        names = weight.get("files") or ["model.safetensors", "speech_tokenizer/model.safetensors", "config.json"]
        assert all(sizes[name] > 0 for name in names)
    assert downloads.FILE_BYTES["Comfy-Org/MiniMax-H3"]["vae/minimax_h3_audio_vae_fp32.safetensors"] == 605254808


@pytest.mark.parametrize("weight_id", ["h3-video-vae", "qwen-image-2.1-unet"])
def test_cpu_repairs_only_the_wrong_sized_file(tmp_path, monkeypatch, weight_id):
    weight = registry.weights_registry()[weight_id]
    monkeypatch.setattr(config, "COMFY_MODELS", tmp_path)
    monkeypatch.setattr(config, "ensure_dirs", lambda: None)
    sizes = {name: 8 for name in weight["files"]}
    monkeypatch.setitem(downloads.FILE_BYTES, weight["repo"], sizes)
    for name in sizes:
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"accepted")
    broken = weight["files"][-1]
    (tmp_path / broken).write_bytes(b"cut")
    assert not downloads.is_present(weight_id)
    calls = []
    def fetch(**kwargs):
        calls.append(kwargs)
        if len(calls) == 2:
            (tmp_path / broken).write_bytes(b"restored")
    monkeypatch.setattr(downloads, "_ensure_hf", lambda: (fetch, None))
    with pytest.raises(RuntimeError, match="Incomplete weights"):
        downloads.ensure_weight(weight_id)
    downloads.ensure_weight(weight_id)
    downloads.ensure_weight(weight_id)
    assert downloads.is_present(weight_id)
    assert [call["filename"] for call in calls] == [broken, broken]
    assert all(call["force_download"] and call["revision"] == downloads.REVISIONS[weight["repo"]] for call in calls)
    assert all((tmp_path / name).read_bytes() == b"accepted" for name in sizes if name != broken)


def test_preparation_progress_counts_only_complete_files(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "COMFY_MODELS", tmp_path)
    model = registry.get_model("h3-video-quick")
    expected = {}
    for weight_id in registry.required_weights(model, {}):
        weight = registry.weights_registry()[weight_id]
        for name in weight["files"]:
            expected[name] = downloads.FILE_BYTES[weight["repo"]][name]
    assert len(expected) > 1
    assert downloads.preparation_file_counts(model, {}) == (0, len(expected))
    name, size = next(iter(expected.items()))
    file = tmp_path / name
    file.parent.mkdir(parents=True)
    with file.open("wb") as handle:
        handle.truncate(size - 1)
        assert downloads.preparation_file_counts(model, {}) == (0, len(expected))
        handle.truncate(size)
    assert downloads.preparation_file_counts(model, {}) == (1, len(expected))


def test_bad_cpu_download_cannot_spawn_gpu(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "COMFY_MODELS", tmp_path)
    monkeypatch.setattr(config, "ensure_dirs", lambda: None)
    store = MemoryStore()
    store.put({"id": "job", "model_id": "h3-video-quick", "task": "h3_video", "gpu": "L40S",
               "status": "queued", "params": {}, "weight_prep_budget_seconds": 100, "timeout_seconds": 180})
    monkeypatch.setattr(modal_app, "_store", lambda: store)
    monkeypatch.setattr(modal_app, "_register_current_call", lambda *args: None)
    monkeypatch.setattr(modal_app, "data_vol", SimpleNamespace(reload=lambda: None, commit=lambda: pytest.fail("published incomplete weights")))
    monkeypatch.setattr(modal_app, "_spawn_worker", lambda *args: pytest.fail("rented GPU"))
    def fetch(**kwargs):
        (tmp_path / kwargs["filename"]).write_bytes(b"truncated")
    monkeypatch.setattr(downloads, "_ensure_hf", lambda: (fetch, None))
    modal_app.prepare_weights_then_generate.local("job")
    result = store.get("job")
    assert result["status"] == "error"
    assert "Incomplete weights" in result["error"]
    assert result["gpu_seconds"] == 0
