import subprocess

import pytest

from studio import lipsync_engine
from studio.job_limits import JobCanceled


class HangingProcess:
    def __init__(self):
        self.returncode = None
        self.terminated = False
        self.killed = False

    def communicate(self, timeout=None):
        if self.returncode is None:
            raise subprocess.TimeoutExpired("latentsync", timeout)
        return "stopped", None

    def poll(self):
        return self.returncode

    def terminate(self):
        self.terminated = True
        self.returncode = -15

    def kill(self):
        self.killed = True
        self.returncode = -9


def test_lipsync_cooperative_cancel_terminates_subprocess(tmp_path, monkeypatch):
    process = HangingProcess()
    monkeypatch.setattr(lipsync_engine, "ready", lambda: True)
    monkeypatch.setattr(lipsync_engine, "_link_checkpoints", lambda: None)
    monkeypatch.setattr(lipsync_engine.subprocess, "Popen", lambda *args, **kwargs: process)

    def stop():
        raise JobCanceled("stop")

    with pytest.raises(JobCanceled):
        lipsync_engine.run(
            video_path="input.mp4",
            audio_path="input.wav",
            out_path=tmp_path / "out.mp4",
            should_stop=stop,
        )
    assert process.terminated is True
    assert process.killed is False
