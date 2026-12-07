"""Small helpers for talking to a local ComfyUI server."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import requests

from . import config


class ComfyError(RuntimeError):
    pass


def _history_items(history: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Flatten a /history entry into output file descriptors."""
    entry = next(iter(history.values())) if history else {}
    outputs = entry.get("outputs") or {}
    files: List[Dict[str, Any]] = []
    for node_id, node_out in outputs.items():
        for key in ("images", "videos", "gifs", "audio", "files"):
            for item in node_out.get(key, []) or []:
                if not isinstance(item, dict) or "filename" not in item:
                    continue
                files.append(
                    {
                        "filename": item["filename"],
                        "subfolder": item.get("subfolder", ""),
                        "type": item.get("type", "output"),
                        "node": node_id,
                    }
                )
    return files


class ComfyServer:
    """Starts ComfyUI as a subprocess and queues API-format prompts."""

    def __init__(self, src: Path = config.COMFY_SRC, base: Path = config.COMFY_HOME) -> None:
        self.src = Path(src)
        self.base = Path(base)
        self.proc: Optional[Any] = None
        self.client_id = uuid.uuid4().hex
        self._lock = threading.Lock()
        self._runtime = tempfile.TemporaryDirectory(prefix="gaziyav-comfy-")

    # ------------------------------------------------------------- lifecycle
    def start(
        self,
        extra_env: Optional[Dict[str, str]] = None,
        *,
        should_stop: Optional[Callable[[], bool]] = None,
    ) -> None:
        if self.proc is not None and self.proc.poll() is None:
            return
        if not (self.src / "main.py").exists():
            raise ComfyError(f"ComfyUI not found at {self.src}")
        config.ensure_dirs()
        env = {
            "HF_HOME": str(config.HF_HOME),
            "HF_HUB_ENABLE_HF_TRANSFER": "1",
            "PYTHONUNBUFFERED": "1",
            "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True",
        }
        import os

        env.update({k: v for k, v in os.environ.items() if k not in env})
        if extra_env:
            env.update(extra_env)
        # An open logfile or SQLite database on the model Volume blocks reloads.
        # Logs go to the worker console. Per-process files belong on local disk.
        runtime = Path(self._runtime.name)
        user_dir = runtime / "user"
        user_dir.mkdir(exist_ok=True)
        self.proc = subprocess.Popen(
            [
                sys.executable,
                "main.py",
                "--listen",
                "127.0.0.1",
                "--port",
                str(config.COMFY_PORT),
                "--base-directory",
                str(self.base),
                "--user-directory",
                str(user_dir),
                "--temp-directory",
                str(runtime / "temp"),
                "--disable-auto-launch",
                "--preview-method",
                "none",
            ],
            cwd=str(self.src),
            env=env,
        )
        try:
            self.wait_ready(timeout=300, should_stop=should_stop)
        except Exception:
            self.stop()
            raise

    def wait_ready(self, timeout: float = 300, should_stop: Optional[Callable[[], bool]] = None) -> None:
        deadline = time.time() + timeout
        last_error = None
        while time.time() < deadline:
            if should_stop and should_stop():
                raise ComfyError("ComfyUI startup stopped")
            if self.proc is not None and self.proc.poll() is not None:
                raise ComfyError(f"ComfyUI exited with code {self.proc.returncode}; see the worker log")
            try:
                response = requests.get(f"{config.COMFY_URL}/system_stats", timeout=2)
                if response.ok:
                    return
            except Exception as exc:  # noqa: BLE001
                last_error = exc
            time.sleep(1.0)
        raise ComfyError(f"ComfyUI did not start in {timeout:.0f}s ({last_error})")

    def stop(self) -> None:
        if self.proc is not None and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except Exception:  # noqa: BLE001
                self.proc.kill()
        self.proc = None

    # ------------------------------------------------------------------ api
    def upload_input(self, path: Path, name: Optional[str] = None) -> str:
        """Copy a file into ComfyUI's input dir and return its filename."""
        name = name or path.name
        target = config.COMFY_INPUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if path.resolve() != target.resolve():
            shutil.copyfile(path, target)
        return name

    def queue(self, prompt: Dict[str, Any]) -> str:
        payload = {"prompt": prompt, "client_id": self.client_id}
        response = requests.post(f"{config.COMFY_URL}/prompt", json=payload, timeout=30)
        if not response.ok:
            raise ComfyError(f"ComfyUI rejected the workflow: {response.status_code} {response.text[:500]}")
        data = response.json()
        if "prompt_id" not in data:
            raise ComfyError(f"Unexpected /prompt response: {data}")
        return data["prompt_id"]

    def interrupt(self) -> None:
        try:
            requests.post(f"{config.COMFY_URL}/interrupt", timeout=5)
        except Exception:  # noqa: BLE001
            pass
        try:
            requests.post(f"{config.COMFY_URL}/queue", json={"clear": True}, timeout=5)
        except Exception:  # noqa: BLE001
            pass

    def wait(
        self,
        prompt_id: str,
        *,
        timeout: float = 3600,
        on_progress: Optional[Callable[[float, str], None]] = None,
        should_stop: Optional[Callable[[], bool]] = None,
    ) -> List[Dict[str, Any]]:
        """Wait for a prompt, streaming coarse progress from the websocket."""
        stop_flag = threading.Event()
        watcher = _ProgressWatcher(self.client_id, prompt_id, on_progress, stop_flag)
        watcher.start()
        deadline = time.time() + timeout
        try:
            while time.time() < deadline:
                if should_stop:
                    try:
                        stopped = should_stop()
                    except Exception:
                        self.interrupt()
                        raise
                    if stopped:
                        self.interrupt()
                        raise ComfyError("Отменено пользователем")
                try:
                    response = requests.get(f"{config.COMFY_URL}/history/{prompt_id}", timeout=5)
                    if response.ok:
                        history = response.json()
                        if prompt_id in history:
                            entry = history[prompt_id]
                            status = (entry.get("status") or {}).get("status_str")
                            if status == "error":
                                messages = (entry.get("status") or {}).get("messages") or []
                                raise ComfyError(f"ComfyUI error: {json.dumps(messages)[-900:]}")
                            return _history_items({prompt_id: entry})
                except requests.RequestException:
                    pass
                time.sleep(1.5)
            raise ComfyError("Таймаут генерации")
        finally:
            stop_flag.set()
            watcher.join(timeout=2)


