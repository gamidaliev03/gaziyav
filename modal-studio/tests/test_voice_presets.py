import json

from fastapi.testclient import TestClient

from studio import config, voice_presets
from studio.api import Runtime, create_app
from studio.store import MemoryStore


def test_library_is_large_filterable_and_fully_synthetic():
    assert len(list(voice_presets.iter_presets())) == 1200
    selected = list(voice_presets.iter_presets(language="russian", gender="female", age="senior"))
    assert len(selected) == 20
    assert len({preset["id"] for preset in selected}) == 20
    for preset in selected:
        assert preset["origin"] == "in-house-synthetic-voice-design"
        assert preset["reference_audio"] is None
        assert preset["model_repo"] == "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"
        assert "Russian" in preset["instruct"]


def test_sample_cache_is_lazy_atomic_and_persistent(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    preset = next(voice_presets.iter_presets(language="english"))
    assert voice_presets.descriptor(preset)["sample_ready"] is False
    source = tmp_path / "generated.wav"
    source.write_bytes(b"0" * 2048)
    target = voice_presets.cache_sample(preset["id"], source)
    assert target.is_file()
    assert voice_presets.descriptor(preset)["sample_ready"] is True
    metadata = json.loads(target.with_suffix(".json").read_text(encoding="utf-8"))
    assert metadata["reference_audio"] is None
    assert metadata["origin"] == "in-house-synthetic-voice-design"


def test_sample_endpoint_creates_design_job_then_reuses_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    spawned = []
    runtime = Runtime(store=MemoryStore(), spawn=lambda job_id: spawned.append(job_id) or "fc-design", mode="test")
    client = TestClient(create_app(runtime))

    response = client.get(
        "/api/voice-presets",
        params={"language": "german", "gender": "female", "age": "senior", "limit": 3},
    )
    assert response.status_code == 200
    library = response.json()
    assert library["total"] == 20
    assert len(library["items"]) == 3
    assert library["items"][0]["sample_ready"] is False
    preset_id = library["items"][0]["id"]

    response = client.post(f"/api/voice-presets/{preset_id}/sample")
    assert response.status_code == 200
    created = response.json()
    assert created["cached"] is False
    assert created["job"]["params"]["tts_mode"] == "design"
    assert created["job"]["verification"] == "real-gpu"
    assert created["job"]["meta"]["voice_preset_sample"] is True
    assert created["job"]["meta"]["voice_preset_id"] == preset_id
    assert spawned == [created["job"]["id"]]
    duplicate = client.post(f"/api/voice-presets/{preset_id}/sample").json()
    assert duplicate["deduplicated"] is True
    assert duplicate["job"]["id"] == created["job"]["id"]
    assert len(spawned) == 1

    generated = tmp_path / "sample.wav"
    generated.write_bytes(b"0" * 2048)
    voice_presets.cache_sample(preset_id, generated)
    response = client.post(f"/api/voice-presets/{preset_id}/sample")
    assert response.status_code == 200
    assert response.json()["cached"] is True
    assert response.json()["job"] is None
    assert response.json()["sample"]["url"].endswith("sample.wav")
    assert len(spawned) == 1


def test_tts_worker_persists_generated_preset_sample(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from studio import modal_app

    preset = next(voice_presets.iter_presets(language="english"))
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")

    class Store:
        def __init__(self):
            self.job = {
                "id": "voice-job",
                "model_id": "qwen3-tts",
                "gpu": "A100-40GB",
                "params": {"tts_text": preset["sample_text"], "tts_language": "English", "tts_mode": "design"},
                "inputs": {},
                "meta": {"voice_preset_sample": True, "voice_preset_id": preset["id"]},
            }

        def get(self, job_id, *, worker_limits=False):
            return dict(self.job) if job_id == self.job["id"] else None

        def update(self, job_id, **fields):
            self.job.update(fields)

    store = Store()
    monkeypatch.setattr(modal_app, "_store", lambda: store)
    monkeypatch.setattr(modal_app.downloads, "materialize", lambda *args, **kwargs: {})
    monkeypatch.setattr(modal_app, "data_vol", SimpleNamespace(reload=lambda: None, commit=lambda: None))
    monkeypatch.setattr(modal_app, "_finish", lambda *args, **kwargs: None)

    def synthesize(**kwargs):
        kwargs["out_path"].parent.mkdir(parents=True, exist_ok=True)
        kwargs["out_path"].write_bytes(b"0" * 2048)
        return {"path": str(kwargs["out_path"])}

    monkeypatch.setattr(modal_app, "tts_synthesize", synthesize)
    modal_app._run_tts("voice-job")
    assert voice_presets.sample_path(preset["id"]).is_file()


def test_preset_info_refreshes_volume_before_reporting_sample(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    # German is not in the bundled 240 samples, so the volume refresh path is the only source.
    preset = next(voice_presets.iter_presets(language="german"))
    generated = tmp_path / "generated.wav"
    generated.write_bytes(b"0" * 2048)
    calls = []

    def reload_volume():
        calls.append("reload")
        voice_presets.cache_sample(preset["id"], generated)

    runtime = Runtime(store=MemoryStore(), spawn=lambda job_id: "fc-test", mode="test", on_file_missing=reload_volume)
    response = TestClient(create_app(runtime)).get(f"/api/voice-presets/{preset['id']}")
    assert response.status_code == 200
    assert response.json()["sample_ready"] is True
    assert response.json()["sample_url"].endswith("sample.wav")
    assert calls == ["reload"]


def test_seed_samples_copies_m4a_once_and_descriptor_links_it(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(config, "PACKAGE_DIR", tmp_path / "package")
    preset = next(voice_presets.iter_presets(language="english"))
    source = config.PACKAGE_DIR / "voice_samples" / preset["id"] / "sample.m4a"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"m4a" * 1024)

    first = voice_presets.seed_samples()
    target = config.DATA_DIR / "voice-presets" / preset["id"] / "sample.m4a"
    assert first["available"] is True
    assert first["copied"] == 1
    assert first["missing"] == 239
    assert target.read_bytes() == source.read_bytes()
    descriptor = voice_presets.descriptor(preset)
    assert descriptor["sample_ready"] is True
    assert descriptor["sample_url"].endswith("sample.m4a")

    source.write_bytes(b"new" * 1024)
    second = voice_presets.seed_samples()
    assert second["copied"] == 0
    assert second["skipped"] == 1
    assert target.read_bytes() == b"m4a" * 1024


def test_seed_samples_is_safe_without_packaged_assets(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(config, "PACKAGE_DIR", tmp_path / "package")
    assert voice_presets.seed_samples() == {
        "available": False,
        "copied": 0,
        "skipped": 0,
        "missing": 0,
    }


def test_m4a_and_wav_files_are_served_with_audio_mime(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    preset = next(voice_presets.iter_presets(language="english"))
    reloads = []
    runtime = Runtime(
        store=MemoryStore(),
        spawn=lambda job_id: "fc-test",
        mode="test",
        on_file_missing=lambda: reloads.append("reload"),
    )
    client = TestClient(create_app(runtime))
    for suffix, media_type in (("m4a", "audio/mp4"), ("wav", "audio/")):
        path = tmp_path / "voice-presets" / preset["id"] / f"sample.{suffix}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(suffix.encode() * 1024)
        response = client.get(f"/api/files/voice-presets/{preset['id']}/sample.{suffix}")
        assert response.status_code == 200
        assert response.headers["content-type"].startswith(media_type)
        assert response.content == path.read_bytes()

    response = client.get(f"/api/voice-presets/{preset['id']}")
    assert response.status_code == 200
    assert response.json()["sample_url"].endswith("sample.m4a")
    assert reloads == []


def test_bundled_preset_sample_is_served_without_a_paid_job(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    spawned = []
    commits = []
    runtime = Runtime(
        store=MemoryStore(),
        spawn=lambda job_id: spawned.append(job_id) or "fc-test",
        mode="test",
        commit=lambda: commits.append("commit"),
    )
    client = TestClient(create_app(runtime))
    preset = next(voice_presets.iter_presets(language="english"))

    info = client.get(f"/api/voice-presets/{preset['id']}")
    assert commits == ["commit"]
    assert info.status_code == 200
    assert info.json()["sample_ready"] is True
    assert info.json()["sample_url"].endswith("sample.m4a")

    response = client.post(f"/api/voice-presets/{preset['id']}/sample")
    assert response.status_code == 200
    body = response.json()
    assert body["cached"] is True
    assert body["job"] is None
    assert body["sample"]["url"].endswith("sample.m4a")
    assert voice_presets.sample_path(preset["id"]).with_suffix(".m4a").is_file()
    assert spawned == []


def test_seed_sample_ignores_languages_without_a_bundle(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    german = next(voice_presets.iter_presets(language="german"))
    assert voice_presets.seed_sample(german["id"]) is None
    assert voice_presets.find_sample(german["id"]) is None
