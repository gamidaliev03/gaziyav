"""Gaziyav application credentials issued through the authenticated Modal SDK."""
import hashlib
import hmac
import secrets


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