class _ProgressWatcher(threading.Thread):
    def __init__(
        self,
        client_id: str,
        prompt_id: str,
        on_progress: Optional[Callable[[float, str], None]],
        stop_flag: threading.Event,
    ) -> None:
        super().__init__(daemon=True)
        self.client_id = client_id
        self.prompt_id = prompt_id
        self.on_progress = on_progress
        self.stop_flag = stop_flag

    def run(self) -> None:
        if not self.on_progress:
            return
        try:
            import websocket  # type: ignore
        except Exception:  # noqa: BLE001
            return
        try:
            ws = websocket.WebSocket()
            ws.connect(f"ws://127.0.0.1:{config.COMFY_PORT}/ws?clientId={self.client_id}", timeout=3)
            ws.settimeout(1.0)
        except Exception:  # noqa: BLE001
            return
        try:
            while not self.stop_flag.is_set():
                try:
                    raw = ws.recv()
                except Exception:  # noqa: BLE001
                    continue
                if not raw:
                    continue
                try:
                    message = json.loads(raw)
                except Exception:  # noqa: BLE001
                    continue
                if message.get("type") == "progress":
                    data = message.get("data") or {}
                    if data.get("prompt_id") not in (None, self.prompt_id):
                        continue
                    maximum = max(1, int(data.get("max", 1)))
                    value = min(maximum, int(data.get("value", 0)))
                    try:
                        self.on_progress(value / maximum, str(data.get("node") or ""))
                    except Exception:  # noqa: BLE001
                        pass
        finally:
            try:
                ws.close()
            except Exception:  # noqa: BLE001
                pass
