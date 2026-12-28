"""Today's collection, started from this PC when GitHub's schedule is late.

GitHub starts the 06:07 KST schedule many hours late (12-18h on 2026-12-14 and 12-15), so a morning
open often found yesterday's feed. Whenever the app opens (and on each hourly sync) this checks when
the feed was last collected:
- collected since 06:00 KST today, or a run is already queued/running: leave it alone.
- otherwise: start the daily-job-feed workflow (workflow_dispatch, not a dry run). The sync then
  checks every few minutes until the new feed lands.

GitHub access: GITHUB_TOKEN (or GH_TOKEN) in .env, else the token git already uses for pull on this PC
(`git credential fill`, never interactive). Without either, 설정 says so and nothing else changes.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import threading
import urllib.error
import urllib.request

from dashboard import store

REPO = os.environ.get("FEED_REPO") or "maetelson-private/job-crawling"
WORKFLOW = "daily-feed.yml"
FEED_FILE = "feed/active.enc.json"
KST = dt.timezone(dt.timedelta(hours=9))
DAY_START = 6   # the daily collection is meant to land at 06:00 KST
_lock = threading.Lock()
_started: dt.datetime | None = None   # when this server last started a run (GitHub lists it a little later)
_NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def boundary(now: dt.datetime | None = None) -> dt.datetime:
    """The latest 06:00 KST at or before now: a feed collected after this counts as today's."""
    now = (now or dt.datetime.now(KST)).astimezone(KST)
    b = now.replace(hour=DAY_START, minute=0, second=0, microsecond=0)
    return b if now >= b else b - dt.timedelta(days=1)


def last_collected() -> dt.datetime | None:
    """Commit time of the newest feed on this checkout (after the pull)."""
    try:
        r = subprocess.run(["git", "-C", str(store.ROOT), "log", "-1", "--format=%cI", "--", FEED_FILE],
                           capture_output=True, text=True, timeout=20, creationflags=_NOWIN)
        return dt.datetime.fromisoformat(r.stdout.strip()) if r.returncode == 0 and r.stdout.strip() else None
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None


def token() -> str:
    t = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or ""
    if t:
        return t.strip()
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never", "GIT_ASKPASS": "", "SSH_ASKPASS": ""}
    try:
        r = subprocess.run(["git", "-C", str(store.ROOT), "credential", "fill"], input="protocol=https\nhost=github.com\n\n",
                           capture_output=True, text=True, timeout=20, env=env, creationflags=_NOWIN)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    for line in r.stdout.splitlines():
        if line.startswith("password="):
            return line.split("=", 1)[1].strip()
    return ""


def _gh(method: str, path: str, tok: str, body: dict | None = None):
    req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/{path}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": f"Bearer {tok}", "Accept": "application/vnd.github+json",
                                          "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "gonggoham"})
    with urllib.request.urlopen(req, timeout=20) as r:
        raw = r.read()
    return json.loads(raw) if raw else {}


def check(now: dt.datetime | None = None) -> dict:
    """Start today's collection if it hasn't happened. Returns {state, note}; state is one of
    done (today's feed is here), running (a run is queued or going), started, failed, no_token."""
    global _started
    with _lock:
        now = (now or dt.datetime.now(KST)).astimezone(KST)
        since = boundary(now)
        last = last_collected()
        if last and last >= since:
            return {"state": "done", "note": ""}
        if _started and now - _started < dt.timedelta(minutes=10):
            return {"state": "running", "note": "오늘 수집이 돌고 있어요. 끝나면 바로 받아 와요"}
        tok = token()
        if not tok:
            return {"state": "no_token", "note": "GitHub 토큰이 없어 오늘 수집을 시작하지 못했어요. .env에 GITHUB_TOKEN을 넣어 주세요"}
        try:
            runs = _gh("GET", f"actions/workflows/{WORKFLOW}/runs?per_page=10", tok).get("workflow_runs", [])
            since_utc = since.astimezone(dt.timezone.utc)
            today = [r for r in runs if dt.datetime.fromisoformat(r["created_at"].replace("Z", "+00:00")) >= since_utc]
            if any(r.get("status") != "completed" for r in today):
                return {"state": "running", "note": "오늘 수집이 돌고 있어요. 끝나면 바로 받아 와요"}
            if any(r.get("event") == "workflow_dispatch" and r.get("conclusion") == "failure" for r in today):
                # one try a day from here: a broken run shouldn't be started again every hour
                return {"state": "failed", "note": "오늘 수집이 실패했어요. GitHub Actions 기록을 확인해 주세요"}
            _gh("POST", f"actions/workflows/{WORKFLOW}/dispatches", tok, {"ref": "main", "inputs": {"dry_run": "false"}})
            _started = now
        except urllib.error.HTTPError as e:
            return {"state": "failed", "note": f"오늘 수집을 시작하지 못했어요 (GitHub {e.code})"}
        except (OSError, ValueError, KeyError) as e:
            return {"state": "failed", "note": f"오늘 수집을 시작하지 못했어요 ({e})"}
        return {"state": "started", "note": "오늘 공고를 아직 안 불러와서 수집을 시작했어요. 5분쯤 뒤에 들어와요"}


# --- 캐치 and other local_sources: GitHub's runners are refused (403), so this PC collects them ---
LOCAL_FEED = store.ROOT / "private" / "local_feed.json"
LOCAL_LOG = store.ROOT / "private" / "local_run.log"
_local_proc: subprocess.Popen | None = None
_local_tried: dt.datetime | None = None
RETRY = dt.timedelta(hours=2)   # after a failed local run, wait this long before trying again


def local_collected() -> dt.datetime | None:
    try:
        from jobfeed.main import LOCAL_VER
        feed = json.loads(LOCAL_FEED.read_text(encoding="utf-8"))
        at = feed.get("at", "") if feed.get("ver") == LOCAL_VER else ""   # collected by an older version: collect again
        return dt.datetime.strptime(at, "%Y-%m-%d %H:%M").replace(tzinfo=KST) if at else None
    except (OSError, ValueError):
        return None


def check_local(done=None, now: dt.datetime | None = None) -> dict:
    """Run `python -m jobfeed.main --local` in the background once a day (after 06:00 KST).
    done() is called when it finishes, so the sync can take the new postings in right away."""
    global _local_proc, _local_tried
    import sys
    with _lock:
        now = (now or dt.datetime.now(KST)).astimezone(KST)
        last = local_collected()
        if last and last >= boundary(now):
            return {"state": "done", "note": ""}
        if _local_proc and _local_proc.poll() is None:
            return {"state": "running", "note": "캐치 공고를 이 PC에서 불러오는 중이에요"}
        if _local_tried and now - _local_tried < RETRY:
            return {"state": "failed", "note": "캐치 공고를 불러오지 못했어요. private/local_run.log를 확인해 주세요"}
        _local_tried = now
        try:
            log = open(LOCAL_LOG, "w", encoding="utf-8")
            _local_proc = subprocess.Popen([sys.executable, "-m", "jobfeed.main", "--local"], cwd=str(store.ROOT),
                                           stdout=log, stderr=subprocess.STDOUT, creationflags=_NOWIN,
                                           env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        except OSError as e:
            return {"state": "failed", "note": f"캐치 수집을 시작하지 못했어요 ({e})"}
        proc = _local_proc

    def wait():
        proc.wait()
        log.close()
        if done:
            done()
    threading.Thread(target=wait, daemon=True, name="local-collect").start()
    return {"state": "started", "note": "캐치 공고를 이 PC에서 불러오기 시작했어요"}
