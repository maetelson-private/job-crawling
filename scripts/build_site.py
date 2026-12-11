"""Build the read-only dashboard for GitHub Pages.

The repository and the Pages site are public, so the job data (with the model's notes
about the candidate's fit) is never published in plain text: feed/active.json is
encrypted with AES-256-GCM under a key derived from DASHBOARD_PASSWORD (PBKDF2-SHA256),
and the page decrypts it in the browser. Search engines are told to stay out
(robots.txt + noindex meta), which keeps the site out of search results; the password
is what keeps it private.

    DASHBOARD_PASSWORD=... python scripts/build_site.py   # writes _site/
"""
from __future__ import annotations

import base64
import json
import os
import shutil
import sys
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
OUT = ROOT / "_site"
ITER = 310_000
NOINDEX = '<meta name="robots" content="noindex, nofollow, noarchive">'


def encrypt(data: bytes, password: str) -> dict:
    salt, iv = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITER).derive(password.encode())
    ct = AESGCM(key).encrypt(iv, data, None)
    b64 = lambda b: base64.b64encode(b).decode()
    return {"v": 1, "kdf": "PBKDF2-SHA256", "iter": ITER, "salt": b64(salt), "iv": b64(iv), "ct": b64(ct)}


def main() -> None:
    password = os.environ.get("DASHBOARD_PASSWORD", "")
    if len(password) < 8:
        sys.exit("DASHBOARD_PASSWORD secret is missing or shorter than 8 characters; not publishing job data unencrypted.")
    from dashboard import store  # noqa: E402  (no private/ in CI, so statuses are empty)

    feed = ROOT / "feed" / "active.json"
    data = json.loads(feed.read_text(encoding="utf-8")) if feed.exists() else {"date": "", "jobs": []}
    for j in data["jobs"]:
        fam = ((j.get("llm") or {}).get("classify") or {}).get("role_family", "")
        j["status"] = {}
        j["track"] = store.ROLE_OF_FAMILY.get(fam, "전략기획")
    data["roles"] = store.ROLES
    data["llm_ready"] = any((j.get("llm") or {}).get("judge") for j in data["jobs"])
    data["mail_ready"] = False

    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "dashboard" / "static", OUT)
    (OUT / "data.enc.json").write_text(json.dumps(encrypt(json.dumps(data, ensure_ascii=False).encode(), password)))
    (OUT / "site.json").write_text(json.dumps({"static": True}))
    (OUT / "robots.txt").write_text("User-agent: *\nDisallow: /\n")
    (OUT / ".nojekyll").write_text("")
    for page in OUT.glob("*.html"):
        html = page.read_text(encoding="utf-8")
        if 'name="robots"' not in html:
            page.write_text(html.replace("<head>", "<head>\n" + NOINDEX, 1), encoding="utf-8")
    print(f"built {OUT} with {len(data['jobs'])} jobs (encrypted)")


if __name__ == "__main__":
    main()
