import time

import pytest
from fastapi.testclient import TestClient

from studio import config, registry
from studio.api import Runtime, create_app
from studio.store import MemoryStore


def make_client(tmp_path, monkeypatch, *, mode="test", auth_key="", spawn=None, cancel=None):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    config.ensure_dirs()
    store = MemoryStore()
    runtime = Runtime(
        store=store,
        spawn=spawn or (lambda job_id: None),
        mode=mode,
        auth_key=auth_key,
        cancel=cancel,
    )
    return TestClient(create_app(runtime)), store


def test_health_and_catalog(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch)
    assert client.get("/api/health").json()["ok"] is True
    catalog = client.get("/api/catalog").json()
    assert any(m["id"] == "h3-image-quick" for m in catalog["models"])


def test_create_job_validates_prompt(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch)
    response = client.post("/api/jobs", json={"model_id": "h3-image-quick", "params": {"prompt": ""}})
    assert response.status_code == 400


def test_create_job_and_cancel(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch)
    response = client.post("/api/jobs", json={"model_id": "h3-image-quick", "params": {"prompt": "test"}})
    assert response.status_code == 200
    job = response.json()
    assert job["status"] == "queued"
    assert job["cost_estimate"] > 0
    canceled = client.post(f"/api/jobs/{job['id']}/cancel").json()
    assert canceled["status"] == "canceled"


def test_auth_required(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    config.ensure_dirs()
    runtime = Runtime(store=MemoryStore(), spawn=lambda job_id: None, mode="test", auth_key="secret")
    client = TestClient(create_app(runtime))
    assert client.get("/api/connection").status_code == 401
    assert client.get("/api/connection", headers={"X-Studio-Key": "secret"}).json()["ok"] is True
    assert client.get("/api/catalog").status_code == 401
    assert client.get("/api/catalog", headers={"X-Studio-Key": "secret"}).status_code == 200


def test_modal_auth_fails_closed_when_key_is_missing(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch, mode="modal", auth_key="")
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["auth_required"] is True
    assert health.json()["auth_configured"] is False
    assert client.get("/api/catalog").status_code == 503
    assert client.post("/api/jobs", json={"model_id": "h3-image-quick"}).status_code == 503


def test_modal_cancel_uses_function_call_id(tmp_path, monkeypatch):
    canceled_calls = []
    client, store = make_client(
        tmp_path,
        monkeypatch,
        mode="modal",
        auth_key="secret",
        spawn=lambda job_id: "fc-test-123",
        cancel=canceled_calls.append,
    )
    headers = {"X-Studio-Key": "secret"}
    response = client.post(
        "/api/jobs", headers=headers, json={"model_id": "h3-image-quick", "params": {"prompt": "test"}}
    )
    assert response.status_code == 200
    job = response.json()
    assert job["modal_function_call_id"] == "fc-test-123"
    response = client.post(f"/api/jobs/{job['id']}/cancel", headers=headers)
    assert response.status_code == 200
    assert response.json()["status"] == "canceled"
    assert canceled_calls == ["fc-test-123"]
    # A cancelled job reserves nothing extra: the reservation closes at the
    # spend that really happened.
    assert store.committed_today() == 0


def test_modal_cancel_failure_is_not_reported_as_success(tmp_path, monkeypatch):
    def fail_cancel(function_call_id):
        raise RuntimeError("unavailable")

    client, store = make_client(
        tmp_path,
        monkeypatch,
        mode="modal",
        auth_key="secret",
        spawn=lambda job_id: "fc-test-123",
        cancel=fail_cancel,
    )
    headers = {"X-Studio-Key": "secret"}
    response = client.post(
        "/api/jobs", headers=headers, json={"model_id": "h3-image-quick", "params": {"prompt": "test"}}
    )
    job_id = response.json()["id"]
    response = client.post(f"/api/jobs/{job_id}/cancel", headers=headers)
    assert response.status_code == 502
    assert store.get(job_id)["status"] == "queued"
    assert store.get(job_id)["cancel_requested"] is True


def test_modal_spawn_requires_function_call_id(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch, mode="modal", auth_key="secret")
    response = client.post(
        "/api/jobs",
        headers={"X-Studio-Key": "secret"},
        json={"model_id": "h3-image-quick", "params": {"prompt": "test"}},
    )
    # The remote call may exist even though its id is unknown: the job stays
    # open, so a retry with the same key never buys a second GPU run.
    assert response.status_code == 200
    assert response.json()["status"] == "submit_unknown"
    assert store.list()[0]["status"] == "submit_unknown"


def test_unverified_model_and_unknown_tts_mode_are_rejected(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch)
    response = client.post("/api/jobs", json={"model_id": "wan22-a14b", "params": {"prompt": "test"}})
    assert response.status_code == 409
    response = client.post(
        "/api/jobs",
        json={"model_id": "qwen3-tts", "params": {"tts_text": "test", "tts_mode": "unknown"}},
    )
    assert response.status_code == 409


def test_voice_design_is_explicitly_adapter_unverified(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch)
    response = client.post(
        "/api/jobs",
        json={"model_id": "qwen3-tts", "params": {"tts_text": "test", "tts_mode": "design"}},
    )
    assert response.status_code == 200
    assert response.json()["verification"] == "real-gpu"
    assert response.json()["params"]["tts_mode"] == "design"



def test_short_russian_modal_tts_quote_leaves_time_for_cold_production_worker(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    spawned = []
    runtime = Runtime(store=MemoryStore(), spawn=spawned.append, missing_weights_gb=lambda _model, _params: 0)
    client = TestClient(create_app(runtime))
    payload = {"model_id": "qwen3-tts", "params": {"tts_language": "Russian", "tts_mode": "preset", "tts_text": "Начинаем съёмку у озера в семь утра."}}

    quote = client.post("/api/quote", json=payload)
    assert quote.status_code == 200
    quoted = quote.json()
    assert quoted["gpu"] == "L4"
    rate = registry.gpus()["L4"]["usd_per_sec"]
    assert 58.5 < quoted["cost_limit_usd"] / rate < 90
    assert quoted["cost_limit_usd"] < 0.02
    admitted = client.post("/api/jobs", json=payload)
    assert admitted.status_code == 200
    assert admitted.json()["gpu_cost_limit_usd"] == quoted["cost_limit_usd"]
    assert spawned == [admitted.json()["id"]]

    monkeypatch.setattr(config, "MAX_JOB_COST_USD", 0.01)
    assert client.post("/api/quote", json=payload).status_code == 429
    assert client.post("/api/jobs", json=payload).status_code == 429
    assert len(spawned) == 1

def test_minimax_video_rejects_above_720p(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch)
    for resolution in ("1080p", "2k", "2K"):
        response = client.post(
            "/api/jobs",
            json={"model_id": "h3-video-quick", "params": {"prompt": "test", "resolution": resolution}},
        )
        assert response.status_code == 400


@pytest.mark.parametrize(
    ("setting", "value"),
    [("MAX_JOB_COST_USD", 0.01), ("MAX_JOB_SECONDS", 1), ("DAILY_CAP_USD", 0.01)],
)
def test_admission_enforces_hard_caps(tmp_path, monkeypatch, setting, value):
    client, store = make_client(tmp_path, monkeypatch)
    monkeypatch.setattr(config, setting, value)
    response = client.post("/api/jobs", json={"model_id": "h3-image-quick", "params": {"prompt": "test"}})
    assert response.status_code == 429
    assert store.list() == []


def test_manual_gpu_is_ignored_by_job_api(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch)
    response = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "gpu": "B300", "params": {"prompt": "test"}},
    )
    assert response.status_code == 200
    job = response.json()
    assert job["gpu"] == registry.gpu_options(registry.get_model("h3-image-quick"))[0]
    assert job["gpu"] != "B300"
    assert job["gpu_selection"] == "automatic_full_cost"


