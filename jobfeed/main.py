"""Daily job feed: collect -> rule filter -> (Haiku) classify -> (Sonnet) judge -> digest.

  python -m jobfeed.main [--dry-run] [--no-llm] [--sources jasoseol,catch]

Without ANTHROPIC_API_KEY the model stages are skipped. Without private/feed_profile.md
stage 4 is skipped. Without MAIL_ADDRESS / MAIL_APP_PASSWORD (or with --dry-run) no mail is sent.
Outputs (local only, gitignored): feed/<date>.md, feed/latest.json, feed/active.json.
Committed, encrypted with DASHBOARD_PASSWORD (see jobfeed/vault.py): feed/active.enc.json and
state/feed_seen.enc.json. Without a 16+ character DASHBOARD_PASSWORD neither is written.
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import os
import sys
import traceback
from email.message import EmailMessage
from pathlib import Path

import yaml

from .models import KST, Job
from . import filters, vault
from .sources import bigfour, catch, insightbay, jasoseol, jobkorea, kvca, linkareer, toss

ROOT = Path(__file__).resolve().parent.parent
CFG = yaml.safe_load((ROOT / "jobfeed.yaml").read_text(encoding="utf-8"))
SEEN = ROOT / "state" / "feed_seen.json"          # plaintext, local only (gitignored)
SEEN_ENC = ROOT / "state" / "feed_seen.enc.json"  # what the repo holds
FEED = ROOT / "feed"
PROFILE = ROOT / "private" / "feed_profile.md"
# --local (공고함 앱이 PC에서 돌림): sources GitHub's runners can't reach (캐치 returns 403 to them).
# Plain files under private/ (gitignored); the app merges LOCAL_FEED into the daily feed.
LOCAL_SEEN = ROOT / "private" / "local_seen.json"
LOCAL_VER = 2   # raise it when the collected fields change: the app then collects again without waiting a day (2: 캐치 로고)
LOCAL_FEED = ROOT / "private" / "local_feed.json"


def load_seen(local: bool = False) -> dict:
    if local:
        return json.loads(LOCAL_SEEN.read_text(encoding="utf-8")) if LOCAL_SEEN.exists() else {}
    if SEEN_ENC.exists() and vault.password():
        try:
            return vault.read(SEEN_ENC, {})
        except ValueError as e:  # password rotated without DASHBOARD_PASSWORD_OLD: start over
            print(f"warning: {e}; starting with an empty seen-list")
    return json.loads(SEEN.read_text(encoding="utf-8")) if SEEN.exists() else {}


def save_seen(seen: dict, local: bool = False) -> None:
    if local:
        LOCAL_SEEN.parent.mkdir(exist_ok=True)
        LOCAL_SEEN.write_text(json.dumps(seen, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")
        return
    pw = vault.password()
    if pw:
        vault.write(SEEN_ENC, seen, pw)
    else:
        print("warning: DASHBOARD_PASSWORD missing or shorter than 16; seen-list kept only locally")
    SEEN.parent.mkdir(exist_ok=True)
    SEEN.write_text(json.dumps(seen, ensure_ascii=False, indent=1, sort_keys=True), encoding="utf-8")


def sig(company: str, title: str) -> tuple[str, str]:
    """Same posting on two sites: company and title without spaces, (주) marks or a leading [회사] tag."""
    import re
    co = re.sub(r"㈜|\(주\)|주식회사|\s", "", company or "")
    t = re.sub(r"^\s*\[[^\]]*\]\s*", "", title or "")
    return co, re.sub(r"\s", "", t)


def main_feed_sigs() -> set:
    """Postings the daily (GitHub) feed already holds, so a local run doesn't add them twice."""
    f = FEED / "active.enc.json"
    if not (f.exists() and vault.password()):
        return set()
    try:
        return {sig(j.get("company", ""), j.get("title", "")) for j in vault.read(f, {}).get("jobs", [])}
    except ValueError:
        return set()


