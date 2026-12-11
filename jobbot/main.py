"""Daily pipeline: new cafe postings -> evaluate -> tailored resume + email -> send/draft -> digest.

Two ways to run the LLM part:

A) API mode (needs ANTHROPIC_API_KEY), one shot:
     python -m jobbot.main run [--dry-run] [--article ID]

B) Agent mode (no API key; a Claude Code session does the judging and writing):
     python -m jobbot.main collect [--article ID]   # new postings -> out/<id>/posting.txt, prints ids
     python -m jobbot.main prompts                  # instructions + JSON schemas for the agent
       ... agent writes out/<id>/evaluation.json and (if applying) out/<id>/application.json ...
     python -m jobbot.main finish [--dry-run] ID [ID ...]

Mail is optional: without MAIL_ADDRESS / MAIL_APP_PASSWORD, nothing is sent; each
application is left ready in out/<id>/ (resume.pdf + email.txt) and marked "ready".
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import traceback

import yaml

from . import crawler, llm, mailer
from .resume import ROOT, load_master, render_pdf

STATE = ROOT / "private" / "applications.json"   # personal records: gitignored, never in the public repo
OLD_STATE = ROOT / "state" / "applications.json"
OUT = ROOT / "out"
KST = crawler.KST
CFG = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))


def load_state() -> dict:
    src = STATE if STATE.exists() else OLD_STATE  # one-time move from the old committed path
    return json.loads(src.read_text(encoding="utf-8")) if src.exists() else {}


def save_state(state: dict) -> None:
    STATE.parent.mkdir(exist_ok=True)
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")


def safe_filename(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|]', "_", name).strip()
    return name if name.lower().endswith(".pdf") else name + ".pdf"


def mail_enabled() -> bool:
    return bool(os.environ.get("MAIL_ADDRESS") and os.environ.get("MAIL_APP_PASSWORD"))


def today_kst() -> dt.date:
    return dt.datetime.now(KST).date()


# ---------- steps ----------

def seen_insightbay_ids(state: dict) -> set[str]:
    """insightbay ids already handled, either directly (key 'ib<n>') or through a cafe post,
    whose title ends with '(#<n>)'."""
    seen = {k for k in state if k.startswith("ib")}
    for v in state.values():
        m = re.search(r"\(#(\d+)\)", v.get("title", ""))
        if m:
            seen.add(f"ib{m.group(1)}")
    return seen


def new_postings(article: str | None) -> list[crawler.Posting]:
    src = CFG["source"]
    state = load_state()
    if src.get("kind", "cafe") == "insightbay":
        postings = crawler.fetch_insightbay_list(src.get("insightbay_pages", 3))
        if article:
            return [p for p in postings if p.article_id == article]
        seen = seen_insightbay_ids(state)
        today = today_kst().isoformat()
        fresh = [p for p in postings if p.article_id not in seen and (not p.deadline or p.deadline >= today)]
        return sorted(fresh, key=lambda p: int(p.article_id[2:]))
    postings = crawler.fetch_list(src["cafe_id"], src["menu_id"], src["page_size"])
    if article:
        return [p for p in postings if p.article_id == article]
    cutoff = dt.datetime.now(KST) - dt.timedelta(days=src["max_age_days"])
    fresh = [p for p in postings if p.article_id not in state and p.written_at >= cutoff]
    return sorted(fresh, key=lambda p: p.written_at)


def save_posting(p: crawler.Posting) -> None:
    d = OUT / str(p.article_id)
    d.mkdir(parents=True, exist_ok=True)
    (d / "posting.txt").write_text(f"TITLE: {p.subject}\nURL: {p.url}\nGUIDE: {p.guide_url}\n\n{p.text}", encoding="utf-8")
    (d / "meta.json").write_text(json.dumps(
        {"article_id": p.article_id, "title": p.subject, "url": p.url, "written_at": p.written_at.isoformat()},
        ensure_ascii=False, indent=1), encoding="utf-8")


def target_firm(text: str, profile: dict) -> str | None:
    """Name of the allowed firm that `text` mentions, '' if there is no allowlist, None if not allowed."""
    only = profile.get("preferences", {}).get("firms_only") or {}
    if not only:
        return ""
    for name, pattern in only.items():
        if re.search(pattern, text, re.IGNORECASE):
            return name
    return None


def decide(ev: llm.Evaluation, profile: dict, title: str = "") -> str | None:
    """Return a skip/manual reason, or None if we should apply by email."""
    if not ev.is_job_posting:
        return "skipped:채용 공고 아님"
    if target_firm(f"{ev.company} {title}", profile) is None:
        return "skipped:대상 회사 아님 (MBB·빅4만 지원)"
    excluded = profile.get("preferences", {}).get("firms_excluded", [])
    if any(x and x.lower() in ev.company.lower() for x in excluded):
        return "skipped:제외 회사"
    start = str(profile.get("availability", {}).get("start", ""))
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", start) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", ev.start_date or "")             and ev.start_date < start and not ev.start_negotiable:
        return f"skipped:근무 시작일({ev.start_date})이 가능일({start}) 이전"
    if ev.requires_essay:
        return "skipped:별도 에세이/자기소개서 필요"
    if ev.blockers or ev.fit_score < CFG["matching"]["min_score"]:
        return "skipped:" + "; ".join(ev.blockers or ev.fit_reasons)
    if not ev.apply_via_email or not ev.to:
        return "manual:" + (ev.other_instructions or "이메일 지원 아님")
    return None


def finalize(article_id: str, meta: dict, ev: llm.Evaluation, app: llm.Application | None,
             master: dict, dry_run: bool, sends_left: int) -> dict:
    row = {"title": meta["title"], "url": meta["url"], "action": "skipped", "score": ev.fit_score,
           "company": ev.company, "role": ev.role_title, "note": ""}
    outdir = OUT / str(article_id)
    reason = decide(ev, llm.load_profile(), meta["title"])
    if reason:
        row["action"], row["note"] = reason.split(":", 1)[0], reason.split(":", 1)[1][:200]
        return row
    if app is None:
        row.update(action="error", note="application.json 없음")
        return row

    today = today_kst()
    lang = ev.resume_language
    resume, problems = llm.build_resume(master[lang], app)
    position = {"position": ev.resume_position} if ev.resume_position else {}
    pdf = outdir / "resume.pdf"
    if not problems:
        info = render_pdf({**resume, **position}, lang, pdf, today)
        if info["pages"] != 1:
            problems.append(f"맞춤 이력서가 {info['pages']}쪽")
    if problems:
        render_pdf({**master[lang], **position}, lang, pdf, today)  # safe fallback: untouched master
    role_tag = re.sub(r"[^\w가-힣]", "", ev.role_tag) or "지원"
    filename = safe_filename(ev.attachment_filename or CFG["resume"]["default_filename"].format(
        role=role_tag, lang_suffix="" if lang == "ko" else "_EN",
        applicant=os.environ.get("APPLICANT_TAG") or "이름_학교_전공"))
    (outdir / filename).write_bytes(pdf.read_bytes())  # copy with the final name, ready to attach
    (outdir / "email.txt").write_text(
        f"To: {', '.join(ev.to)}\nCc: {', '.join(ev.cc)}\nSubject: {ev.subject}\nAttachment: {filename}\n\n{app.email_body}",
        encoding="utf-8")

    needs_human = bool(ev.missing_info or problems or "[확인 필요]" in app.email_body)
    bits = [app.tailoring_notes] + [f"부족: {m}" for m in ev.missing_info] + [f"검증: {x}" for x in problems]
    row["note"] = " / ".join(b for b in bits if b)[:300]
    row.update(to=ev.to, subject=ev.subject, folder=str(outdir))
    s = CFG["sending"]
    auto = s["mode"] == "auto" and ev.fit_score >= s["auto_send_score"] and not needs_human and sends_left > 0

    if dry_run or not mail_enabled():
        row["action"] = "ready"
        if dry_run:
            row["note"] = "[dry-run] " + row["note"]
        return row
    if not auto and ev.fit_score < s.get("draft_min_score", 0):
        row["action"] = "ready"
        row["note"] = f"핏 {ev.fit_score}점 < {s['draft_min_score']}점이라 초안 안 만듦 / " + row["note"]
        return row
    msg = mailer.build_message(os.environ["MAIL_ADDRESS"], ev.to, ev.cc, ev.subject, app.email_body, pdf, filename)
    if auto:
        mailer.send(msg, s)
        row["action"] = "sent"
    else:
        mailer.save_draft(msg, s, starred=True)
        row["action"] = "drafted"
    return row


def record(rows: list[tuple[str, dict]], dry_run: bool, digest: bool = True) -> None:
    today = today_kst()
    for aid, row in rows:
        print(f"  [{row['action']:7}] {row.get('score', 0):>3}  {row['title']}  — {row['note'][:140]}", file=sys.stderr)
    if dry_run:
        return
    state = load_state()
    for aid, row in rows:
        if row["action"] != "error":
            state[str(aid)] = {**row, "date": today.isoformat()}
    save_state(state)
    if rows and digest and mail_enabled():
        mailer.send_digest([r for _, r in rows], CFG["sending"], today.isoformat())


def sends_left_today() -> int:
    today = today_kst().isoformat()
    sent = sum(1 for v in load_state().values() if v.get("action") == "sent" and v.get("date") == today)
    return CFG["sending"]["max_sends_per_day"] - sent


# ---------- commands ----------

def cmd_run(args) -> None:
    lc, src = CFG["llm"], CFG["source"]
    profile, master = llm.load_profile(), load_master()
    postings = new_postings(args.article)
    print(f"{len(postings)} new posting(s)")
    rows, left = [], sends_left_today()
    for p in postings:
        try:
            crawler.fetch_detail(p, src["cafe_id"], src["menu_id"])
            save_posting(p)
            ev = llm.evaluate(p.text, p.subject, profile, today_kst(), lc["model"], lc["effort"])
            (OUT / str(p.article_id) / "evaluation.json").write_text(ev.model_dump_json(indent=1), encoding="utf-8")
            app = None
            if decide(ev, profile, p.subject) is None:
                app = llm.tailor(load_master()[ev.resume_language], ev, p.text, profile, lc["model"], lc["effort"])
            meta = {"title": p.subject, "url": p.url}
            row = finalize(p.article_id, meta, ev, app, master, args.dry_run, left)
        except Exception as e:
            traceback.print_exc()
            row = {"title": p.subject, "url": p.url, "action": "error", "score": 0, "note": f"{type(e).__name__}: {e}"[:200]}
        left -= row["action"] == "sent"
        rows.append((p.article_id, row))
    record(rows, args.dry_run)


def cmd_collect(args) -> None:
    """Fetch new postings. Ones whose title names no allowed firm are recorded as skipped
    right away, so the agent only sees postings worth evaluating."""
    src = CFG["source"]
    profile = llm.load_profile()
    postings, skipped = [], []
    for p in new_postings(args.article):
        if target_firm(f"{p.subject} {p.company}", profile) is None:
            skipped.append((p.article_id, {"title": p.subject, "url": p.url, "action": "skipped", "score": 0,
                                           "note": "대상 회사 아님 (MBB·빅4만 지원)"}))
        else:
            postings.append(p)
    if skipped:
        record(skipped, dry_run=False, digest=False)
    for p in postings:
        crawler.fetch_detail(p, src["cafe_id"], src["menu_id"])
        save_posting(p)
    print(json.dumps([{"id": p.article_id, "title": p.subject, "folder": str(OUT / str(p.article_id))}
                      for p in postings], ensure_ascii=False, indent=1))


def cmd_prompts(args) -> None:
    print("# STEP 1: evaluate each posting -> out/<id>/evaluation.json\n")
    print(llm.EVAL_SYSTEM)
    print(f"\nInputs: today's date ({today_kst()}), private/profile.yaml, out/<id>/posting.txt")
    print("\nJSON schema:\n" + json.dumps(llm.Evaluation.model_json_schema(), ensure_ascii=False, indent=1))
    print("\n\n# STEP 2: only if apply_via_email and score passes -> out/<id>/application.json\n")
    print(llm.TAILOR_SYSTEM)
    print("\nInputs: evaluation.json, private/profile.yaml, private/resume_master.yaml "
          "(the section in evaluation.resume_language), out/<id>/posting.txt")
    print("\nJSON schema:\n" + json.dumps(llm.Application.model_json_schema(), ensure_ascii=False, indent=1))
    print(f"\n\nSkip rule: fit_score < {CFG['matching']['min_score']}, any blocker, or requires_essay -> no application.json needed.")


def cmd_finish(args) -> None:
    master = load_master()
    rows, left = [], sends_left_today()
    for aid in args.ids:
        d = OUT / str(aid)
        try:
            meta = json.loads((d / "meta.json").read_text(encoding="utf-8"))
            ev = llm.Evaluation.model_validate_json((d / "evaluation.json").read_text(encoding="utf-8"))
            app_path = d / "application.json"
            app = llm.Application.model_validate_json(app_path.read_text(encoding="utf-8")) if app_path.exists() else None
            row = finalize(aid, meta, ev, app, master, args.dry_run, left)
        except Exception as e:
            traceback.print_exc()
            row = {"title": str(aid), "url": "", "action": "error", "score": 0, "note": f"{type(e).__name__}: {e}"[:200]}
        left -= row["action"] == "sent"
        rows.append((aid, row))
    record(rows, args.dry_run)


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run"); r.add_argument("--dry-run", action="store_true"); r.add_argument("--article")
    c = sub.add_parser("collect"); c.add_argument("--article")
    sub.add_parser("prompts")
    f = sub.add_parser("finish"); f.add_argument("--dry-run", action="store_true"); f.add_argument("ids", nargs="+")
    args = ap.parse_args()
    {"run": cmd_run, "collect": cmd_collect, "prompts": cmd_prompts, "finish": cmd_finish}[args.cmd](args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
