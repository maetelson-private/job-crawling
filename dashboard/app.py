"""Local job dashboard. Run: python -m dashboard"""
from __future__ import annotations

import json
import os
import subprocess

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import mail, pdfs, store

store.load_env()
app = FastAPI(title="공고 대시보드")
STATIC = store.ROOT / "dashboard" / "static"
FEED = store.ROOT / "feed"


@app.exception_handler(Exception)
async def _err(_, exc: Exception):
    return JSONResponse({"error": f"{exc}"}, status_code=400 if isinstance(exc, ValueError) else 500)


# ---------- jobs ----------

def _feed() -> dict:
    """The newer of the encrypted feed from the repo (needs DASHBOARD_PASSWORD in .env) and a
    plain feed/active.json from a local run."""
    from jobfeed import vault
    plain, enc = FEED / "active.json", FEED / "active.enc.json"
    empty = {"date": "", "jobs": []}
    a = json.loads(plain.read_text(encoding="utf-8")) if plain.exists() else empty
    if enc.exists():
        try:
            b = vault.read(enc, empty)
        except ValueError:  # no or wrong DASHBOARD_PASSWORD in .env: keep showing the local copy
            a["feed_locked"] = True
            return a
        if b.get("date", "") >= a.get("date", ""):
            return b
    return a


def _jobs() -> dict:
    data = _feed()
    st = store.statuses()
    for j in data["jobs"]:
        j["status"] = st.get(j["key"], {})
        j["track"] = st.get(j["key"], {}).get("track") or store.track_of((j.get("llm") or {}).get("classify"))
    return data


def _job(key: str) -> dict:
    for j in _jobs()["jobs"]:
        if j["key"] == key:
            return j
    raise ValueError("공고를 찾을 수 없어요")


@app.get("/site.json")
def site():
    """The Pages build ships site.json with static=true; locally the page asks and gets false."""
    return {"static": False}


@app.get("/api/jobs")
def jobs():
    d = _jobs()
    d["mail_ready"] = bool(os.environ.get("MAIL_ADDRESS") and os.environ.get("MAIL_APP_PASSWORD"))
    d["llm_ready"] = bool(os.environ.get("ANTHROPIC_API_KEY"))
    d["roles"] = store.ROLES
    return d


class StatusIn(BaseModel):
    saved: bool | None = None
    applied: bool | None = None
    hidden: bool | None = None
    track: str | None = None


@app.post("/api/jobs/{key:path}/status")
def job_status(key: str, s: StatusIn):
    return store.set_status(key, **s.model_dump())


@app.post("/api/sync")
def sync():
    r = subprocess.run(["git", "pull", "--ff-only"], cwd=store.ROOT, capture_output=True, text=True, timeout=60)
    return {"ok": r.returncode == 0, "output": (r.stdout + r.stderr).strip()[-500:]}


# ---------- library ----------

@app.get("/api/library")
def get_library():
    return {**store.library(), "roles": store.ROLES}


@app.post("/api/library/resume")
async def add_resume(file: UploadFile = File(...), name: str = Form(...), lang: str = Form("ko")):
    data = await file.read()
    if not data.startswith(b"%PDF"):
        raise ValueError("PDF 파일만 올릴 수 있어요")
    lib = store.library()
    item = {"id": store.add_file(data, file.filename or name), "name": name, "lang": lang}
    item["file"] = item["id"]
    lib["resumes"].append(item)
    store.save_library(lib)
    return item


@app.post("/api/library/portfolio")
async def add_piece(file: UploadFile = File(...), title: str = Form(...), common: bool = Form(False),
                    roles: str = Form(""), order: int = Form(0)):
    data = await file.read()
    if not data.startswith(b"%PDF"):
        raise ValueError("PDF 파일만 올릴 수 있어요")
    lib = store.library()
    item = {"id": store.add_file(data, file.filename or title), "title": title, "common": common,
            "roles": [r for r in roles.split(",") if r in store.ROLES], "order": order}
    item["file"] = item["id"]
    lib["portfolio"].append(item)
    store.save_library(lib)
    return item


class PieceIn(BaseModel):
    title: str | None = None
    common: bool | None = None
    roles: list[str] | None = None
    order: int | None = None


class ReorderIn(BaseModel):
    ids: list[str]


@app.post("/api/library/portfolio/reorder")
def reorder_pieces(r: ReorderIn):
    """Give the listed pieces orders 10, 20, ... in the listed sequence."""
    lib = store.library()
    pos = {pid: (i + 1) * 10 for i, pid in enumerate(r.ids)}
    for it in lib["portfolio"]:
        if it["id"] in pos:
            it["order"] = pos[it["id"]]
    store.save_library(lib)
    return {"ok": True}