def collect(only: set[str] | None, local: bool = False) -> tuple[list[Job], dict]:
    src = CFG["sources"]
    on_pc = set(CFG.get("local_sources") or [])
    runs = {
        "jobkorea": lambda: jobkorea.fetch(),
        "toss": lambda: toss.fetch(),
        "jasoseol": lambda: jasoseol.fetch(),
        "catch": lambda: catch.fetch(src.get("catch_sizes")),
        "linkareer": lambda: linkareer.fetch(),
        "insightbay": lambda: insightbay.fetch(),
        "kvca": lambda: kvca.fetch(),
        "bigfour": lambda: bigfour.fetch(),   # last: the same posting from a job board keeps the board's key
    }
    jobs, status = [], {}
    for name, fn in runs.items():
        if not src.get(name) or (only and name not in only) or (name in on_pc) != local:
            continue
        try:
            got = fn()
            jobs += got
            status[name] = f"ok {len(got)}"
        except Exception as e:  # one broken source must not stop the rest
            status[name] = f"error: {type(e).__name__}: {e}"[:200]
            traceback.print_exc()
    return jobs, status


CAREER_DIR = ROOT / "private" / "career"
CAREER_ROLES = ["공통", "전략기획", "VC", "PM"]


def load_career() -> dict[str, str]:
    """공통 + per-role notes: FEED_CAREER secret (JSON, pushed by the dashboard) or private/career/*.md."""
    raw = os.environ.get("FEED_CAREER", "").strip()
    if raw:
        try:
            data = json.loads(raw)
            return {k: v for k, v in data.items() if k in CAREER_ROLES and str(v).strip()}
        except ValueError:
            print("FEED_CAREER is not JSON; ignoring it")
    out = {}
    for r in CAREER_ROLES:
        f = CAREER_DIR / f"{r}.md"
        if f.exists() and f.read_text(encoding="utf-8").strip():
            out[r] = f.read_text(encoding="utf-8")
    return out


def profile_for(j: Job, career: dict[str, str], legacy: str) -> tuple[str, str]:
    """Haiku's track picks the role file; the judge sees 공통 + that file. Returns (profile text, label)."""
    if not career:
        return legacy, "FEED_PROFILE"
    from dashboard.store import track_of
    track = track_of(j.llm.get("classify"))
    parts, used = [], []
    if career.get("공통"):
        parts.append("## 공통 이력\n" + career["공통"]); used.append("공통")
    if track and career.get(track):
        parts.append(f"## {track} 직무 이력\n" + career[track]); used.append(track)
    if not parts:
        return legacy, "FEED_PROFILE"
    return "\n\n".join(parts), "+".join(used)


def run_llm(new: list[Job], seen: dict, backlog: list[Job] = ()) -> dict:
    """Fill job.llm for new postings, then judge earlier postings the per-run cap left unjudged
    (backlog: classified on an earlier day, still open, no judgment yet). Returns counters."""
    lc = CFG["llm"]
    stats = {"classified": 0, "judged": 0, "judge_errors": 0}
    if not os.environ.get("ANTHROPIC_API_KEY"):
        stats["skipped"] = "ANTHROPIC_API_KEY not set"
        return stats
    from . import detail, llm
    cls = llm.classify(new, lc["extract_model"], lc["extract_effort"], lc["extract_batch"])
    for j in new:
        if j.key in cls:
            j.llm["classify"] = cls[j.key]
    stats["classified"] = len(cls)
    career = load_career()
    legacy = os.environ.get("FEED_PROFILE") or (PROFILE.read_text(encoding="utf-8") if PROFILE.exists() else "")
    if not career and not legacy.strip():
        stats["judge_skipped"] = "no profile (FEED_CAREER / FEED_PROFILE secret, or private/career/)"
        return stats
    stats["profile"] = "career files" if career else "FEED_PROFILE"
    def ok(j):
        c = j.llm.get("classify")
        return bool(c) and c["is_job"] and c["entry_level_ok"] and c["relevance"] >= lc["judge_min_relevance"]
    by_rel = lambda j: -j.llm["classify"]["relevance"]
    cands = sorted(filter(ok, new), key=by_rel) + sorted(filter(ok, backlog), key=by_rel)   # new ones first
    stats["backlog"] = sum(1 for j in backlog if ok(j))
    for j in cands[: lc["judge_max_per_run"]]:
        try:
            text = detail.fetch_text(j.url)
            profile, used = profile_for(j, career, legacy)
            j.llm["judge"] = llm.judge(j, text, profile, lc["judge_model"], lc["judge_effort"])
            j.llm["judge"]["profile_used"] = used
            stats["judged"] += 1
        except Exception as e:
            j.llm["judge_error"] = f"{type(e).__name__}: {e}"[:200]
            stats["judge_errors"] += 1
    return stats


