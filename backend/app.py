"""공고함 backend (local only, 127.0.0.1). Postings and statuses live in private/proto.db; files and career
notes are still shared with the old dashboard (private/dashboard/, private/career/) until step 3."""
from __future__ import annotations

import json
import re

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from dashboard import store

from jobfeed.sources.bigfour import LOGOS as _BIG_LOGOS
from jobfeed.sources.toss import LOGO as _TOSS_LOGO

from . import db, feed_sync, rules, updater

SOURCE_LOGO = {**_BIG_LOGOS, "toss": _TOSS_LOGO}

store.load_env()
app = FastAPI(title="공고함")
STATIC = store.ROOT / "frontend"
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
    feed_sync.start()   # pull + ingest now, then every hour


def _days(date: str) -> int:
    return (db.dt.date.fromisoformat(date) - db.dt.date.fromisoformat(db.today())).days


def _row(r, ctx: dict | None = None) -> dict:
    """ctx (from _ctx) carries what every row needs, so a list reads it once."""
    ctx = ctx or _ctx()
    d = dict(r)
    for k in ("reasons", "blockers", "apply_to", "need_user", "docs_done"):
        d[k] = json.loads(d.get(k) or "[]")
    d["status_label"] = rules.LABEL.get(d["status"], d["status"])
    d["actions"] = rules.actions(d["status"])   # the only moves the screen may offer
    d["days_left"] = _days(d["deadline"]) if d["deadline"] else None
    sent = ctx["sent"].get(d["key"])
    d["sent_days"] = -_days(sent[:10]) if sent else None
    # a source without logos (캐치 일부, KVCA, 직접 추가) borrows the same company's from another posting
    # 회사 하나만 나오는 소스(토스, Big 3·4 채용 페이지)는 그 회사 CI로 고정, 예전에 받은 공고도 같이
    fixed = SOURCE_LOGO.get(d.get("source") or "")
    if fixed:
        d["logo"] = fixed
    elif not (d["logo"] or "").startswith("https://"):
        d["logo"] = ctx["logos"].get(_co(d["company"]), "")
    d["is_new"] = d.get("first_seen") == ctx["feed_date"]
    return d


def _co(name: str) -> str:
    """(주)하나증권, 하나증권 ㈜ → 하나증권: one company written differently by each source."""
    return re.sub(r"\(주\)|㈜|주식회사|\s", "", name or "").lower()


def _ctx() -> dict:
    c = db.connect()
    sent = {r["key"]: r["at"] for r in c.execute("SELECT key, MAX(at) at FROM events WHERE to_status='sent' GROUP BY key")}
    logos = {_co(r["company"]): r["logo"] for r in c.execute("SELECT company, logo FROM jobs WHERE logo LIKE 'https://%'")}
    c.close()
    return {"logos": logos, "feed_date": _meta().get("feed_date"), "sent": sent}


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
    return {**_meta(), "boot": updater.BOOT_ID, "counts": counts, "roles": store.ROLES, "results": rules.RESULTS,
            "need_values": rules.NEED_VALUES, "labels": {k or "none": v for k, v in rules.LABEL.items()}}


@app.get("/api/jobs")
def jobs(view: str = "all"):
    """view: rec (추천) | apply (지원 보드) | all (전체 공고)."""
    c = db.connect()
    if view == "rec":
        q = "SELECT * FROM jobs WHERE status='rec' ORDER BY fit DESC, CASE WHEN deadline='' THEN '9999' ELSE deadline END"
    elif view == "apply":
        q = "SELECT * FROM jobs WHERE status IN ('prep','draft','sent','result') ORDER BY CASE WHEN deadline='' THEN '9999' ELSE deadline END"
    else:
        q = "SELECT * FROM jobs WHERE verdict IS NOT '제외' ORDER BY judged DESC, fit DESC, company"
    ctx = _ctx()
    out = [_row(r, ctx) for r in c.execute(q)]
    c.close()
    return out


