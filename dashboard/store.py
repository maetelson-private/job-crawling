"""Local data for the dashboard. Everything personal stays under private/dashboard/ (gitignored)."""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "private" / "dashboard"
FILES = DATA / "files"
OUT = DATA / "out"
LIBRARY = DATA / "library.json"
STATUS = DATA / "status.json"
ROLES = ["전략기획", "VC", "PM"]   # 개발·디자인 tracks dropped (사용자 2026-12-19)

def track_of(classify: dict | None) -> str:
    """Portfolio track chosen by the classify model (Haiku); older feeds only have role_family."""
    c = classify or {}
    return c.get("track") if c.get("track") in ROLES else ROLE_OF_FAMILY.get(c.get("role_family", ""), "전략기획")


# classify.role_family -> portfolio track (fallback for postings classified before `track` existed)
ROLE_OF_FAMILY = {
    "전략/기획": "전략기획", "컨설팅": "전략기획", "사업개발": "전략기획", "재무/회계": "전략기획",
    "인사/총무": "전략기획", "영업": "전략기획", "생산/품질": "전략기획", "기타": "전략기획",
    "투자/VC": "VC",
    "PM/서비스기획": "PM", "마케팅": "PM", "데이터/AI": "PM",
    "디자인": "PM",
    "개발": "PM", "연구/기술": "전략기획",
}


def _load(p: Path, default):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def _save(p: Path, data) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(f".{uuid.uuid4().hex[:8]}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, p)


def load_env() -> None:
    """Read KEY=VALUE lines from .env at the repo root into os.environ (no override)."""
    f = ROOT / ".env"
    if not f.exists():
        return
    for line in f.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


# ---------- library: resumes + portfolio pieces ----------

def library() -> dict:
    lib = _load(LIBRARY, {})
    lib.setdefault("resumes", [])
    lib.setdefault("portfolio", [])
    return lib


def save_library(lib: dict) -> None:
    _save(LIBRARY, lib)


def safe_name(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", name).strip() or "file"
    return name if name.lower().endswith(".pdf") else name + ".pdf"


def add_file(data: bytes, original: str) -> str:
    FILES.mkdir(parents=True, exist_ok=True)
    fid = uuid.uuid4().hex[:12]
    (FILES / f"{fid}.pdf").write_bytes(data)
    return fid


def file_path(fid: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{12}", fid):
        raise ValueError("bad file id")
    return FILES / f"{fid}.pdf"


# ---------- per-posting status ----------

def statuses() -> dict:
    return _load(STATUS, {})


def set_status(key: str, **kw) -> dict:
    st = statuses()
    cur = st.get(key, {})
    cur.update({k: v for k, v in kw.items() if v is not None})
    st[key] = cur
    _save(STATUS, st)
    return cur


# ---------- career notes: one markdown file per role, private/career/ (gitignored) ----------

# 공통 = short profile every judgment gets; one file per role on top of it; 전체 자료 = raw source notes.
# The daily judge reads 공통 + the file of the role Haiku put the posting in (jobfeed/main.py).
CAREER_FILES = [("공통", "공통.md")] + [(r, f"{r}.md") for r in ROLES] + [("전체 자료", "_all_projects.md")]
JUDGE_FILES = [r for r, _ in CAREER_FILES if r != "전체 자료"]


def career_dir() -> Path:
    d = ROOT / "private" / "career"
    d.mkdir(parents=True, exist_ok=True)
    return d


def career() -> list[dict]:
    out = []
    for role, name in CAREER_FILES:
        f = career_dir() / name
        out.append({"role": role, "file": name, "text": f.read_text(encoding="utf-8") if f.exists() else "",
                    "updated": dt.datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d %H:%M") if f.exists() else ""})
    return out


def save_career(role: str, text: str) -> dict:
    name = dict(CAREER_FILES).get(role)
    if not name:
        raise ValueError("없는 직무예요")
    f = career_dir() / name
    bak = f.with_suffix(".md.bak")
    # autosave writes often: refresh the backup only when it is over 30 minutes old,
    # so it holds the file as it was before the current editing session
    if f.exists() and (not bak.exists() or dt.datetime.now().timestamp() - bak.stat().st_mtime > 1800):
        bak.write_text(f.read_bytes().decode("utf-8"), encoding="utf-8", newline="")
    tmp = f.with_name(f".{name}.{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8", newline="")
    tmp.replace(f)
    return next(c for c in career() if c["role"] == role)


# ---------- push 공통 + role files to the FEED_CAREER secret so the daily run judges with them ----------
# Uses the gh CLI that is signed in on this PC. Secrets never land in the public repo.
import json as _json
import subprocess
import threading

SYNC = {"state": "idle", "at": "", "error": ""}
_sync_timer: threading.Timer | None = None
_sync_lock = threading.Lock()


def career_bundle() -> dict:
    return {c["role"]: c["text"] for c in career() if c["role"] in JUDGE_FILES and c["text"].strip()}


def _repo() -> str:
    try:
        url = subprocess.run(["git", "-C", str(ROOT), "remote", "get-url", "origin"], capture_output=True, text=True, timeout=10).stdout.strip()
        tail = url.split("github.com")[-1].lstrip(":/").removesuffix(".git")
        if tail.count("/") == 1:
            return tail
    except Exception:
        pass
    return "maetelson-private/job-crawling"


def sync_career() -> dict:
    with _sync_lock:
        body = _json.dumps(career_bundle(), ensure_ascii=False)
        if len(body.encode("utf-8")) > 47_000:
            SYNC.update(state="error", error="공통+직무 파일이 너무 길어요 (48KB 제한)")
            return SYNC
        SYNC.update(state="syncing", error="")
        try:
            r = subprocess.run(["gh", "secret", "set", "FEED_CAREER", "--repo", _repo()],
                               input=body, capture_output=True, text=True, encoding="utf-8", timeout=60)
            if r.returncode:
                raise RuntimeError((r.stderr or r.stdout).strip()[:200] or f"gh exit {r.returncode}")
            SYNC.update(state="ok", at=dt.datetime.now().strftime("%H:%M"), error="")
            # a secret change triggers nothing: rebuild Pages so its 이력 tab shows the new notes
            subprocess.run(["gh", "workflow", "run", "pages.yml", "--repo", _repo(), "--ref", "main"],
                           capture_output=True, text=True, timeout=60)
        except FileNotFoundError:
            SYNC.update(state="error", error="gh CLI가 없어요")
        except Exception as e:
            SYNC.update(state="error", error=str(e)[:200])
        return SYNC


def schedule_sync(delay: float = 20.0) -> None:
    """Autosave fires every second while typing: push once things have been quiet for `delay` seconds."""
    global _sync_timer
    if os.environ.get("CAREER_SYNC") == "0":   # tests and machines that should not touch the secret
        SYNC.update(state="off", error="")
        return
    if _sync_timer:
        _sync_timer.cancel()
    SYNC.update(state="pending")
    _sync_timer = threading.Timer(delay, sync_career)
    _sync_timer.daemon = True
    _sync_timer.start()
