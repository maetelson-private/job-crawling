"""바로 지원: postings that only want an email with a resume (+ portfolio), no 자소서.

Flow, all local on the PC:
  1. warm(): in the background, write the email text for every candidate ahead of time (cached in
     private/dashboard/prepared/). Uses the API key in .env.
  2. start(keys): the 진행 button runs each posting through the steps in order (자격 확인 -> 메일 문안 ->
     이력서 -> 포트폴리오 -> 임시보관함) and keeps a step log the page polls.
  3. What is left for the person (보내기, [확인 필요] 채우기, 따로 낼 서류) comes back as `todo`.

Nothing is ever sent: the last step saves a Gmail draft, and sending stays the person's click.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import threading
import traceback

from . import mail, pdfs, store

PREP = store.DATA / "prepared"
WARM_LIMIT = int(os.environ.get("AUTO_WARM_LIMIT", "20"))   # postings per warm-up pass (API cost)
STEPS = ["자격 확인", "메일 문안", "이력서", "포트폴리오", "임시보관함 저장"]

STATE: dict = {"running": False, "warming": False, "queue": [], "runs": {}, "warm_error": ""}
_lock = threading.Lock()


def _judge(j: dict) -> dict:
    return (j.get("llm") or {}).get("judge") or {}


def _closed(j: dict) -> bool:
    d = (_judge(j).get("deadline") or j.get("deadline") or "")[:10]
    try:
        return dt.date.fromisoformat(d) < dt.date.today()
    except ValueError:
        return False


def kind(j: dict) -> str:
    """auto = 메일로 이력서·포폴만 / essay = 자소서·지원서 문항 / site = 채용 사이트 / no = 지원 불가 / unknown."""
    jd, st = _judge(j), j.get("status") or {}
    if not jd:
        return "unknown"
    if jd.get("eligible") == "no" or _closed(j):
        return "no"
    prep = cached(j["key"]) or {}
    essay = jd.get("needs_essay") or prep.get("needs_essay")
    if essay:
        return "essay"
    if jd.get("apply_by_email") and jd.get("apply_to"):
        return "auto"
    return "site"


def _path(key: str):
    return PREP / (hashlib.sha1(key.encode()).hexdigest()[:16] + ".json")


def cached(key: str) -> dict | None:
    p = _path(key)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def _cache(key: str, d: dict) -> None:
    PREP.mkdir(parents=True, exist_ok=True)
    tmp = _path(key).with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(_path(key))


def _prepare(j: dict, portfolio: bool) -> dict:
    from jobfeed import detail
    try:
        text = detail.fetch_text(j["url"])
    except Exception as e:
        text = f"(공고 본문을 불러오지 못함: {e})"
    d = mail.prepare(j, text, portfolio)
    d["prepared_at"] = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    _cache(j["key"], d)
    return d


def _pieces(track: str) -> bool:
    try:
        return bool(pdfs.pieces_for(track, store.library()))
    except Exception:
        return False


def board(jobs: list[dict]) -> dict:
    """What the 할 일 page shows."""
    out = {"auto": [], "essay": [], "site": [], "todo": []}
    for j in jobs:
        st = j.get("status") or {}
        if st.get("hidden") or st.get("applied"):
            continue
        k = kind(j)
        run = STATE["runs"].get(j["key"])
        prep = cached(j["key"])
        row = {"key": j["key"], "company": j["company"], "title": j["title"], "url": j["url"], "track": j.get("track"),
               "deadline": _judge(j).get("deadline") or j.get("deadline") or "", "logo": j.get("logo"),
               "prepared": bool(prep), "drafted": bool(st.get("drafted")), "run": run,
               "todo": (prep or {}).get("todo") or []}
        if st.get("drafted") or (run and run.get("done")):
            out["todo"].append(row)
        elif k in ("auto", "essay", "site"):
            out[k].append(row)
    for v in out.values():
        v.sort(key=lambda r: r["deadline"] or "9999")
    return {**out, "running": STATE["running"], "warming": STATE["warming"], "queue": STATE["queue"],
            "warm_error": STATE["warm_error"], "steps": STEPS,
            "llm_ready": bool(os.environ.get("ANTHROPIC_API_KEY")),
            "mail_ready": bool(os.environ.get("MAIL_ADDRESS") and os.environ.get("MAIL_APP_PASSWORD"))}


# ---------- warm-up: write email text ahead of time ----------

def warm(jobs: list[dict]) -> None:
    if not os.environ.get("ANTHROPIC_API_KEY"):
        return
    with _lock:
        if STATE["warming"]:
            return
        STATE["warming"] = True

    def work():
        try:
            todo = [j for j in jobs if kind(j) == "auto" and not cached(j["key"])
                    and not (j.get("status") or {}).get("drafted")][:WARM_LIMIT]
            for j in todo:
                try:
                    _prepare(j, _judge(j).get("wants_portfolio", True) and _pieces(j.get("track") or ""))
                except Exception as e:
                    STATE["warm_error"] = f"{j['company']}: {e}"[:200]
        finally:
            STATE["warming"] = False

    threading.Thread(target=work, daemon=True).start()


# ---------- run: the 진행 button ----------

def _step(run: dict, i: int, state: str, note: str = "") -> None:
    run["steps"][i] = {"name": STEPS[i], "state": state, "note": note}


def _run_one(j: dict) -> dict:
    run = {"steps": [{"name": s, "state": "wait", "note": ""} for s in STEPS], "done": False, "todo": [],
           "started": dt.datetime.now().strftime("%H:%M")}
    STATE["runs"][j["key"]] = run
    jd = _judge(j)
    todo = run["todo"]
    try:
        # 1. eligibility, deadline, no essay
        _step(run, 0, "doing")
        k = kind(j)
        if k != "auto":
            _step(run, 0, "stop", {"no": "지원 조건이 안 맞거나 마감됐어요", "essay": "자소서가 필요해요",
                                   "site": "메일 지원이 아니에요"}.get(k, "아직 판정 전이에요"))
            return run
        _step(run, 0, "ok", "지원 가능" if jd.get("eligible") == "yes" else "판정이 '확인 필요'예요")
        if jd.get("eligible") != "yes":
            todo.append("자격 요건 직접 확인: " + "; ".join(jd.get("blockers") or [])[:200])

        # 2. email text (cached by warm-up, or written now)
        _step(run, 1, "doing")
        want_port = bool(jd.get("wants_portfolio", True)) and _pieces(j.get("track") or "")
        d = cached(j["key"]) or _prepare(j, want_port)
        if d.get("needs_essay"):
            _step(run, 1, "stop", "본문을 읽어 보니 자소서가 필요해요")
            todo.append("자소서를 써야 하는 공고예요")
            return run
        _step(run, 1, "ok", d["subject"])

        # 3. resume in the language the posting wants
        _step(run, 2, "doing")
        lib = store.library()
        want = jd.get("resume_language")
        res = next((r for r in lib["resumes"] if r.get("lang") == want), None) or (lib["resumes"] or [None])[0]
        if not res:
            _step(run, 2, "stop", "문서함에 이력서가 없어요")
            return run
        _step(run, 2, "ok", f"{res['name']} → {d['resume_filename']}")
        att = [(store.file_path(res["file"]), d["resume_filename"] or res["name"])]

        # 4. role portfolio
        _step(run, 3, "doing")
        if want_port:
            out, titles = pdfs.build_portfolio(j["track"])
            att.append((out, d.get("portfolio_filename") or f"포트폴리오_{j['track']}.pdf"))
            _step(run, 3, "ok", f"{j['track']} · {len(titles)}개 조각")
        else:
            _step(run, 3, "skip", "공고가 원하지 않거나 조각이 없어요")

        # 5. Gmail draft (never sent)
        _step(run, 4, "doing")
        if not (os.environ.get("MAIL_ADDRESS") and os.environ.get("MAIL_APP_PASSWORD")):
            _step(run, 4, "stop", ".env에 MAIL_ADDRESS·MAIL_APP_PASSWORD가 없어요")
            return run
        if "[확인 필요]" in d["subject"] + d["body"]:
            todo.append("메일의 [확인 필요] 칸 채우기")
        mail.save_draft(d, att)
        store.set_status(j["key"], drafted=True)
        _step(run, 4, "ok", "별표 달아 임시보관함에 저장")
        todo.extend(d.get("todo") or [])
        if jd.get("deadline"):
            todo.append(f"마감 {jd['deadline']} 전에 보내기")
        todo.append("Gmail 임시보관함에서 확인하고 보내기")
        run["done"] = True
    except Exception as e:
        i = next((n for n, s in enumerate(run["steps"]) if s["state"] == "doing"), 0)
        _step(run, i, "error", str(e)[:200])
        traceback.print_exc()
    finally:
        prep = cached(j["key"])
        if prep is not None:
            prep["todo"] = list(dict.fromkeys(todo))
            _cache(j["key"], prep)
    return run


def start(jobs_by_key: dict[str, dict], keys: list[str]) -> dict:
    with _lock:
        new = [k for k in keys if k in jobs_by_key and k not in STATE["queue"]]
        STATE["queue"].extend(new)
        if STATE["running"]:
            return STATE
        STATE["running"] = True

    def work():
        try:
            while STATE["queue"]:
                k = STATE["queue"][0]
                _run_one(jobs_by_key[k])
                STATE["queue"].pop(0)
        finally:
            STATE["running"] = False

    threading.Thread(target=work, daemon=True).start()
    return STATE
