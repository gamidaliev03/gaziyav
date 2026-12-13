"""Gaziyav application credentials and scoped media access grants."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
from typing import Any, Optional


def _signature(master: str, nonce: str) -> str:
    return hmac.new(master.encode(), b"gaziyav-editor-v1\x00" + nonce.encode("ascii"), hashlib.sha256).hexdigest()


def issue_editor_key(master: str) -> str:
    if not master:
        raise RuntimeError("The Gaziyav workspace has no application key.")
    nonce = secrets.token_hex(16)
    return f"gz1.{nonce}.{_signature(master, nonce)}"


def accepts_editor_key(master: str, supplied: str) -> bool:
    if not master or not supplied:
        return False
    if hmac.compare_digest(master.encode(), supplied.encode()):
        return True
    if len(supplied) != 101:
        return False
    version, separator, rest = supplied.partition(".")
    nonce, dot, signature = rest.partition(".")
    if version != "gz1" or not separator or not dot or len(nonce) != 32 or len(signature) != 64:
        return False
    if any(char not in "0123456789abcdef" for char in nonce + signature):
        return False
    return hmac.compare_digest(signature, _signature(master, nonce))


MEDIA_GRANT_ACTIONS = ("view", "download")
DEFAULT_MEDIA_GRANT_TTL_SECONDS = 120
MAX_MEDIA_GRANT_TTL_SECONDS = 300


class MediaGrantManager:
    """Issues and validates short-lived, single-asset, action-scoped media access grants."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._epoch = 1
        self._revoked: dict[str, float] = {}

    @staticmethod
    def _signing_key(master: str) -> bytes:
        return hmac.new(master.encode("utf-8"), b"gaziyav-media-grant-v1", hashlib.sha256).digest()

    def _prune_locked(self, now_ts: float) -> None:
        expired = [gid for gid, exp in self._revoked.items() if exp < now_ts]
        for gid in expired:
            self._revoked.pop(gid, None)

    def issue(
        self,
        master: str,
        *,
        rel: str,
        action: str,
        ttl_seconds: int = DEFAULT_MEDIA_GRANT_TTL_SECONDS,
        now_ts: Optional[float] = None,
    ) -> dict[str, Any]:
        if not master:
            raise ValueError("Cannot issue a media grant without a configured workspace key.")
        if action not in MEDIA_GRANT_ACTIONS:
            raise ValueError("Unsupported media grant action.")
        ttl = max(1, min(MAX_MEDIA_GRANT_TTL_SECONDS, int(ttl_seconds)))
        current_time = time.time() if now_ts is None else float(now_ts)
        expires_at = int(current_time) + ttl
        grant_id = secrets.token_hex(12)
        with self._lock:
            epoch = self._epoch
        payload = {
            "v": 1,
            "jti": grant_id,
            "rel": rel,
            "act": action,
            "exp": expires_at,
            "ep": epoch,
        }
        encoded = base64.urlsafe_b64encode(
            json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        ).decode("ascii").rstrip("=")
        sig = hmac.new(self._signing_key(master), encoded.encode("ascii"), hashlib.sha256).hexdigest()
        return {
            "grant": f"mg1.{encoded}.{sig}",
            "grant_id": grant_id,
            "rel": rel,
            "action": action,
            "expires_at": expires_at,
        }

    def verify(
        self,
        master: str,
        token: str,
        *,
        rel: str,
        action: str,
        now_ts: Optional[float] = None,
    ) -> bool:
        if not master or not token or action not in MEDIA_GRANT_ACTIONS:
            return False
        parts = token.split(".")
        if len(parts) != 3 or parts[0] != "mg1":
            return False
        _, encoded, supplied_sig = parts
        if len(supplied_sig) != 64 or any(c not in "0123456789abcdef" for c in supplied_sig):
            return False
        expected_sig = hmac.new(self._signing_key(master), encoded.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(supplied_sig, expected_sig):
            return False
        try:
            padded = encoded + "=" * ((4 - len(encoded) % 4) % 4)
            payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        except Exception:
            return False
        if not isinstance(payload, dict):
            return False
        if payload.get("v") != 1 or payload.get("act") != action or payload.get("rel") != rel:
            return False
        grant_id = payload.get("jti")
        exp = payload.get("exp")
        epoch = payload.get("ep")
        if not isinstance(grant_id, str) or not isinstance(exp, (int, float)) or not isinstance(epoch, int):
            return False
        current_time = time.time() if now_ts is None else float(now_ts)
        if current_time > float(exp):
            return False
        with self._lock:
            self._prune_locked(current_time)
            if epoch != self._epoch:
                return False
            if grant_id in self._revoked:
                return False
        return True

    def revoke(self, *, grant_id: Optional[str] = None, revoke_all: bool = False) -> None:
        current_time = time.time()
        with self._lock:
            self._prune_locked(current_time)
            if revoke_all:
                self._epoch += 1
                self._revoked.clear()
            elif grant_id:
                self._revoked[grant_id] = current_time + MAX_MEDIA_GRANT_TTL_SECONDS + 60