@app.patch("/api/library/portfolio/{pid}")
def edit_piece(pid: str, p: PieceIn):
    lib = store.library()
    for it in lib["portfolio"]:
        if it["id"] == pid:
            for k, v in p.model_dump().items():
                if v is not None:
                    it[k] = [r for r in v if r in store.ROLES] if k == "roles" else v
            store.save_library(lib)
            return it
    raise ValueError("파일을 찾을 수 없어요")


@app.delete("/api/library/{kind}/{pid}")
def delete_item(kind: str, pid: str):
    lib = store.library()
    key = {"resume": "resumes", "portfolio": "portfolio"}[kind]
    keep = [it for it in lib[key] if it["id"] != pid]
    if len(keep) == len(lib[key]):
        raise ValueError("파일을 찾을 수 없어요")
    lib[key] = keep
    store.save_library(lib)
    store.file_path(pid).unlink(missing_ok=True)
    return {"ok": True}


class CareerIn(BaseModel):
    text: str


@app.get("/api/career")
def get_career():
    return {"files": store.career(), "sync": store.SYNC}


@app.put("/api/career/{role}")
def put_career(role: str, c: CareerIn):
    f = store.save_career(role, c.text)
    if role in store.JUDGE_FILES:
        store.schedule_sync()
    return {**f, "sync": store.SYNC}


@app.post("/api/career/sync")
def post_career_sync():
    return store.sync_career()


@app.get("/api/files/{fid}")
def get_file(fid: str):
    return FileResponse(store.file_path(fid), media_type="application/pdf")


@app.post("/api/portfolio/{role}")
def build(role: str):
    if role not in store.ROLES:
        raise ValueError("알 수 없는 직무예요")
    out, titles = pdfs.build_portfolio(role)
    return {"url": f"/api/portfolio/{role}/pdf", "pieces": titles}


@app.get("/api/portfolio/{role}/pdf")
def built(role: str):
    if role not in store.ROLES:
        raise ValueError("알 수 없는 직무예요")
    return FileResponse(store.OUT / f"portfolio_{role}.pdf", media_type="application/pdf")


# ---------- drafts ----------

class PrepareIn(BaseModel):
    portfolio: bool = True


@app.post("/api/jobs/{key:path}/prepare")
def prepare(key: str, p: PrepareIn):
    from jobfeed import detail
    job = _job(key)
    try:
        text = detail.fetch_text(job["url"])
    except Exception as e:  # still draft from what the feed already knows
        text = f"(공고 본문을 불러오지 못함: {e})"
    return mail.prepare(job, text, p.portfolio)


class DraftIn(BaseModel):
    to: list[str]
    cc: list[str] = []
    subject: str
    body: str
    resume_id: str
    resume_filename: str
    portfolio_role: str | None = None
    portfolio_filename: str = ""


@app.post("/api/jobs/{key:path}/draft")
def draft(key: str, d: DraftIn):
    if not d.to:
        raise ValueError("받는 사람이 비어 있어요")
    if not (os.environ.get("MAIL_ADDRESS") and os.environ.get("MAIL_APP_PASSWORD")):
        raise ValueError(".env에 MAIL_ADDRESS와 MAIL_APP_PASSWORD(Gmail 앱 비밀번호)를 넣어야 임시보관함에 저장할 수 있어요")
    lib = store.library()
    res = next((r for r in lib["resumes"] if r["id"] == d.resume_id), None)
    if not res:
        raise ValueError("이력서를 골라주세요")
    att = [(store.file_path(res["file"]), d.resume_filename or res["name"])]
    if d.portfolio_role:
        out, _ = pdfs.build_portfolio(d.portfolio_role)
        att.append((out, d.portfolio_filename or f"포트폴리오_{d.portfolio_role}.pdf"))
    mail.save_draft(d.model_dump(), att)
    store.set_status(key, drafted=True)
    return {"ok": True}


# ---------- 할 일: 바로 지원 (email + resume/portfolio only) ----------

from . import autoapply  # noqa: E402


@app.get("/api/todo")
def todo():
    jobs = _jobs()["jobs"]
    autoapply.warm(jobs)          # write email text ahead of time for anything new
    return autoapply.board(jobs)


class RunIn(BaseModel):
    keys: list[str]


@app.post("/api/todo/run")
def todo_run(r: RunIn):
    by = {j["key"]: j for j in _jobs()["jobs"]}
    autoapply.start(by, r.keys)
    return autoapply.board(list(by.values()))


@app.post("/api/todo/sent/{key:path}")
def todo_sent(key: str):
    return store.set_status(key, applied=True)


app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
