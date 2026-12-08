import asyncio
import threading
import time

import httpx
import pytest

from studio import api, config
from studio.api import Runtime, create_app
from studio.store import DictStore, LocalDict


KEY = {"x-studio-key": "fixture-key"}


@pytest.fixture
def controller(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    monkeypatch.setattr(config, "OUT_DIR", tmp_path / "out")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "WEB_DIR", tmp_path / "web")
    monkeypatch.setattr(config, "DAILY_CAP_USD", 5.0)
    config.ensure_dirs()
    store = DictStore("controller-test", jobs=LocalDict())
    return Runtime(store=store, spawn=lambda _: "fc-test", auth_key=KEY["x-studio-key"], mode="modal")


async def wait_until_started(event):
    assert await asyncio.to_thread(event.wait, 2)


def job_request(key):
    return {"model_id": "h3-image-quick", "params": {"prompt": "Synthetic fixture"}, "meta": {"idempotencyKey": key}}


def test_spend_receipts_are_read_only_during_a_blocked_write(controller, monkeypatch):
    started = threading.Event()
    release = threading.Event()
    canceled = []
    controller.cancel = canceled.append
    created = time.time() - 2000
    for job_id, status, cost in [("pending", "running", 0), ("stopped", "canceled", 0.1022),
                                 ("known-zero", "error", 0), ("unknown-zero", "error", 0)]:
        controller.store.put({"id": job_id, "kind": "image", "status": status, "cost_usd": cost,
                              "created_at": created, "started_at": created, "timeout_seconds": 1,
                              "finished_at": None if status == "running" else created + 1,
                              "cancel_requested": status == "running", "modal_function_call_id": "fc-private",
                              "params": {"prompt": "local synthetic prompt"}})
    controller.store.record_cost("known-zero", 0, 0, ok=False)
    before = dict(controller.store._dict.items())

    def commit():
        started.set()
        assert release.wait(5)

    controller.commit = commit
    monkeypatch.setattr(api, "asset_descriptor", lambda rel, _path: {"rel": rel, "kind": "image", "width": 1, "height": 1})

    async def check():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app(controller, controller_inputs=2)), base_url="http://test") as client:
            upload = asyncio.create_task(client.post("/api/upload", headers=KEY, files={"file": ("clip.png", b"fixture", "image/png")}))
            try:
                await wait_until_started(started)
                denied, pending, stopped, known, unknown, missing = await asyncio.wait_for(asyncio.gather(
                    client.get("/api/jobs/stopped/spend"),
                    *(client.get(f"/api/jobs/{job_id}/spend", headers=KEY)
                      for job_id in ("pending", "stopped", "known-zero", "unknown-zero", "missing")),
                ), 1)
                assert denied.status_code == 401
                for response in (pending, unknown, missing):
                    assert response.status_code == 200 and response.json() == {"receipt": None}
                assert stopped.json() == {"receipt": {"id": "stopped", "kind": "image", "status": "canceled",
                                                       "cost_usd": 0.1022, "finished_at": created + 1}}
                assert known.json()["receipt"]["cost_usd"] == 0
                assert not upload.done() and canceled == []
                assert dict(controller.store._dict.items()) == before
            finally:
                release.set()
                await upload

    asyncio.run(check())


def test_upload_commit_keeps_controller_responsive_and_survives_disconnect(controller, monkeypatch):
    started = threading.Event()
    release = threading.Event()
    commits = []
    canceled = []
    controller.cancel = canceled.append
    controller.store.put({
        "id": "stop-pending", "status": "running", "created_at": time.time(), "cancel_requested": True,
        "modal_function_call_id": "fc-stop-pending", "cost_limit_usd": 0.05,
    })

    def commit():
        commits.append(len(commits) + 1)
        started.set()
        assert release.wait(5)

    controller.commit = commit
    monkeypatch.setattr(api, "asset_descriptor", lambda rel, _path: {"rel": rel, "kind": "image", "width": 1, "height": 1})

    async def check():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app(controller, controller_inputs=16)), base_url="http://test") as client:
            upload = asyncio.create_task(client.post("/api/upload", headers=KEY, files={"file": ("clip.png", b"fixture", "image/png")}))
            another = None
            try:
                await wait_until_started(started)
                health, denied, connection, job, listing = await asyncio.wait_for(asyncio.gather(
                    client.get("/api/health"),
                    client.get("/api/jobs/stop-pending"),
                    client.get("/api/connection", headers=KEY),
                    client.get("/api/jobs/stop-pending", headers=KEY),
                    client.get("/api/jobs", headers=KEY),
                ), 1)
                assert health.json()["ok"] is True
                assert denied.status_code == 401
                assert connection.json()["ok"] is True
                assert job.json()["status"] == "running"
                assert listing.json()["jobs"][0]["status"] == "running"
                assert canceled == []
                assert not upload.done()

                upload.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await upload
                another = asyncio.create_task(client.post("/api/upload", headers=KEY, files={"file": ("other.png", b"fixture", "image/png")}))
                await asyncio.sleep(0.03)
                assert commits == [1]
                assert not another.done()
            finally:
                release.set()
                await asyncio.gather(upload, return_exceptions=True)
            assert another is not None and (await asyncio.wait_for(another, 1)).status_code == 200
            assert commits == [1, 2]
            assert (await client.get("/api/jobs/stop-pending", headers=KEY)).json()["status"] == "canceled"
            assert canceled == ["fc-stop-pending"]

    asyncio.run(check())


