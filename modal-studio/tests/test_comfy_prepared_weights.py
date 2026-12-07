from collections import Counter
from types import SimpleNamespace

import pytest

from studio import config, downloads, modal_app, registry, workflows
from studio.store import DictStore


class CountingDict(dict):
    def __init__(self, job):
        super().__init__({job["id"]: job})
        self.calls = Counter()

    def get(self, *args):
        self.calls["read"] += 1
        return super().get(*args)

    def __setitem__(self, key, value):
        self.calls["write"] += 1
        return super().__setitem__(key, value)


def test_h3_prepared_weights_produce_identical_graph_without_remote_progress(tmp_path, monkeypatch):
    model = registry.get_model("h3-video-quick")
    params = {**registry.default_params(model), "seed": 87, "prompt": "test film"}
    monkeypatch.setattr(config, "COMFY_MODELS", tmp_path)
    monkeypatch.setattr(config, "ensure_dirs", lambda: None)
    for weight in registry.required_weights(model, params):
        entry = registry.weights_registry()[weight]
        sizes = downloads.FILE_BYTES[entry["repo"]]
        for name in entry["files"]:
            monkeypatch.setitem(sizes, name, len(b"fixture"))
        for path in downloads.weight_paths(weight):
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(b"fixture")
    def no_network(*args, **kwargs):
        pytest.fail("H3 tried to download weights")
    monkeypatch.setattr(downloads, "_ensure_hf", lambda: (no_network, no_network))
    graphs = []
    counts = []
    for local_only in [False, True]:
        backing = CountingDict({"id": "abc", "task": "h3_video", "gpu": "L40S", "status": "running"})
        store = DictStore("test", jobs=backing)
        backing.calls.clear()
        files = downloads.materialize(model, lambda stage, progress: modal_app._stage(store, "abc", 1, "L40S", stage, progress),
                                      params=params, local_only=local_only)
        kwargs = dict(prompt=params["prompt"], seed=params["seed"], width=864, height=480, frames=registry.video_frames(5, registry.video_fps()),
                      fps=registry.video_fps(), steps=params["steps"], prefix="same", audio=True)
        graphs.append(workflows.build_h3_video(files=files, **kwargs))
        counts.append(dict(backing.calls))
    assert graphs[0] == graphs[1]
    assert counts[0]["write"] == len(registry.required_weights(model, params))
    assert counts[1] == {}
    print(f"cached materialization dict calls: {counts} — identical {len(graphs[1])}-node H3 graph")
    paths = downloads.weight_paths("h3-video-int8")
    paths[0].write_bytes(b"cut")
    with pytest.raises(RuntimeError, match="weights are not ready"):
        downloads.materialize(model, params=params, local_only=True)

def test_accepted_comfy_job_never_redownloads_missing_weight_on_gpu(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "COMFY_MODELS", tmp_path)
    row = {"id": "abc", "model_id": "h3-video-quick", "gpu": "L40S", "task": "h3_video",
           "prepare_weights": False, "params": {}, "inputs": {}, "status": "queued"}
    store = DictStore("test", jobs=CountingDict(row))
    monkeypatch.setattr(modal_app, "_store", lambda: store)
    monkeypatch.setattr(modal_app, "_register_current_call", lambda *args, **kwargs: None)
    monkeypatch.setattr(modal_app, "data_vol", SimpleNamespace(reload=lambda: None))
    monkeypatch.setattr(downloads, "_ensure_hf", lambda: pytest.fail("unexpected GPU download"))
    errors = []
    monkeypatch.setattr(modal_app, "_fail", lambda _s, _id, _started, gpu, exc: errors.append((gpu, str(exc))))
    server = SimpleNamespace(start=lambda **kwargs: kwargs["should_stop"](), queue=lambda _: pytest.fail("unexpected inference"))
    modal_app._run_comfy("abc", server)
    assert errors == [("L40S", "Model weights are not ready; retry to prepare them before GPU rental.")]