def test_tts_reference_duration_limit_is_enforced(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch)
    audio = config.UPLOAD_DIR / "long.wav"
    audio.write_bytes(b"not-a-real-audio-file")
    monkeypatch.setattr(
        "studio.api.asset_descriptor",
        lambda rel, path: {"rel": rel, "name": path.name, "kind": "audio", "channels": 1, "duration": 31.0},
    )
    response = client.post(
        "/api/jobs",
        json={
            "model_id": "qwen3-tts",
            "params": {"tts_text": "test", "tts_mode": "clone"},
            "inputs": {"audio": [{"rel": "uploads/long.wav"}]},
        },
    )
    assert response.status_code == 400
    assert "30" in response.json()["detail"]
    assert store.list() == []


def test_tbdub_teacher_rejects_unvalidated_step_count(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch)
    response = client.post(
        "/api/jobs",
        json={"model_id": "tbdub-teacher", "params": {"lipsync_steps": 20}},
    )
    assert response.status_code == 400
    assert "30" in response.json()["detail"]
    assert store.list() == []


def test_tbdub_student_uses_only_official_two_steps(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch)
    (config.UPLOAD_DIR / "face.mp4").write_bytes(b"video")
    (config.UPLOAD_DIR / "voice.wav").write_bytes(b"audio")
    monkeypatch.setattr(
        "studio.api.asset_descriptor",
        lambda rel, path: {
            "rel": rel, "name": path.name, "duration": 5.0,
            **({"kind": "video", "width": 1280, "height": 720} if path.suffix == ".mp4" else {"kind": "audio", "channels": 1}),
        },
    )
    response = client.post(
        "/api/jobs",
        json={
            "model_id": "tbdub-student",
            "params": {"lipsync_steps": 2},
            "inputs": {"video": [{"rel": "uploads/face.mp4"}], "audio": [{"rel": "uploads/voice.wav"}]},
        },
    )
    assert response.status_code == 200, response.json()
    assert response.json()["gpu"] == "L40S"
    assert response.json()["params"]["lipsync_steps"] == 2
    quote = client.post("/api/quote?input_seconds=5", json={"model_id": "tbdub-student"}).json()
    job = response.json()
    assert job["cost_limit_usd"] == quote["cost_limit_usd"]
    assert job["gpu_cost_limit_usd"] < job["cost_limit_usd"]
    assert job["tbdub_cpu_budget_seconds"] >= quote["tbdub_cpu_seconds"] > 0
    assert not job["prepare_weights"] and job["weight_prep_budget_seconds"] == 0
    rejected = client.post(
        "/api/jobs",
        json={
            "model_id": "tbdub-student",
            "params": {"lipsync_steps": 30},
            "inputs": {"video": [{"rel": "uploads/face.mp4"}], "audio": [{"rel": "uploads/voice.wav"}]},
        },
    )
    assert rejected.status_code == 400


