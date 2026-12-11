"""Build the read-only dashboard for GitHub Pages.

The repository and the Pages site are public, so the job data (with the model's notes
about the candidate's fit) is never published in plain text: feed/active.enc.json is
encrypted with AES-256-GCM under a key derived from DASHBOARD_PASSWORD (PBKDF2-SHA256,
600k rounds; jobfeed/vault.py),
and the page decrypts it in the browser. Search engines are told to stay out
(robots.txt + noindex meta), which keeps the site out of search results; the password
is what keeps it private.

    DASHBOARD_PASSWORD=... python scripts/build_site.py   # writes _site/
"""
from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from jobfeed import vault  # noqa: E402

OUT = ROOT / "_site"
NOINDEX = '<meta name="robots" content="noindex, nofollow, noarchive">'


def career_for_site(store) -> list[dict]:
    """공통 + role notes from the FEED_CAREER secret (set by the PC dashboard), shown read/write
    in the 이력 tab. Edits made on Pages stay in that browser; the PC files are the source."""
    try:
        bundle = json.loads(os.environ.get("FEED_CAREER") or "{}")
    except ValueError:
        return []
    return [{"role": r, "file": f, "text": bundle[r], "updated": ""}
            for r, f in store.CAREER_FILES if isinstance(bundle.get(r), str) and bundle[r].strip()]


def main() -> None:
    password = vault.password()
    if not password:
        sys.exit(f"DASHBOARD_PASSWORD secret is missing or shorter than {vault.MIN_LEN} characters; "
                 "not publishing job data.")
    from dashboard import store  # noqa: E402  (no private/ in CI, so statuses are empty)

    data = vault.read(ROOT / "feed" / "active.enc.json", {"date": "", "jobs": []})
    for j in data["jobs"]:
        j["status"] = {}
        j["track"] = store.track_of((j.get("llm") or {}).get("classify"))
    data["roles"] = store.ROLES
    data["llm_ready"] = any((j.get("llm") or {}).get("judge") for j in data["jobs"])
    data["mail_ready"] = False
    data["career"] = career_for_site(store)

    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "dashboard" / "static", OUT)
    (OUT / "data.enc.json").write_text(json.dumps(vault.encrypt(data, password)))
    (OUT / "site.json").write_text(json.dumps({"static": True}))
    (OUT / "robots.txt").write_text("User-agent: *\nDisallow: /\n")
    (OUT / ".nojekyll").write_text("")
    for page in OUT.glob("*.html"):
        html = page.read_text(encoding="utf-8")
        if 'name="robots"' not in html:
            page.write_text(html.replace("<head>", "<head>\n" + NOINDEX, 1), encoding="utf-8")
    print(f"built {OUT} with {len(data['jobs'])} jobs and {len(data['career'])} career notes (encrypted)")


if __name__ == "__main__":
    main()