def rank(j: Job) -> tuple:
    jd = j.llm.get("judge") or {}
    el = {"yes": 0, "unclear": 1, "no": 3}.get(jd.get("eligible"), 2)
    return (el, -(jd.get("fit_score") or 0), -((j.llm.get("classify") or {}).get("relevance") or 0), j.deadline or "9999")


def render_md(date: str, new: list[Job], closing: list[Job], status: dict, dropped: dict, stats: dict) -> str:
    L = [f"# 공고 피드 {date}", "",
         "수집: " + ", ".join(f"{k} {v}" for k, v in status.items()),
         "규칙 제외: " + ", ".join(f"{k} {v}" for k, v in dropped.items()),
         "모델: " + ", ".join(f"{k} {v}" for k, v in stats.items()), ""]
    L += [f"## 새 공고 {len(new)}건", "", "| 판단 | 점수 | 회사 | 공고 | 마감 | 메모 |", "|---|---|---|---|---|---|"]
    for j in sorted(new, key=rank):
        jd, c = j.llm.get("judge") or {}, j.llm.get("classify") or {}
        verdict = {"yes": "지원 가능", "no": "불가", "unclear": "확인 필요"}.get(jd.get("eligible"), "-")
        memo = "; ".join(jd.get("fit_reasons", [])[:2] + [f"⚠ {b}" for b in jd.get("blockers", [])[:2]]) or c.get("note", "")
        L.append(f"| {verdict} | {jd.get('fit_score', c.get('relevance', ''))} | {j.company} | [{j.title}]({j.url}) | "
                 f"{jd.get('deadline') or j.deadline or '채용시'} | {memo.replace('|', '/')} |")
    if closing:
        L += ["", f"## 3일 안에 마감 {len(closing)}건", ""]
        L += [f"- {j.deadline} {j.company} [{j.title}]({j.url})" for j in sorted(closing, key=lambda x: x.deadline)]
    return "\n".join(L) + "\n"


