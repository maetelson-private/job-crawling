"""Prototype API. Everything reads and writes private/proto.db; files and career notes are shared
with the current dashboard (private/dashboard/, private/career/)."""
from __future__ import annotations

import json

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from dashboard import store

from . import db

store.load_env()
app = FastAPI(title="공고함 프로토타입")
STATIC = store.ROOT / "proto" / "static"
DS = store.ROOT / "dashboard" / "static"   # the dashboard's design system (tokens, components, fonts)


@app.middleware("http")
async def _no_cache(request, call_next):
    """Local prototype changes often: make the browser revalidate pages and assets every time."""
    resp = await call_next(request)
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.exception_handler(Exception)
async def _err(_, exc: Exception):
    return JSONResponse({"error": f"{exc}"}, status_code=400 if isinstance(exc, ValueError) else 500)


@app.on_event("startup")
def _startup():
    db.migrate()
    c = db.connect()
    empty = c.execute("SELECT COUNT(*) FROM jobs").fetchone()[0] == 0
    # rows from before the 지원서 링크 column: fill it once from the feed (user statuses are kept)
    stale = c.execute("SELECT COUNT(*) FROM jobs WHERE judged=1 AND apply_url IS NULL").fetchone()[0] > 0
    c.close()
    if empty or stale:
        db.ingest()


def _row(r) -> dict:
    d = dict(r)
    for k in ("reasons", "blockers", "apply_to", "need_user"):
        d[k] = json.loads(d.get(k) or "[]")
    d["status_label"] = db.LABEL.get(d["status"], d["status"])
    if d["deadline"]:
        d["days_left"] = (db.dt.date.fromisoformat(d["deadline"]) - db.dt.date.fromisoformat(db.today())).days
    else:
        d["days_left"] = None
    d["is_new"] = d.get("first_seen") == _meta().get("feed_date")
    return d


def _meta() -> dict:
    c = db.connect()
    m = {r["k"]: r["v"] for r in c.execute("SELECT k, v FROM meta")}
    c.close()
    return m


def _get(key: str) -> dict:
    c = db.connect()
    r = c.execute("SELECT * FROM jobs WHERE key=?", (key,)).fetchone()
    c.close()
    if not r:
        raise ValueError("공고를 찾을 수 없어요")
    return _row(r)


@app.get("/api/meta")
def meta():
    c = db.connect()
    counts = {r["s"] or "none": r["n"] for r in c.execute("SELECT status s, COUNT(*) n FROM jobs GROUP BY status")}
    c.close()
    return {**_meta(), "counts": counts, "roles": store.ROLES, "results": db.RESULTS,
            "need_values": db.NEED_VALUES, "labels": {k or "none": v for k, v in db.LABEL.items()}}


@app.get("/api/jobs")
def jobs(view: str = "all"):
    """view: rec (추천) | apply (지원 보드) | all (전체 공고)."""
    c = db.connect()
    if view == "rec":
        q = "SELECT * FROM jobs WHERE status='rec' ORDER BY fit DESC, CASE WHEN deadline='' THEN '9999' ELSE deadline END"
    elif view == "apply":
        q = "SELECT * FROM jobs WHERE status IN ('prep','draft','sent','result') ORDER BY CASE WHEN deadline='' THEN '9999' ELSE deadline END"
    else:
        q = "SELECT * FROM jobs ORDER BY judged DESC, fit DESC, company"
    out = [_row(r) for r in c.execute(q)]
    c.close()
    return out


@app.get("/api/jobs/{key:path}/events")
def events(key: str):
    c = db.connect()
    out = [dict(r) for r in c.execute("SELECT * FROM events WHERE key=? ORDER BY id DESC", (key,))]
    c.close()
    for e in out:
        e["from_label"] = db.LABEL.get(e["from_status"], e["from_status"])
        e["to_label"] = db.LABEL.get(e["to_status"], e["to_status"])
    return out


@app.get("/api/jobs/{key:path}")
def job(key: str):
    return _get(key)


# allowed moves per action (PRD R2 F2-3/4, R4)
MOVES = {
    "apply":   ({"rec", None}, "prep"),      # O in the list / 지원하기 in the sheet → 지원 중
    "unapply": ({"prep"}, "rec"),
    "prepare": ({"rec", None}, "prep"),
    "drafted": ({"prep"}, "draft"),
    "sent":    ({"draft", "prep"}, "sent"),
    "unsent":  ({"sent"}, "draft"),
    "result":  ({"sent", "result"}, "result"),
    # one step back from each column: 지원 중 → 추천, 초안 → 지원 중, 제출 → 초안, 결과 → 제출
    "back":    ({"prep", "draft", "sent", "result"}, None),
    "pass":    (set(db.LABEL) - {"pass", None}, "pass"),
}