@app.get("/api/jobs/{key:path}/events")
def events(key: str):
    c = db.connect()
    out = [dict(r) for r in c.execute("SELECT * FROM events WHERE key=? ORDER BY id DESC", (key,))]
    c.close()
    for e in out:
        e["from_label"] = rules.LABEL.get(e["from_status"], e["from_status"])
        e["to_label"] = rules.LABEL.get(e["to_status"], e["to_status"])
    return out


@app.get("/api/jobs/{key:path}/links")
def links(key: str):
    c = db.connect()
    rows = [dict(r) for r in c.execute("SELECT id, name, url FROM links WHERE key=? ORDER BY id", (key,))]
    c.close()
    return rows


@app.get("/api/jobs/{key:path}")
def job(key: str):
    return _get(key)


class NewJob(BaseModel):
    company: str
    title: str
    url: str = ""
    deadline: str = ""
    track: str = ""


@app.post("/api/jobs")
def add_job(n: NewJob):
    """+ 버튼: a posting she found herself. source 'manual' keeps it out of the daily feed's clean-up;
    it starts in 추천 like a fitting posting and is never judged by the model."""
    company, title = n.company.strip(), n.title.strip()
    if not company or not title:
        raise ValueError("회사와 공고 이름을 적어주세요")
    url = _url(n.url) if n.url.strip() else ""
    deadline = n.deadline.strip()
    if deadline:
        db.dt.date.fromisoformat(deadline)   # ValueError -> 400
    track = n.track if n.track in store.ROLES else store.ROLES[0]
    key = f"manual/{db.dt.datetime.now(db.KST).strftime('%Y%m%d%H%M%S%f')}"
    row = dict(key=key, source="manual", company=company, title=title, url=url, logo="", career="",
               deadline=deadline, track=track, judged=0, verdict="직접 추가", fit=None, reasons="[]", blockers="[]",
               work_period="", how_to_apply="", apply_mode="", apply_to="[]", apply_url="", subject_format="",
               filename_format="", **{k: "모름" for k in rules.NEEDS}, need_user="[]", status="rec",
               first_seen=db.today(), updated=db.now())
    row["prep_mode"] = rules.prep_mode(row, "")
    c = db.connect()
    with c:
        c.execute(f"INSERT INTO jobs({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))
        c.execute("INSERT INTO events(key, at, from_status, to_status, note) VALUES (?,?,?,?,?)",
                  (key, db.now(), None, "rec", "직접 추가"))
    c.close()
    return _get(key)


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
            to = rules.target(a.action, st)
            if a.action == "back":
                if st == "sent" and cur["prev_status"] in ("prep", "draft"):
                    to = cur["prev_status"]   # 초안을 거치지 않고 제출한 공고는 지원 중으로
                c.execute("UPDATE jobs SET status=?, result=CASE WHEN ?='result' THEN NULL ELSE result END WHERE key=?", (to, st, key))
            elif a.action == "result":
                if a.result not in rules.RESULTS:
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
    if n.field not in rules.NEEDS or n.value not in rules.NEED_VALUES:
        raise ValueError("잘못된 값이에요")
    cur = _get(key)
    cur[n.field] = n.value
    users = sorted(set(cur["need_user"]) | {n.field})
    mode = rules.prep_mode(cur, cur["apply_mode"])
    c = db.connect()
    with c:
        c.execute(f"UPDATE jobs SET {n.field}=?, need_user=?, prep_mode=? WHERE key=?",
                  (n.value, json.dumps(users), mode, key))
    c.close()
    return _get(key)


class PlanIn(BaseModel):
    memo: str | None = None
    next_at: str | None = None
    next_what: str | None = None
    docs_done: list[str] | None = None


@app.post("/api/jobs/{key:path}/plan")
def set_plan(key: str, p: PlanIn):
    """What she keeps on a posting herself: 메모, 다음 일정, 준비된 제출물. Only the fields sent change."""
    _get(key)
    vals = p.model_dump(exclude_none=True)
    if vals.get("next_at"):
        db.dt.date.fromisoformat(vals["next_at"])   # ValueError -> 400
    if "docs_done" in vals:
        vals["docs_done"] = json.dumps([k for k in rules.NEEDS if k in vals["docs_done"]])
    if vals:
        c = db.connect()
        with c:
            c.execute(f"UPDATE jobs SET {', '.join(f'{k}=?' for k in vals)} WHERE key=?", (*vals.values(), key))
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


@app.post("/api/shutdown")
def shutdown():
    """설정 › 서버 끄기: ends this local server process shortly after answering."""
    import os
    import threading
    threading.Timer(0.4, lambda: os._exit(0)).start()
    return {"ok": True}


@app.post("/api/ingest")
def ingest():
    """새로 고침 / 설정 › 피드 다시 가져오기: pull, then ingest. If the pull brought code (not only feed data),
    the server restarts itself on the new code and the page reloads once it is back."""
    import os
    out = feed_sync.sync()
    changed = updater.code_changed()
    if changed:
        out.update(restart=True, changed=len(changed))
        updater.restart(int(os.environ.get("APP_PORT") or os.environ.get("PROTO_PORT") or "8766"))
    return out


@app.post("/api/open")
def opened():
    """The page was opened: bring the feed in and start today's collection if it hasn't happened.
    A sync from the last two minutes (the one the server runs as it starts) counts."""
    m = _meta()
    try:
        recent = (db.dt.datetime.now(db.KST).replace(tzinfo=None) - db.dt.datetime.fromisoformat(m.get("synced", ""))).total_seconds() < 120
    except ValueError:
        recent = False
    if recent and m.get("collect_state"):
        return {"collect": {"state": m["collect_state"], "note": m.get("collect_note", "")}, "added": 0}
    return feed_sync.sync()


# ---------- 공고별 링크 ----------

def _url(raw: str) -> str:
    url = raw.strip()
    if not url:
        raise ValueError("주소를 적어주세요")
    if "://" not in url:
        url = "https://" + url
    if not url.startswith(("http://", "https://")):
        raise ValueError("http(s) 주소만 넣을 수 있어요")
    return url


class LinkIn(BaseModel):
    name: str = ""
    url: str


@app.post("/api/jobs/{key:path}/links")
def add_link(key: str, l: LinkIn):
    _get(key)
    url = _url(l.url)
    c = db.connect()
    with c:
        cur = c.execute("INSERT INTO links(key, name, url, created) VALUES (?,?,?,?)", (key, l.name.strip(), url, db.now()))
    c.close()
    return {"id": cur.lastrowid, "name": l.name.strip(), "url": url}


@app.delete("/api/links/{lid}")
def del_link(lid: int):
    c = db.connect()
    with c:
        c.execute("DELETE FROM links WHERE id=?", (lid,))
    c.close()
    return {"ok": True}


# ---------- 공고 사이트 ----------

class Site(BaseModel):
    name: str
    url: str


@app.get("/api/sites")
def sites():
    c = db.connect()
    rows = [dict(r) for r in c.execute("SELECT id, name, url FROM sites ORDER BY id")]
    c.close()
    return rows


@app.post("/api/sites")
def add_site(s: Site):
    name, url = s.name.strip(), s.url.strip()
    if not url:
        raise ValueError("주소를 적어주세요")
    if "://" not in url:
        url = "https://" + url
    if not url.startswith(("http://", "https://")):
        raise ValueError("http(s) 주소만 넣을 수 있어요")
    if not name:
        from urllib.parse import urlparse
        name = urlparse(url).netloc.removeprefix("www.")
    c = db.connect()
    with c:
        cur = c.execute("INSERT INTO sites(name, url, created) VALUES (?,?,?)", (name, url, db.now()))
    c.close()
    return {"id": cur.lastrowid, "name": name, "url": url}


@app.delete("/api/sites/{sid}")
def del_site(sid: int):
    c = db.connect()
    with c:
        c.execute("DELETE FROM sites WHERE id=?", (sid,))
    c.close()
    return {"ok": True}


# ---------- 내 자료 ----------

@app.get("/api/library")
def library():
    lib = store.library()
    pieces = sorted(lib["portfolio"], key=lambda p: p.get("order", 0))
    built = {r: [p["title"] for p in pieces if p.get("common") or r in p.get("roles", [])] for r in store.ROLES}
    return {"resumes": lib["resumes"], "portfolio": pieces, "built": built, "roles": store.ROLES,
            "order": lib.get("order") or {},
            "career": [{k: c[k] for k in ("role", "file", "updated")} | {"chars": len(c["text"])} for c in store.career()]}


async def _pdf(file: UploadFile) -> bytes:
    data = await file.read()
    if not data.startswith(b"%PDF"):
        raise ValueError("PDF 파일만 올릴 수 있어요")
    return data


@app.post("/api/library/resume")
async def add_resume(file: UploadFile = File(...), name: str = Form(...), lang: str = Form("ko")):
    """국문·영문 칸마다 하나: 새로 올리면 그 칸의 이전 이력서를 대신해요 (이전 파일은 private/dashboard/files에 남음)."""
    lang = "en" if lang == "en" else "ko"
    data = await _pdf(file)
    lib = store.library()
    fid = store.add_file(data, file.filename or name)
    item = {"id": fid, "file": fid, "name": name.strip() or "이력서", "lang": lang, "size": len(data)}
    lib["resumes"] = [r for r in lib["resumes"] if (r.get("lang") == "en") != (lang == "en")] + [item]
    store.save_library(lib)
    return item


@app.post("/api/library/portfolio")
async def add_piece(file: UploadFile = File(...), title: str = Form(...), common: bool = Form(False),
                    pos: str = Form("front"), roles: str = Form("")):
    data = await _pdf(file)
    picked = [r for r in roles.split(",") if r in store.ROLES]
    if not common and not picked:
        raise ValueError("넣을 곳을 하나 이상 골라주세요")
    lib = store.library()
    fid = store.add_file(data, file.filename or title)
    order = max([p.get("order", 0) for p in lib["portfolio"]] or [0]) + 10
    item = {"id": fid, "file": fid, "title": title.strip() or "조각", "common": common,
            "pos": "back" if pos == "back" else "front", "roles": picked, "order": order, "size": len(data)}
    lib["portfolio"].append(item)
    store.save_library(lib)
    return item


@app.delete("/api/library/{kind}/{pid}")
def delete_item(kind: str, pid: str):
    """문서함에서 빼기: 목록에서 지우고 파일도 지워요."""
    lib = store.library()
    key = {"resume": "resumes", "portfolio": "portfolio"}.get(kind)
    if not key:
        raise ValueError("잘못된 종류예요")
    keep = [it for it in lib[key] if it["id"] != pid]
    if len(keep) == len(lib[key]):
        raise ValueError("파일을 찾을 수 없어요")
    lib[key] = keep
    for ids in (lib.get("order") or {}).values():
        if pid in ids:
            ids.remove(pid)
    store.save_library(lib)
    store.file_path(pid).unlink(missing_ok=True)
    return {"ok": True}


class OrderIn(BaseModel):
    ids: list[str]


@app.put("/api/library/order/{role}")
def put_order(role: str, o: OrderIn):
    """직무별 포트폴리오에서 끌어서 정한 조각 순서."""
    if role not in store.ROLES:
        raise ValueError("없는 직무예요")
    lib = store.library()
    lib.setdefault("order", {})[role] = o.ids
    store.save_library(lib)
    return {"ok": True}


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
