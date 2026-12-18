"""Keeps the PC's postings current: pull the daily feed commit from GitHub, then ingest it.
Runs once when the server starts and then every hour; 설정 › 피드 다시 가져오기 runs it on demand.
Each sync also checks that today's collection happened (backend/collect.py) and starts it if not;
while a collection is running the sync repeats every few minutes instead of every hour."""
from __future__ import annotations

import os
import subprocess
import threading

from dashboard import store

from . import collect, db

EVERY = 60 * 60   # seconds between automatic syncs
SOON = 3 * 60     # while today's collection is running
_lock = threading.Lock()
_wake = threading.Event()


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


def sync(check: bool = True) -> dict:
    with _lock:
        note = pull()
        out = db.ingest()
        out["pull"] = note
        c = db.connect()
        with c:
            c.execute("INSERT OR REPLACE INTO meta VALUES ('synced', ?)", (db.now(),))
            c.execute("INSERT OR REPLACE INTO meta VALUES ('sync_note', ?)", (note,))
        c.close()
    if check:
        out["collect"] = check_today()
        try:   # 캐치: collected on this PC; when it finishes, take its postings in at once
            out["local"] = collect.check_local(done=lambda: sync(check=False))
        except Exception as e:   # never break a sync over this
            out["local"] = {"state": "failed", "note": f"캐치 수집 확인 실패: {e}"}
        c = db.connect()
        with c:
            c.execute("INSERT OR REPLACE INTO meta VALUES ('local_note', ?)", (out["local"]["note"],))
        c.close()
    return out


def check_today() -> dict:
    """Start today's collection if it hasn't happened; remember the answer for 설정 and the page."""
    try:
        r = collect.check()
    except Exception as e:   # never break a sync over this
        r = {"state": "failed", "note": f"오늘 수집 확인 실패: {e}"}
    c = db.connect()
    with c:
        c.execute("INSERT OR REPLACE INTO meta VALUES ('collect_state', ?)", (r["state"],))
        c.execute("INSERT OR REPLACE INTO meta VALUES ('collect_note', ?)", (r["note"],))
        c.execute("INSERT OR REPLACE INTO meta VALUES ('collect_checked', ?)", (db.now(),))
    c.close()
    if r["state"] in ("started", "running"):
        _wake.set()   # the loop checks again in a few minutes
    return r


def _loop(stop: threading.Event) -> None:
    fast = 0
    while True:
        out = {}
        try:
            out = sync()
        except Exception as e:   # keep the server up; the note shows in 설정
            print("feed sync failed:", e)
        waiting = (out.get("collect") or {}).get("state") in ("started", "running")
        fast = fast + 1 if waiting else 0
        wait = SOON if waiting and fast <= 15 else EVERY   # stop hurrying after ~45 minutes
        _wake.clear()   # set by this sync's own check: the wait above already covers it
        if _wake.wait(wait):   # the page started a collection: look again in a few minutes
            fast = 1
            if stop.wait(SOON):
                return
        if stop.is_set():
            return


def start() -> threading.Event:
    stop = threading.Event()
    threading.Thread(target=_loop, args=(stop,), daemon=True, name="feed-sync").start()
    return stop