class ActIn(BaseModel):
    action: str
    result: str | None = None
    note: str | None = None


@app.post("/api/jobs/{key:path}/act")
def act(key: str, a: ActIn):
    cur = _get(key)
    st = cur["status"]
    c = db.connect()
    with c:
        if a.action == "unpass":
            if st != "pass":
                raise ValueError("패스한 공고가 아니에요")
            to = cur["prev_status"] or "rec"
            c.execute("UPDATE jobs SET status=?, prev_status=NULL WHERE key=?", (to, key))
        else:
            if a.action not in MOVES:
                raise ValueError("모르는 동작이에요")
            allowed, to = MOVES[a.action]
            if st not in allowed:
                raise ValueError(f"'{db.LABEL.get(st, st)}' 상태에서는 할 수 없어요")
            if a.action == "back":
                to = {"prep": "rec", "draft": "prep", "sent": "draft", "result": "sent"}[st]
                c.execute("UPDATE jobs SET prev_status=?, status=?, result=CASE WHEN ?='result' THEN NULL ELSE result END WHERE key=?", (st, to, st, key))
            elif a.action == "result":
                if a.result not in db.RESULTS:
                    raise ValueError("결과를 골라 주세요")
                c.execute("UPDATE jobs SET status='result', result=? WHERE key=?", (a.result, key))
            else:
                c.execute("UPDATE jobs SET prev_status=?, status=? WHERE key=?", (st, to, key))
        c.execute("INSERT INTO events(key, at, from_status, to_status, note) VALUES (?,?,?,?,?)",
                  (key, db.now(), st, to, a.note or a.result or ""))
    c.close()
    return _get(key)


class NeedIn(BaseModel):
    field: str
    value: str


@app.post("/api/jobs/{key:path}/need")
def set_need(key: str, n: NeedIn):
    """User edit of one 제출물 칸: kept over later judgments, 준비 방식 recalculated (F3-4)."""
    if n.field not in db.NEEDS or n.value not in db.NEED_VALUES:
        raise ValueError("잘못된 값이에요")
    cur = _get(key)
    cur[n.field] = n.value
    users = sorted(set(cur["need_user"]) | {n.field})
    mode = db.prep_mode(cur, cur["apply_mode"])
    c = db.connect()
    with c:
        c.execute(f"UPDATE jobs SET {n.field}=?, need_user=?, prep_mode=? WHERE key=?",
                  (n.value, json.dumps(users), mode, key))
    c.close()
    return _get(key)


class UrlIn(BaseModel):
    url: str


@app.post("/api/jobs/{key:path}/apply_url")
def set_apply_url(key: str, u: UrlIn):
    """User-entered 지원서 링크: kept over later judgments like the 제출물 칸."""
    url = u.url.strip()
    if url and not url.startswith(("http://", "https://")):
        url = "https://" + url
    cur = _get(key)
    users = sorted(set(cur["need_user"]) | {"apply_url"})
    c = db.connect()
    with c:
        c.execute("UPDATE jobs SET apply_url=?, need_user=? WHERE key=?", (url, json.dumps(users), key))
    c.close()
    return _get(key)


class TrackIn(BaseModel):
    track: str


@app.post("/api/jobs/{key:path}/track")
def set_track(key: str, t: TrackIn):
    if t.track not in store.ROLES:
        raise ValueError("없는 직무예요")
    c = db.connect()
    with c:
        c.execute("UPDATE jobs SET track=? WHERE key=?", (t.track, key))
    c.close()
    return _get(key)


@app.post("/api/ingest")
def ingest():
    return db.ingest()


# ---------- 내 자료 ----------

@app.get("/api/library")
def library():
    lib = store.library()
    pieces = sorted(lib["portfolio"], key=lambda p: p.get("order", 0))
    built = {r: [p["title"] for p in pieces if p.get("common") or r in p.get("roles", [])] for r in store.ROLES}
    return {"resumes": lib["resumes"], "portfolio": pieces, "built": built, "roles": store.ROLES,
            "career": [{k: c[k] for k in ("role", "file", "updated")} | {"chars": len(c["text"])} for c in store.career()]}


@app.get("/api/career/{role}")
def career(role: str):
    for c in store.career():
        if c["role"] == role:
            return c
    raise ValueError("없는 직무예요")


class CareerIn(BaseModel):
    text: str


@app.put("/api/career/{role}")
def put_career(role: str, c: CareerIn):
    out = store.save_career(role, c.text)
    if role in store.JUDGE_FILES:
        store.schedule_sync()   # same as the dashboard: push 공통+직무 to FEED_CAREER after a quiet spell
    return out


@app.get("/api/files/{fid}")
def file(fid: str):
    return FileResponse(store.file_path(fid), media_type="application/pdf")


app.mount("/ds", StaticFiles(directory=DS), name="ds")
app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
