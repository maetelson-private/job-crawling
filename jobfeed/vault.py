"""Encrypt what the public repo and the public Pages site hold.

The repository is public, so anything committed is readable by anyone. The feed carries the
model's notes about the candidate's fit, so it is only committed encrypted: AES-256-GCM under a
key derived from DASHBOARD_PASSWORD with PBKDF2-SHA256. The browser (dashboard/static/app.js)
reads the same format with WebCrypto.

Fail closed: without a strong password nothing is encrypted, and callers write nothing that
would be committed.
"""
from __future__ import annotations

import base64
import json
import os

ITER = 600_000          # OWASP 2023 guidance for PBKDF2-HMAC-SHA256
MIN_LEN = 16


def password() -> str | None:
    """DASHBOARD_PASSWORD if it is long enough to protect public data, else None."""
    p = os.environ.get("DASHBOARD_PASSWORD", "")
    return p if len(p) >= MIN_LEN else None


def _key(pw: str, salt: bytes, iters: int) -> bytes:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=iters).derive(pw.encode())


def encrypt(obj, pw: str) -> dict:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    salt, iv = os.urandom(16), os.urandom(12)
    ct = AESGCM(_key(pw, salt, ITER)).encrypt(iv, json.dumps(obj, ensure_ascii=False).encode(), None)
    b64 = lambda b: base64.b64encode(b).decode()
    return {"v": 1, "kdf": "PBKDF2-SHA256", "iter": ITER, "salt": b64(salt), "iv": b64(iv), "ct": b64(ct)}


def decrypt(box: dict, pw: str):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    d = lambda k: base64.b64decode(box[k])
    return json.loads(AESGCM(_key(pw, d("salt"), int(box["iter"]))).decrypt(d("iv"), d("ct"), None))


def read(path, default=None):
    """Decrypt a committed .enc.json. Tries DASHBOARD_PASSWORD, then DASHBOARD_PASSWORD_OLD
    (set it for one run after rotating the password, so old data can be re-encrypted)."""
    if not path.exists():
        return default
    box = json.loads(path.read_text(encoding="utf-8"))
    for name in ("DASHBOARD_PASSWORD", "DASHBOARD_PASSWORD_OLD"):
        pw = os.environ.get(name)
        if pw:
            try:
                return decrypt(box, pw)
            except Exception:
                continue
    raise ValueError(f"{path.name}: DASHBOARD_PASSWORD가 없거나 맞지 않아 열 수 없어요")


def write(path, obj, pw: str) -> None:
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(encrypt(obj, pw)), encoding="utf-8")