def test_daily_cap_is_applied_without_redeploy(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch)
    response = client.post("/api/daily-cap", json={"daily_cap_usd": 12.5})
    assert response.status_code == 200
    assert response.json()["daily_cap_usd"] == 12.5
    assert response.json()["spent_today_usd"] == 0
    stats = client.get("/api/stats")
    assert stats.status_code == 200
    assert stats.json()["daily_cap_usd"] == 12.5
    for value in (-1, "not-a-number", "NaN", "Infinity"):
        assert client.post("/api/daily-cap", json={"daily_cap_usd": value}).status_code == 400
    assert client.get("/api/stats").json()["daily_cap_usd"] == 12.5


def test_spend_summary_does_not_wait_for_job_reconciliation(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch, auth_key="secret")
    monkeypatch.setattr(config, "DAILY_CAP_USD", 1.23)
    def cannot_scan():
        raise AssertionError("The settings summary must not scan active jobs")
    monkeypatch.setattr(store, "budget_jobs", cannot_scan)
    assert client.get("/api/spend-summary").status_code == 401
    response = client.get("/api/spend-summary", headers={"X-Studio-Key": "secret"})
    assert response.json() == {"spent_today_usd": 0, "daily_cap_usd": 1.23}


@pytest.mark.parametrize("name", ["broken.png", "audio.wav", "folder.png"])
def test_edit_rejects_non_images_before_spawning(tmp_path, monkeypatch, name):
    client, store = make_client(tmp_path, monkeypatch)
    upload = config.UPLOAD_DIR / name
    if name == "folder.png":
        upload.mkdir()
    else:
        upload.write_bytes(b"broken media")

    response = client.post("/api/jobs", json={
        "model_id": "h3-image-edit-quick",
        "params": {"prompt": "adjust the lighting"},
        "inputs": {"images": [{"rel": f"uploads/{name}"}]},
    })
    assert response.status_code == 400
    assert not store.list()


def test_upload_rejects_corrupt_image_without_retaining_it(tmp_path, monkeypatch):
    client, _ = make_client(tmp_path, monkeypatch)
    response = client.post("/api/upload", files={"file": ("broken.png", b"broken media", "image/png")})
    assert response.status_code == 400
    assert not list(config.UPLOAD_DIR.iterdir())


def test_invalid_numeric_parameter_is_rejected_before_spawning(tmp_path, monkeypatch):
    client, store = make_client(tmp_path, monkeypatch)
    response = client.post("/api/jobs", json={
        "model_id": "h3-image-quick",
        "params": {"prompt": "test", "seed": "Infinity"},
    })
    assert response.status_code == 400
    assert not store.list()


@pytest.mark.parametrize("literal", [
    "null", "true", "false", '"0.10"', "-0.01", "NaN", "Infinity", "-Infinity", "1e400", "[]", "{}",
])
def test_invalid_explicit_job_approval_fails_closed(tmp_path, monkeypatch, literal):
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, spawn=spawned.append)
    response = client.post(
        "/api/jobs",
        content=('{"model_id":"h3-image-quick","params":{"prompt":"test"},"approved_max_usd":' + literal + '}'),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 422
    assert response.json() == {"detail": {"code": "invalid_approved_max_usd"}}
    assert store.list() == []
    assert spawned == []


@pytest.mark.parametrize("approved", [1, 1.0])
def test_job_approval_advertisement_and_accepted_positive_numbers(tmp_path, monkeypatch, approved):
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, auth_key="secret", spawn=spawned.append)
    headers = {"X-Studio-Key": "secret"}
    payload = {"model_id": "h3-image-quick", "params": {"prompt": "test"}, "approved_max_usd": approved}
    assert client.get("/api/connection").status_code == 401
    assert client.post("/api/quote", json=payload).status_code == 401
    expected = {"approved_max_usd": True}
    assert client.get("/api/connection", headers=headers).json()["capabilities"] == expected
    quote = client.post("/api/quote", headers=headers, json=payload).json()
    assert quote["capabilities"] == expected
    assert isinstance(quote["cost_usd"], float) and isinstance(quote["cost_limit_usd"], float)
    response = client.post("/api/jobs", headers=headers, json=payload)
    assert response.status_code == 200
    row = response.json()
    assert row["cost_limit_usd"] <= approved
    assert store.get(row["id"])["approved_max_usd"] == approved
    assert spawned == [row["id"]]


