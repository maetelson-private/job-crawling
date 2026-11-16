"""Daily run: new cafe postings -> evaluate -> tailored resume + email -> send or draft -> digest.

  python -m jobbot.main                 # normal run (uses config.yaml sending.mode)
  python -m jobbot.main --dry-run       # no mail at all; writes everything to out/<article_id>/
  python -m jobbot.main --dry-run --article 70720   # one specific posting, ignoring state/age
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import traceback
from pathlib import Path

import yaml

from . import crawler, llm, mailer
from .resume import ROOT, load_master, render_pdf

STATE = ROOT / "state" / "applications.json"
KST = crawler.KST


def load_state() -> dict:
    return json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}


def save_state(state: dict) -> None:
    STATE.parent.mkdir(exist_ok=True)
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")


def safe_filename(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|]', "_", name).strip()
    return name if name.lower().endswith(".pdf") else name + ".pdf"


def process(p: crawler.Posting, cfg: dict, profile: dict, master: dict, today: dt.date,
            dry_run: bool, sends_left: int) -> dict:
    src, lc = cfg["source"], cfg["llm"]
    row = {"title": p.subject, "url": p.url, "action": "skipped", "score": 0, "note": ""}
    crawler.fetch_detail(p, src["cafe_id"], src["menu_id"])
    ev = llm.evaluate(p.text, p.subject, profile, today, lc["model"], lc["effort"])
    row.update(score=ev.fit_score, company=ev.company, role=ev.role_title)
    outdir = ROOT / "out" / str(p.article_id)
    outdir.mkdir(parents=True, exist_ok=True)
    (outdir / "evaluation.json").write_text(ev.model_dump_json(indent=1), encoding="utf-8")

    if not ev.is_job_posting:
        row["note"] = "채용 공고 아님"
        return row
    prefs = profile.get("preferences", {})
    if any(x and x.lower() in ev.company.lower() for x in prefs.get("firms_excluded", [])):
        row["note"] = "제외 회사"
        return row
    if ev.blockers or ev.fit_score < cfg["matching"]["min_score"]:
        row["note"] = "; ".join(ev.blockers or ev.fit_reasons)[:200]
        return row
    if not ev.apply_via_email or not ev.to:
        row.update(action="manual", note=(ev.other_instructions or "이메일 지원 아님")[:200])
        return row

    # tailor + render
    lang = ev.resume_language
    app = llm.tailor(master[lang], ev, p.text, profile, lc["model"], lc["effort"])
    resume, problems = llm.build_resume(master[lang], app)
    pdf = outdir / "resume.pdf"
    info = render_pdf(resume, lang, pdf, today) if not problems else {"pages": 0}
    if not problems and info["pages"] != 1:
        problems.append(f"맞춤 이력서가 {info['pages']}쪽")
    if problems:
        render_pdf(master[lang], lang, pdf, today)  # safe fallback: untouched master
    role_tag = re.sub(r"[^\w가-힣]", "", ev.role_tag) or "지원"
    filename = safe_filename(ev.attachment_filename or cfg["resume"]["default_filename"].format(
        role=role_tag, lang_suffix="" if lang == "ko" else "_EN"))
    (outdir / "email.txt").write_text(
        f"To: {', '.join(ev.to)}\nCc: {', '.join(ev.cc)}\nSubject: {ev.subject}\nAttachment: {filename}\n\n{app.email_body}",
        encoding="utf-8")

    needs_human = bool(ev.missing_info or problems or "[확인 필요]" in app.email_body)
    note_bits = [app.tailoring_notes] + [f"부족: {m}" for m in ev.missing_info] + [f"검증: {x}" for x in problems]
    row["note"] = " / ".join(b for b in note_bits if b)[:300]
    auto = (cfg["sending"]["mode"] == "auto" and ev.fit_score >= cfg["sending"]["auto_send_score"]
            and not needs_human and sends_left > 0)
    if dry_run:
        row["action"] = "sent" if auto else "drafted"
        row["note"] = "[dry-run] " + row["note"]
        return row
    msg = mailer.build_message(os.environ["MAIL_ADDRESS"], ev.to, ev.cc, ev.subject, app.email_body, pdf, filename)
    if auto:
        mailer.send(msg, cfg["sending"])
        row["action"] = "sent"
    else:
        mailer.save_draft(msg, cfg["sending"])
        row["action"] = "drafted"
    row.update(to=ev.to, subject=ev.subject)
    return row


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--article", type=int, help="process only this article id (ignores state and age)")
    args = ap.parse_args()

    cfg = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))
    profile, master = llm.load_profile(), load_master()
    state = load_state()
    now = dt.datetime.now(KST)
    today = now.date()
    src = cfg["source"]

    postings = crawler.fetch_list(src["cafe_id"], src["menu_id"], src["page_size"])
    if args.article:
        postings = [p for p in postings if p.article_id == args.article]
    else:
        cutoff = now - dt.timedelta(days=src["max_age_days"])
        postings = [p for p in postings if str(p.article_id) not in state and p.written_at >= cutoff]
    postings.sort(key=lambda p: p.written_at)
    print(f"{len(postings)} new posting(s)")

    sent_today = sum(1 for v in state.values() if v.get("action") == "sent" and v.get("date") == today.isoformat())
    rows = []
    for p in postings:
        try:
            row = process(p, cfg, profile, master, today, args.dry_run,
                          cfg["sending"]["max_sends_per_day"] - sent_today)
        except Exception as e:  # keep going; report in digest
            traceback.print_exc()
            row = {"title": p.subject, "url": p.url, "action": "error", "score": 0, "note": f"{type(e).__name__}: {e}"[:200]}
        sent_today += row["action"] == "sent"
        rows.append(row)
        print(f"  [{row['action']:7}] {row.get('score', 0):>3}  {p.subject}  — {row['note'][:120]}")
        if not args.dry_run and row["action"] != "error":
            state[str(p.article_id)] = {**row, "date": today.isoformat()}
            save_state(state)

    if rows and not args.dry_run:
        mailer.send_digest(rows, cfg["sending"], today.isoformat())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
