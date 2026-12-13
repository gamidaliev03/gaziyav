"""Regression tests for SVC-08, SVC-09, SVC-10 (backend), and SVC-12."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import io
import os
from pathlib import Path
import threading
import time

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from studio import api, config, result_retention, voice_presets
from studio.api import Runtime, create_app
from studio.store import DictStore, LocalDict, MemoryStore


SENTINEL_KEY = "sentinel-workspace-key-svc10-987654"
AUTH_HEADER = {"X-Studio-Key": SENTINEL_KEY}


def _png_bytes(color: tuple[int, int, int]) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), color=color).save(buf, format="PNG")
    return buf.getvalue()


def _make_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, *, store=None, spawn=None, auth_key: str = "", mode: str = "test"):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "COMFY_HOME", tmp_path / "comfy")
    monkeypatch.setattr(config, "COMFY_MODELS", tmp_path / "comfy" / "models")
    monkeypatch.setattr(config, "COMFY_INPUT", tmp_path / "comfy" / "input")
    monkeypatch.setattr(config, "COMFY_OUTPUT", tmp_path / "comfy" / "output")
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "VOICE_PRESETS_DIR", tmp_path / "voice-presets")
    monkeypatch.setattr(config, "HF_HOME", tmp_path / "hf")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    monkeypatch.setattr(config, "DAILY_CAP_USD", 0.80)
    monkeypatch.setattr(config, "MAX_JOB_COST_USD", 0.80)
    config.ensure_dirs()
    st = store if store is not None else MemoryStore()
    rt = Runtime(
        store=st,
        spawn=spawn or (lambda job_id: f"fc-{job_id}"),
        auth_key=auth_key,
        mode=mode,
    )
    return TestClient(create_app(rt)), st, rt


# ------------------------------------------------------------------ SVC-08


def test_svc08_rejects_malformed_and_fractional_cent_daily_caps_without_mutation(tmp_path, monkeypatch):
    client, _, _ = _make_client(tmp_path, monkeypatch, auth_key=SENTINEL_KEY)
    assert client.get("/api/spend-summary", headers=AUTH_HEADER).json()["daily_cap_usd"] == 0.80

    invalid_payloads = [
        {"daily_cap_usd": False},
        {"daily_cap_usd": True},
        {"daily_cap_usd": 0.003},
        {"daily_cap_usd": 0.805},
        {"daily_cap_usd": 1.239},
        {"daily_cap_usd": None},
        {"daily_cap_usd": -0.01},
        {"daily_cap_usd": -1},
        {"daily_cap_usd": "0.80"},
        {"daily_cap_usd": "false"},
        {"daily_cap_usd": "NaN"},
        {"daily_cap_usd": "Infinity"},
        {"daily_cap_usd": 1e20},
        {"daily_cap_cents": True},
        {"daily_cap_cents": -1},
        {"daily_cap_cents": 12.5},
        {"unlimited": "true"},
        {"unlimited": True, "daily_cap_usd": 1.0},
        {"unlimited": False, "daily_cap_usd": 0},
        {},
    ]
    for body in invalid_payloads:
        resp = client.post("/api/daily-cap", json=body, headers=AUTH_HEADER)
        assert resp.status_code in (400, 422), f"Expected 400/422 for {body!r}, got {resp.status_code}: {resp.text}"
        assert client.get("/api/spend-summary", headers=AUTH_HEADER).json()["daily_cap_usd"] == 0.80

    # Exact valid dollar value
    ok_exact = client.post("/api/daily-cap", json={"daily_cap_usd": 0.80}, headers=AUTH_HEADER)
    assert ok_exact.status_code == 200
    assert ok_exact.json()["daily_cap_usd"] == 0.80
    assert ok_exact.json()["daily_cap_cents"] == 80
    assert ok_exact.json()["daily_cap_unlimited"] is False

    # Exact integer cents value
    ok_cents = client.post("/api/daily-cap", json={"daily_cap_cents": 125}, headers=AUTH_HEADER)
    assert ok_cents.status_code == 200
    assert ok_cents.json()["daily_cap_usd"] == 1.25
    assert ok_cents.json()["daily_cap_cents"] == 125
    assert ok_cents.json()["daily_cap_unlimited"] is False

    # Explicit unlimited choice is visibly distinct
    ok_unlim = client.post("/api/daily-cap", json={"unlimited": True}, headers=AUTH_HEADER)
    assert ok_unlim.status_code == 200
    assert ok_unlim.json()["daily_cap_usd"] == 0.0
    assert ok_unlim.json()["daily_cap_cents"] == 0
    assert ok_unlim.json()["daily_cap_unlimited"] is True

    # Deliberate numeric zero compatibility
    ok_zero = client.post("/api/daily-cap", json={"daily_cap_usd": 0}, headers=AUTH_HEADER)
    assert ok_zero.status_code == 200
    assert ok_zero.json()["daily_cap_usd"] == 0.0
    assert ok_zero.json()["daily_cap_unlimited"] is True


def test_svc08_atomic_cap_enforcement_refuses_11_cents_with_70_cents_committed_against_80_cent_cap(tmp_path, monkeypatch):
    spawned = []
    client, store, _ = _make_client(tmp_path, monkeypatch, spawn=spawned.append, auth_key=SENTINEL_KEY)
    # Seed $0.70 already committed today against $0.80 cap
    store.put({
        "id": "prior-job",
        "model_id": "h3-image-quick",
        "status": "done",
        "created_at": time.time() - 10,
        "finished_at": time.time() - 5,
        "cost_usd": 0.70,
    })

    # Force next job's cost_limit to $0.11 -> must be refused atomically
    monkeypatch.setattr(api, "_job_budget", lambda model, plan: (0.08, 0.11, 0.10, 0, 600))
    refused = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "over cap"}},
        headers=AUTH_HEADER,
    )
    assert refused.status_code == 429
    assert spawned == []

    # Force next job's cost_limit to exact $0.10 -> allowed ($0.70 + $0.10 == $0.80)
    monkeypatch.setattr(api, "_job_budget", lambda model, plan: (0.07, 0.10, 0.09, 0, 600))
    accepted = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "exact fit"}},
        headers=AUTH_HEADER,
    )
    assert accepted.status_code == 200
    assert len(spawned) == 1

    # Another $0.01 job must now be refused
    monkeypatch.setattr(api, "_job_budget", lambda model, plan: (0.01, 0.01, 0.01, 0, 600))
    refused_again = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "one cent over"}},
        headers=AUTH_HEADER,
    )
    assert refused_again.status_code == 429
    assert len(spawned) == 1


# ------------------------------------------------------------------ SVC-09


def test_svc09_constrains_media_delivery_to_approved_assets_and_roots(tmp_path, monkeypatch):
    client, store, _ = _make_client(tmp_path, monkeypatch, auth_key=SENTINEL_KEY, mode="modal")

    # Non-media runtime files under DATA_DIR
    dummy_comfy = config.COMFY_HOME / "dummy.txt"
    dummy_comfy.write_text("runtime-secret", encoding="utf-8")
    dummy_hf = config.HF_HOME / "token.txt"
    dummy_hf.write_text("hf-cache", encoding="utf-8")
    dummy_upload_txt = config.UPLOAD_DIR / "notes.txt"
    dummy_upload_txt.write_text("not-media", encoding="utf-8")

    # Authenticated requests for runtime/unregistered files must fail with 403 or 404
    for route in ("/api/files", "/api/download"):
        for forbidden_rel in ("comfy/dummy.txt", "hf/token.txt", "uploads/notes.txt", "out/unregistered/file.png"):
            resp = client.get(f"{route}/{forbidden_rel}", headers=AUTH_HEADER)
            assert resp.status_code in (403, 404), f"{route}/{forbidden_rel} returned {resp.status_code}"
            assert b"runtime-secret" not in resp.content

    # Upload a valid PNG image -> receives opaque asset_id and works with 200 & 206 Range + no-store
    png = _png_bytes((12, 34, 56))
    uploaded = client.post("/api/upload", files={"file": ("frame.png", png, "image/png")}, headers=AUTH_HEADER)
    assert uploaded.status_code == 200
    asset = uploaded.json()
    assert asset["asset_id"].startswith("ast_")
    rel = asset["rel"]

    # Missing auth -> 401
    assert client.get(f"/api/files/{rel}").status_code == 401
    assert client.get(f"/api/assets/{asset['asset_id']}").status_code == 401

    # Valid authenticated read (200 and 206 Range)
    full_resp = client.get(f"/api/files/{rel}", headers=AUTH_HEADER)
    assert full_resp.status_code == 200
    assert full_resp.content == png
    assert full_resp.headers["cache-control"] == "private, no-store"

    range_resp = client.get(f"/api/files/{rel}", headers={**AUTH_HEADER, "Range": "bytes=0-7"})
    assert range_resp.status_code == 206
    assert range_resp.content == png[:8]
    assert range_resp.headers["cache-control"] == "private, no-store"

    # Opaque asset route works for both view and download
    opaque_view = client.get(f"/api/assets/{asset['asset_id']}", headers=AUTH_HEADER)
    assert opaque_view.status_code == 200 and opaque_view.content == png
    opaque_dl = client.get(f"/api/assets/{asset['asset_id']}/download", headers=AUTH_HEADER)
    assert opaque_dl.status_code == 200 and opaque_dl.content == png

    # Symlink alias inside uploads/ pointing outside approved root (to comfy/dummy.txt) -> 403
    escape_link = config.UPLOAD_DIR / "escape.png"
    escape_link.symlink_to(dummy_comfy)
    assert client.get("/api/files/uploads/escape.png", headers=AUTH_HEADER).status_code == 403
    assert client.get("/api/download/uploads/escape.png", headers=AUTH_HEADER).status_code == 403

    # Registered job output works; unregistered sibling in same job folder is blocked; retention marker blocked
    out_dir = config.OUT_DIR / "job-valid"
    out_dir.mkdir(parents=True)
    (out_dir / "result.png").write_bytes(png)
    (out_dir / "unlisted.png").write_bytes(png)
    result_retention.write_marker({"id": "job-valid", "result_retention_policy": 1}, time.time())
    store.put({
        "id": "job-valid",
        "status": "done",
        "result_retention_policy": 1,
        "created_at": time.time() - 5,
        "finished_at": time.time() - 1,
        "outputs": [{"rel": "out/job-valid/result.png", "bytes": len(png)}],
    })
    assert client.get("/api/files/out/job-valid/result.png", headers=AUTH_HEADER).status_code == 200
    assert client.get("/api/files/out/job-valid/unlisted.png", headers=AUTH_HEADER).status_code in (403, 404)
    assert client.get(f"/api/files/out/job-valid/{result_retention.MARKER}", headers=AUTH_HEADER).status_code == 403

    # Cross-job symlink to live output -> 403
    other_dir = config.OUT_DIR / "job-other"
    other_dir.mkdir(parents=True)
    (other_dir / "stolen.png").symlink_to(out_dir / "result.png")
    store.put({
        "id": "job-other",
        "status": "done",
        "created_at": time.time() - 5,
        "finished_at": time.time() - 1,
        "outputs": [{"rel": "out/job-other/stolen.png", "bytes": len(png)}],
    })
    assert client.get("/api/files/out/job-other/stolen.png", headers=AUTH_HEADER).status_code == 403

    # Voice preset sample allowed, metadata json blocked
    preset = next(voice_presets.iter_presets(language="english"))
    vp_dir = config.DATA_DIR / "voice-presets" / preset["id"]
    vp_dir.mkdir(parents=True)
    (vp_dir / "sample.wav").write_bytes(b"RIFF" + b"\x00" * 1200)
    (vp_dir / "sample.json").write_text('{"secret":true}', encoding="utf-8")
    assert client.get(f"/api/files/voice-presets/{preset['id']}/sample.wav", headers=AUTH_HEADER).status_code == 200
    assert client.get(f"/api/files/voice-presets/{preset['id']}/sample.json", headers=AUTH_HEADER).status_code == 403

    # Expired output returns 410
    exp_dir = config.OUT_DIR / "job-expired"
    exp_dir.mkdir(parents=True)
    (exp_dir / "old.png").write_bytes(png)
    store.put({
        "id": "job-expired",
        "status": "done",
        "result_retention_policy": 1,
        "created_at": time.time() - 200_000,
        "finished_at": time.time() - 100_000,
        "outputs": [{"rel": "out/job-expired/old.png", "bytes": len(png)}],
    })
    assert client.get("/api/files/out/job-expired/old.png", headers=AUTH_HEADER).status_code == 410

    # Concurrent cleanup race between validation and FileResponse open -> clean 404 (not 500)
    race_target = config.UPLOAD_DIR / "raced.png"
    race_target.write_bytes(png)
    real_stat = Path.stat
    calls = {"count": 0}

    def race_stat(self, *args, **kwargs):
        if self == race_target:
            calls["count"] += 1
            if calls["count"] >= 4 and os.path.exists(self):
                os.unlink(self)
        return real_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", race_stat)
    raced_resp = client.get("/api/files/uploads/raced.png", headers=AUTH_HEADER)
    assert raced_resp.status_code == 404


# ------------------------------------------------------------------ SVC-10


def test_svc10_rejects_query_workspace_key_and_enforces_scoped_media_grants(tmp_path, monkeypatch):
    client, _, rt = _make_client(tmp_path, monkeypatch, auth_key=SENTINEL_KEY, mode="modal")
    png_a = _png_bytes((255, 0, 0))
    png_b = _png_bytes((0, 255, 0))
    rel_a = client.post("/api/upload", files={"file": ("a.png", png_a, "image/png")}, headers=AUTH_HEADER).json()["rel"]
    rel_b = client.post("/api/upload", files={"file": ("b.png", png_b, "image/png")}, headers=AUTH_HEADER).json()["rel"]

    # Long-lived workspace key in query string is rejected on ALL protected routes
    assert client.get(f"/api/connection?key={SENTINEL_KEY}").status_code == 401
    assert client.get(f"/api/catalog?key={SENTINEL_KEY}").status_code == 401
    assert client.get(f"/api/files/{rel_a}?key={SENTINEL_KEY}").status_code == 401
    assert client.get(f"/api/download/{rel_a}?key={SENTINEL_KEY}").status_code == 401

    # Desktop header auth continues to work
    assert client.get("/api/connection", headers=AUTH_HEADER).status_code == 200
    assert client.get(f"/api/files/{rel_a}", headers=AUTH_HEADER).status_code == 200

    # Issuing a grant for an unauthorized runtime file is refused
    (config.COMFY_HOME / "dummy.txt").write_text("nope", encoding="utf-8")
    assert client.post("/api/media-grant", json={"rel": "comfy/dummy.txt", "action": "view"}, headers=AUTH_HEADER).status_code == 403

    # Issue a short-lived view grant for rel_a
    view_grant = client.post("/api/media-grant", json={"rel": rel_a, "action": "view", "ttl_seconds": 60}, headers=AUTH_HEADER)
    assert view_grant.status_code == 200
    grant_data = view_grant.json()
    assert SENTINEL_KEY not in grant_data["grant"]
    assert SENTINEL_KEY not in grant_data["url"]

    # Works for viewing rel_a (including Range 206 seeking) WITHOUT sending X-Studio-Key header
    ok_view = client.get(grant_data["url"])
    assert ok_view.status_code == 200 and ok_view.content == png_a
    ok_range = client.get(grant_data["url"], headers={"Range": "bytes=0-3"})
    assert ok_range.status_code == 206 and ok_range.content == png_a[:4]

    # Scoped to single asset & request class: cannot view rel_b or download rel_a
    assert client.get(f"/api/files/{rel_b}?grant={grant_data['grant']}").status_code == 401
    assert client.get(f"/api/download/{rel_a}?grant={grant_data['grant']}").status_code == 401

    # Download grant works for download, not view
    dl_grant = client.post("/api/media-grant", json={"rel": rel_a, "action": "download", "ttl_seconds": 60}, headers=AUTH_HEADER).json()
    assert SENTINEL_KEY not in dl_grant["url"]
    assert client.get(dl_grant["url"]).status_code == 200
    assert client.get(f"/api/files/{rel_a}?grant={dl_grant['grant']}").status_code == 401

    # Revoking single grant immediately invalidates only that grant
    assert client.post("/api/media-grant/revoke", json={"grant_id": view_grant.json()["grant_id"]}, headers=AUTH_HEADER).status_code == 200
    assert client.get(grant_data["url"]).status_code == 401
    assert client.get(dl_grant["url"]).status_code == 200

    # Revoking all grants invalidates remaining grants
    assert client.post("/api/media-grant/revoke", json={"all": True}, headers=AUTH_HEADER).status_code == 200
    assert client.get(dl_grant["url"]).status_code == 401

    # Expired grant is rejected
    expired = rt.media_grants.issue(SENTINEL_KEY, rel=rel_a, action="view", ttl_seconds=1, now_ts=time.time() - 10)
    assert client.get(f"/api/files/{rel_a}?grant={expired['grant']}").status_code == 401


# ------------------------------------------------------------------ SVC-12


@pytest.mark.parametrize("use_dict_store", [False, True])
def test_svc12_idempotency_rejects_overlength_keys_and_payload_collisions(tmp_path, monkeypatch, use_dict_store):
    spawned = []
    store = DictStore("svc12-test", jobs=LocalDict()) if use_dict_store else MemoryStore()
    client, _, _ = _make_client(tmp_path, monkeypatch, store=store, spawn=spawned.append, auth_key=SENTINEL_KEY)
    monkeypatch.setattr(config, "DAILY_CAP_USD", 10.0)

    # 1. Two 201-char keys sharing a 200-char prefix -> rejected with 422 without truncation or dispatch
    prefix = "k" * 200
    r1 = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "Prompt A"}, "meta": {"idempotencyKey": prefix + "A"}},
        headers=AUTH_HEADER,
    )
    r2 = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "Prompt B"}, "meta": {"idempotencyKey": prefix + "B"}},
        headers=AUTH_HEADER,
    )
    assert r1.status_code == 422
    assert r2.status_code == 422
    assert spawned == []

    # 2. Identical valid short key with same payload -> deduplicated, dispatch count stays 1
    first = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "Prompt A"}, "meta": {"idempotencyKey": "short-key-1"}},
        headers=AUTH_HEADER,
    )
    assert first.status_code == 200
    first_job = first.json()
    assert len(spawned) == 1

    retry = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "Prompt A"}, "meta": {"idempotencyKey": "short-key-1"}},
        headers=AUTH_HEADER,
    )
    assert retry.status_code == 200
    assert retry.json()["id"] == first_job["id"]
    assert retry.json()["deduplicated"] is True
    assert len(spawned) == 1

    # 3. Same valid short key with DIFFERENT prompt -> HTTP 409 before dispatch
    conflict = client.post(
        "/api/jobs",
        json={"model_id": "h3-image-quick", "params": {"prompt": "Prompt B"}, "meta": {"idempotencyKey": "short-key-1"}},
        headers=AUTH_HEADER,
    )
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["code"] == "idempotency_key_conflict"
    assert len(spawned) == 1

    # 4. Same valid short key with DIFFERENT media hashes -> HTTP 409 before dispatch
    img_a = client.post("/api/upload", files={"file": ("a.png", _png_bytes((10, 20, 30)), "image/png")}, headers=AUTH_HEADER).json()["rel"]
    img_b = client.post("/api/upload", files={"file": ("b.png", _png_bytes((200, 100, 50)), "image/png")}, headers=AUTH_HEADER).json()["rel"]

    edit_first = client.post(
        "/api/jobs",
        json={
            "model_id": "h3-image-edit-quick",
            "params": {"prompt": "relight"},
            "inputs": {"images": [{"rel": img_a}]},
            "meta": {"idempotencyKey": "edit-key-1"},
        },
        headers=AUTH_HEADER,
    )
    assert edit_first.status_code == 200
    assert len(spawned) == 2

    edit_conflict = client.post(
        "/api/jobs",
        json={
            "model_id": "h3-image-edit-quick",
            "params": {"prompt": "relight"},
            "inputs": {"images": [{"rel": img_b}]},
            "meta": {"idempotencyKey": "edit-key-1"},
        },
        headers=AUTH_HEADER,
    )
    assert edit_conflict.status_code == 409
    assert edit_conflict.json()["detail"]["code"] == "idempotency_key_conflict"
    assert len(spawned) == 2

    # Even if bytes at img_a are replaced with different content hash, collision is still caught
    (config.DATA_DIR / img_a).write_bytes(_png_bytes((99, 88, 77)))
    edit_mutated_media = client.post(
        "/api/jobs",
        json={
            "model_id": "h3-image-edit-quick",
            "params": {"prompt": "relight"},
            "inputs": {"images": [{"rel": img_a}]},
            "meta": {"idempotencyKey": "edit-key-1"},
        },
        headers=AUTH_HEADER,
    )
    assert edit_mutated_media.status_code == 409
    assert len(spawned) == 2


def test_svc12_concurrent_conflicting_requests_preserve_single_dispatch_and_409(tmp_path, monkeypatch):
    spawned = []
    barrier = threading.Barrier(2)
    client, _, _ = _make_client(tmp_path, monkeypatch, spawn=spawned.append, auth_key=SENTINEL_KEY)
    monkeypatch.setattr(config, "DAILY_CAP_USD", 10.0)

    def send(prompt: str):
        barrier.wait(timeout=5)
        return client.post(
            "/api/jobs",
            json={"model_id": "h3-image-quick", "params": {"prompt": prompt}, "meta": {"idempotencyKey": "race-key"}},
            headers=AUTH_HEADER,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(send, "Prompt Alpha")
        f2 = pool.submit(send, "Prompt Beta")
        statuses = sorted([f1.result(timeout=5).status_code, f2.result(timeout=5).status_code])

    assert statuses == [200, 409]
    assert len(spawned) == 1