def send_digest(md_rows: list[Job], closing: list[Job], date: str) -> None:
    from jobbot import mailer
    jcfg = yaml.safe_load((ROOT / "config.yaml").read_text(encoding="utf-8"))["sending"]
    addr, _ = mailer._creds()
    def row(j: Job) -> str:
        jd = j.llm.get("judge") or {}
        verdict = {"yes": "✅", "no": "⛔", "unclear": "❓"}.get(jd.get("eligible"), "·")
        memo = "<br>".join(html.escape(x) for x in jd.get("fit_reasons", [])[:2] + [f"⚠ {b}" for b in jd.get("blockers", [])[:2]])
        return (f"<tr><td>{verdict}</td><td>{jd.get('fit_score', '')}</td><td>{html.escape(j.company)}</td>"
                f"<td><a href='{html.escape(j.url)}'>{html.escape(j.title)}</a></td>"
                f"<td>{html.escape(jd.get('deadline') or j.deadline or '채용시')}</td><td>{memo}</td></tr>")
    body = (f"<p>{date} 새 공고 {len(md_rows)}건</p><table border=1 cellpadding=5 cellspacing=0 "
            "style='border-collapse:collapse;font-size:13px'><tr><th></th><th>점수</th><th>회사</th><th>공고</th><th>마감</th><th>메모</th></tr>"
            + "".join(row(j) for j in sorted(md_rows, key=rank)) + "</table>")
    if closing:
        body += "<p>3일 안에 마감</p><ul>" + "".join(
            f"<li>{j.deadline} {html.escape(j.company)} <a href='{html.escape(j.url)}'>{html.escape(j.title)}</a></li>" for j in closing) + "</ul>"
    msg = EmailMessage()
    msg["From"], msg["To"] = addr, os.environ.get("DIGEST_TO") or addr
    msg["Subject"] = f"[공고 피드] {date} 새 공고 {len(md_rows)}건"
    msg.set_content("HTML 메일입니다.")
    msg.add_alternative(body, subtype="html")
    mailer.send(msg, jcfg)


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="no mail, state not updated")
    ap.add_argument("--no-llm", action="store_true")
    ap.add_argument("--sources", default="")
    ap.add_argument("--local", action="store_true",
                    help="PC run: only local_sources, plain private/local_*.json, no mail, no encrypted files")
    a = ap.parse_args()

    now = dt.datetime.now(KST)
    date = now.strftime("%Y-%m-%d")
    jobs, status = collect(set(a.sources.split(",")) - {""} or None, a.local)
    kept, dropped = filters.apply(jobs, CFG)
    if a.local:   # already in the daily feed from another site: skip before any model sees it
        have, n0 = main_feed_sigs(), len(kept)
        kept = [j for j in kept if sig(j.company, j.title) not in have]
        dropped["in_daily_feed"] = n0 - len(kept)
    seen = load_seen(a.local)
    new = [j for j in kept if j.key not in seen]
    backlog = []
    for j in kept:   # seen before, but the judge cap ran out before reaching them
        llm_old = (seen.get(j.key) or {}).get("llm") or {}
        if j.key in seen and llm_old.get("classify") and not llm_old.get("judge"):
            j.llm = dict(llm_old)
            backlog.append(j)
    stats = {} if a.no_llm else run_llm(new, seen, backlog)
    # company type: postings with no size from their source keep only Haiku's kept labels
    n0 = len(kept)
    llm_of = lambda j: j.llm if j.key not in seen or j.llm else seen[j.key].get("llm", {})
    kept = [j for j in kept if filters.company_ok(j, CFG, llm_of(j))]
    dropped["company_type"] = n0 - len(kept)
    n0 = len(kept)
    kept = [j for j in kept if filters.relevant(j, CFG, llm_of(j))]
    dropped["low_relevance"] = n0 - len(kept)
    n0 = len(kept)
    kept = [j for j in kept if filters.role_ok(j, CFG, llm_of(j))]
    dropped["role"] = n0 - len(kept)
    new_all, new = new, [j for j in new if j in kept]
    soon = (now + dt.timedelta(days=3)).strftime("%Y-%m-%d")
    closing = [j for j in kept if j.key in seen and j.deadline and date <= j.deadline <= soon
               and (seen[j.key].get("llm", {}).get("judge") or {}).get("eligible") in ("yes", "unclear")]

    if not a.local:
        FEED.mkdir(exist_ok=True)
        (FEED / f"{date}.md").write_text(render_md(date, new, closing, status, dropped, stats), encoding="utf-8")
        (FEED / "latest.json").write_text(json.dumps(
            {"date": date, "status": status, "dropped": dropped, "stats": stats,
             "new": [j.to_dict() for j in sorted(new, key=rank)],
             "active": len(kept)}, ensure_ascii=False, indent=1), encoding="utf-8")
    # every posting still open, with model results carried from earlier runs, for the dashboard
    active = []
    for j in sorted(kept, key=rank):
        d = j.to_dict()
        if not j.llm and j.key in seen:
            d["llm"] = seen[j.key].get("llm", {})
        d["first_seen"] = seen.get(j.key, {}).get("first_seen", date)
        active.append(d)
    feed = {"date": date, "jobs": active}
    if a.local:
        feed.update(ver=LOCAL_VER, status=status, dropped=dropped, stats=stats, at=now.strftime("%Y-%m-%d %H:%M"))
        LOCAL_FEED.parent.mkdir(exist_ok=True)
        if not a.dry_run:
            LOCAL_FEED.write_text(json.dumps(feed, ensure_ascii=False, indent=1), encoding="utf-8")
    else:
        (FEED / "active.json").write_text(json.dumps(feed, ensure_ascii=False, indent=1), encoding="utf-8")
        if pw := vault.password():
            vault.write(FEED / "active.enc.json", feed, pw)
        else:
            print("warning: DASHBOARD_PASSWORD missing or shorter than 16; feed/active.enc.json not written")
    print(f"collected {len(jobs)} | kept {len(kept)} | new {len(new)} | {status} | {dropped} | {stats}")

    if a.dry_run:
        return
    for j in new_all:   # dropped ones too, so Haiku labels each company once
        seen[j.key] = {"first_seen": date, "company": j.company, "title": j.title, "deadline": j.deadline, "llm": j.llm}
    for j in backlog:   # keep today's judgments of older postings
        if j.key in seen:
            seen[j.key]["llm"] = j.llm
    cutoff = (now - dt.timedelta(days=120)).strftime("%Y-%m-%d")
    seen = {k: v for k, v in seen.items() if v.get("first_seen", date) >= cutoff}
    save_seen(seen, a.local)
    if new and not a.local and os.environ.get("MAIL_ADDRESS") and os.environ.get("MAIL_APP_PASSWORD"):
        try:
            send_digest(new, closing, date)
        except Exception as e:   # the feed is already saved; a mail problem must not fail the run
            print(f"digest mail failed: {e!r}", file=sys.stderr)


if __name__ == "__main__":
    main()
