"""Keeps the PC's postings current: pull the daily feed commit from GitHub, then ingest it.
Runs once when the server starts and then every hour; 설정 › 피드 다시 가져오기 runs it on demand."""
from __future__ import annotations

import os
import subprocess
import threading

from dashboard import store

from . import db

EVERY = 60 * 60   # seconds between automatic syncs
_lock = threading.Lock()


def pull() -> str:
    """git pull --ff-only in the repo. Never fails the sync: a PC without git or with local edits keeps
    using the feed it already has."""
    if os.environ.get("APP_NO_PULL"):   # tests: use the feed on disk as it is
        return ""
    if not (store.ROOT / ".git").exists():
        return "git 저장소가 아니라 받기는 건너뛰었어요"
    try:
        r = subprocess.run(["git", "-C", str(store.ROOT), "pull", "--ff-only", "--quiet"],
                           capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as e:
        return f"받기 실패: {e}"
    if r.returncode == 0:
        return ""
    lines = (r.stderr or r.stdout).strip().splitlines()
    return "받기 실패: " + (lines[-1] if lines else f"git 종료 코드 {r.returncode}")


def sync() -> dict:
    with _lock:
        note = pull()
        out = db.ingest()
        out["pull"] = note
        c = db.connect()
        with c:
            c.execute("INSERT OR REPLACE INTO meta VALUES ('synced', ?)", (db.now(),))
            c.execute("INSERT OR REPLACE INTO meta VALUES ('sync_note', ?)", (note,))
        c.close()
        return out


def _loop(stop: threading.Event) -> None:
    while True:
        try:
            sync()
        except Exception as e:   # keep the server up; the note shows in 설정
            print("feed sync failed:", e)
        if stop.wait(EVERY):
            return


def start() -> threading.Event:
    stop = threading.Event()
    threading.Thread(target=_loop, args=(stop,), daemon=True, name="feed-sync").start()
    return stop