def test_lipsync_admission_rechecks_uploaded_lengths_and_cold_weight_reserve(tmp_path, monkeypatch):
    from studio import api

    spawned = []
    missing = 0.0
    client, store = make_client(tmp_path, monkeypatch, spawn=spawned.append)
    client.app.state.runtime.missing_weights_gb = lambda _model, _params: missing
    files = {"video": ("clip.mp4", 5.28), "audio": ("voice.wav", 4.48)}
    for name, _ in files.values():
        (config.UPLOAD_DIR / name).write_bytes(b"asset")
    monkeypatch.setattr(api, "asset_descriptor", lambda rel, path: next(
        {"kind": kind, "name": name, "duration": duration, "width": 720, "height": 1280, "channels": 1}
        for kind, (name, duration) in files.items() if path.name == name
    ))
    payload = {
        "model_id": "tbdub-student",
        "params": {"lipsync_steps": 2},
        "inputs": {kind: [{"rel": f"uploads/{name}"}] for kind, (name, _) in files.items()},
        "meta": {"idempotencyKey": "quote-on-warm-inputs"},
    }
    old = client.post("/api/quote?input_seconds=4.48", json=payload).json()
    missing = 15.27
    fresh = client.post("/api/quote?input_seconds=5.28", json=payload).json()
    assert fresh["tbdub_weight_download_seconds"] > 0
    assert fresh["cost_limit_usd"] > old["cost_limit_usd"]

    rejected = client.post("/api/jobs", json={**payload, "approved_max_usd": old["cost_limit_usd"]})
    assert rejected.status_code == 409
    assert rejected.json() == {"detail": {
        "code": "approved_max_usd_exceeded",
        "approved_max_usd": old["cost_limit_usd"],
        "cost_limit_usd": fresh["cost_limit_usd"],
        "cost_usd": fresh["cost_usd"],
    }}
    assert spawned == []
    assert store.list() == []
    assert store.committed_today() == 0

    accepted = client.post("/api/jobs", json={**payload, "approved_max_usd": fresh["cost_limit_usd"]})
    assert accepted.status_code == 200
    assert accepted.json()["cost_limit_usd"] == fresh["cost_limit_usd"]
    assert spawned == [accepted.json()["id"]]


@pytest.mark.parametrize("state", ["queued", "done"])
def test_existing_job_is_attached_without_a_new_approval_or_daily_reserve(tmp_path, monkeypatch, state):
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, spawn=spawned.append)
    body = {"model_id": "h3-image-quick", "params": {"prompt": "test"}, "meta": {"idempotencyKey": "hold"}}
    first = client.post("/api/jobs", json={**body, "approved_max_usd": 0.8}).json()
    if state == "done":
        store.update(first["id"], status="done", finished_at=time.time())
    monkeypatch.setattr(config, "DAILY_CAP_USD", 0.000001)
    monkeypatch.setattr(config, "MAX_JOB_COST_USD", 0.000001)

    followed = client.post("/api/jobs", json={**body, "approved_max_usd": 0})
    assert followed.status_code == 200
    assert followed.json()["id"] == first["id"]
    assert followed.json()["approved_max_usd"] == 0.8
    assert followed.json()["deduplicated"] is True
    assert spawned == [first["id"]]


def test_terminal_error_successor_needs_its_own_approval(tmp_path, monkeypatch):
    spawned = []
    client, store = make_client(tmp_path, monkeypatch, spawn=spawned.append)
    body = {"model_id": "h3-image-quick", "params": {"prompt": "test"}, "meta": {"idempotencyKey": "retry"}}
    first = client.post("/api/jobs", json=body).json()
    store.update(first["id"], status="error", finished_at=time.time())
    rejected = client.post("/api/jobs", json={**body, "approved_max_usd": 0})
    assert rejected.status_code == 409
    assert rejected.json()["detail"]["code"] == "approved_max_usd_exceeded"
    assert spawned == [first["id"]]
    assert len(store.list()) == 1