@pytest.mark.parametrize("disconnect", [False, True])
def test_slow_download_keeps_volume_operations_serialized_and_control_available(controller, disconnect):
    rel = "uploads/fixture.wav"
    file = config.DATA_DIR / rel
    file.write_bytes(b"synthetic output")
    reloads = []
    controller.on_file_missing = lambda: reloads.append("reload")

    async def check():
        app = create_app(controller, controller_inputs=16)
        body_started = asyncio.Event()
        release = asyncio.Event()

        async def slow_transfer(scope, receive, send):
            async def send_body(message):
                if scope["path"] == f"/api/download/{rel}" and message["type"] == "http.response.body":
                    body_started.set()
                    await release.wait()
                await send(message)

            await app(scope, receive, send_body)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=slow_transfer), base_url="http://test") as client:
            download = asyncio.create_task(client.get(f"/api/download/{rel}", headers=KEY))
            missing = None
            try:
                await asyncio.wait_for(body_started.wait(), 1)
                missing = asyncio.create_task(client.get("/api/download/uploads/missing.wav", headers=KEY))
                assert (await asyncio.wait_for(client.get("/api/connection", headers=KEY), 1)).status_code == 200
                assert reloads == []
                assert not missing.done()
                assert not download.done()
                if disconnect:
                    download.cancel()
                    with pytest.raises(asyncio.CancelledError):
                        await download
                    assert not release.is_set()
                    assert (await asyncio.wait_for(missing, 1)).status_code == 404
            finally:
                release.set()
                await asyncio.gather(download, return_exceptions=True)
            if not disconnect:
                assert download.result().content == b"synthetic output"
            assert missing is not None and (await asyncio.wait_for(missing, 1)).status_code == 404
            assert reloads == ["reload"]

    asyncio.run(check())


def test_concurrent_job_requests_keep_one_dispatch_and_reservation_during_cleanup(controller, monkeypatch):
    started = threading.Event()
    release = threading.Event()
    spawned = []

    def spawn(job_id):
        spawned.append(job_id)
        return "fc-test"

    def sweep(_retention):
        started.set()
        assert release.wait(5)

    controller.spawn = spawn
    monkeypatch.setattr(api.ResultRetention, "sweep", sweep)

    async def check():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app(controller, controller_inputs=16)), base_url="http://test") as client:
            quoted = await client.post("/api/quote", headers=KEY, json=job_request("same"))
            reserve = quoted.json()["cost_limit_usd"]
            monkeypatch.setattr(config, "DAILY_CAP_USD", reserve)
            first = asyncio.create_task(client.post("/api/jobs", headers=KEY, json=job_request("same")))
            queued = []
            try:
                await wait_until_started(started)
                queued = [asyncio.create_task(client.post("/api/jobs", headers=KEY, json=job_request(key))) for key in ("same", "other")]
                jobs = await asyncio.wait_for(client.get("/api/jobs", headers=KEY), 1)
                assert len(jobs.json()["jobs"]) == 1
                assert all(not task.done() for task in queued)
                assert controller.store.committed_today() == pytest.approx(reserve)
            finally:
                release.set()
                await asyncio.gather(first, *queued, return_exceptions=True)
            original = first.result().json()
            repeated, over_budget = [task.result() for task in queued]
            assert repeated.status_code == 200
            assert repeated.json()["deduplicated"] is True
            assert repeated.json()["id"] == original["id"]
            assert over_budget.status_code == 429
            assert spawned == [original["id"]]
            assert controller.store.committed_today() == pytest.approx(reserve)

    asyncio.run(check())


def test_rejects_only_overflow_before_starting_another_durable_request(controller, monkeypatch):
    started = threading.Event()
    release = threading.Event()
    commits = []

    def commit():
        commits.append("upload")
        started.set()
        assert release.wait(5)

    controller.commit = commit
    monkeypatch.setattr(api, "asset_descriptor", lambda rel, _path: {"rel": rel, "kind": "image", "width": 1, "height": 1})

    async def check():
        # One active request, one queued, and two slots reserved for controller traffic.
        app = create_app(controller, controller_inputs=4)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            def upload(name):
                return client.post("/api/upload", headers=KEY, files={"file": (name, b"fixture", "image/png")})

            first = asyncio.create_task(upload("first.png"))
            waiting = None
            try:
                await wait_until_started(started)
                waiting = asyncio.create_task(upload("waiting.png"))
                await asyncio.sleep(0)
                response, connection = await asyncio.wait_for(asyncio.gather(
                    upload("overflow.png"), client.get("/api/connection", headers=KEY),
                ), 1)
                assert response.status_code == 429
                assert response.headers["retry-after"] == "1"
                assert connection.status_code == 200
                assert commits == ["upload"]
            finally:
                release.set()
                await asyncio.gather(first, *([waiting] if waiting else []), return_exceptions=True)
            assert first.result().status_code == 200
            assert waiting is not None and waiting.result().status_code == 200
            assert len(list(config.UPLOAD_DIR.iterdir())) == 2

    asyncio.run(check())
