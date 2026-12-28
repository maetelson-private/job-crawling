"""SQLite store for 공고함. The database lives at private/proto.db (gitignored; the name is kept
from the prototype so no data has to move)."""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sqlite3
from pathlib import Path

from dashboard import store

from .rules import LABEL, NEEDS, NEED_VALUES, RESULTS, prep_mode  # noqa: F401  (re-exported)

ROOT = store.ROOT
DB = Path(os.environ.get("APP_DB") or os.environ.get("PROTO_DB") or ROOT / "private" / "proto.db")
FEED = ROOT / "feed"
KST = dt.timezone(dt.timedelta(hours=9))


def _cfg_list(key: str) -> list[str]:
    """A list from jobfeed.yaml: exclude_words also hide postings already in the DB; always_keep (Big 3·4) wins."""
    import yaml
    try:
        return list(yaml.safe_load((ROOT / "jobfeed.yaml").read_text(encoding="utf-8")).get(key) or [])
    except Exception:
        return []


EXCLUDE = _cfg_list("exclude_words")
ALWAYS = [k.replace(" ", "").lower() for k in _cfg_list("always_keep")]
KEEP_WORDS = _cfg_list("always_keep_words")


def excluded(title: str, category: str = "", company: str = "") -> bool:
    """Same as jobfeed.filters: Big 3·4 keep an excluded word only when the title also has an always_keep_words word."""
    co = (company or "").replace(" ", "").lower()
    text = f"{title or ''} {category or ''}"
    if not any(w in text for w in EXCLUDE):
        return False
    return not (any(k in co for k in ALWAYS) and any(w in (title or "") for w in KEEP_WORDS))


def hide_excluded(c: sqlite3.Connection) -> int:
    """Postings the user hasn't touched (추천 or 추천 안 됨) that match exclude_words: out of every list.
    Statuses she set herself (지원 중 and later, 패스) are left alone."""
    n = 0
    for r in c.execute("SELECT key, title, company, status, track FROM jobs WHERE (status IS NULL OR status='rec') AND source IS NOT 'manual'").fetchall():
        if excluded(r["title"], "", r["company"]) or (r["track"] and r["track"] not in store.ROLES):
            c.execute("UPDATE jobs SET status=NULL, verdict='제외' WHERE key=?", (r["key"],))
            n += 1
    return n

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
  key TEXT PRIMARY KEY,
  source TEXT, company TEXT, title TEXT, url TEXT, logo TEXT, career TEXT,
  deadline TEXT,                 -- YYYY-MM-DD or ''
  track TEXT,                    -- 전략기획 | VC | PM | 개발 | 디자인
  judged INTEGER DEFAULT 0,
  verdict TEXT,                  -- 지원 가능 | 확인 필요 | 안 맞음 | 미판정
  fit INTEGER,
  reasons TEXT, blockers TEXT,   -- JSON lists
  work_period TEXT, how_to_apply TEXT, apply_mode TEXT, apply_to TEXT, apply_url TEXT,
  subject_format TEXT, filename_format TEXT,
  need_portfolio TEXT, need_resume_ko TEXT, need_resume_en TEXT, need_essay TEXT,
  need_user TEXT DEFAULT '[]',   -- JSON list of need_* fields the user set by hand (re-judging keeps them)
  prep_mode TEXT,                -- 자동 | 직접 | 확인 필요
  status TEXT,                   -- rec saved prep draft sent result pass expired, NULL = not recommended
  prev_status TEXT,              -- where pass returns to
  result TEXT,
  first_seen TEXT, updated TEXT,
  memo TEXT, next_at TEXT, next_what TEXT,   -- 메모, 다음 일정 (YYYY-MM-DD, 면접 등)
  docs_done TEXT DEFAULT '[]'    -- JSON list of need_* she ticked as ready
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT, at TEXT, from_status TEXT, to_status TEXT, note TEXT
);
CREATE INDEX IF NOT EXISTS events_key ON events(key);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS gone (key TEXT PRIMARY KEY, at TEXT);   -- deleted postings: never re-added
CREATE TABLE IF NOT EXISTS links (      -- 링크: links she attaches to one posting (지원 페이지, 기사, 노션 등)
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT, name TEXT, url TEXT, created TEXT
);
CREATE TABLE IF NOT EXISTS sites (      -- 공고 사이트: links she keeps for browsing by hand
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, url TEXT, created TEXT
);
"""

# the sources the daily run reads, offered once as starting links (she can remove them)
SEED_SITES = [
    ("자소설닷컴", "https://jasoseol.com/recruit"),
    ("링커리어", "https://linkareer.com/list/recruit"),
    ("인사이트베이", "https://insightbay.co.kr/v2/positions"),
    ("캐치", "https://www.catch.co.kr/NCS/RecruitInformation"),
    ("잡코리아 대기업 공채", "https://www.jobkorea.co.kr/starter/"),
    ("KVCA 채용 게시판", "https://www.kvca.or.kr/Program/user_board/list.html?a_gb=board&a_cd=7&a_item=0&sm=3_2"),
]


def now() -> str:
    return dt.datetime.now(KST).strftime("%Y-%m-%d %H:%M")


def today() -> str:
    return dt.datetime.now(KST).strftime("%Y-%m-%d")


def connect() -> sqlite3.Connection:
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB)
    c.row_factory = sqlite3.Row
    return c


def migrate() -> None:
    """Once at start: create tables and bring older databases up to date."""
    c = connect()
    with c:
        c.executescript(SCHEMA)
        cols = {r[1] for r in c.execute("PRAGMA table_info(jobs)")}
        if "apply_url" not in cols:   # databases made before apply_url
            c.execute("ALTER TABLE jobs ADD COLUMN apply_url TEXT")
        for col, kind in (("memo", "TEXT"), ("next_at", "TEXT"), ("next_what", "TEXT"), ("docs_done", "TEXT DEFAULT '[]'")):
            if col not in cols:
                c.execute(f"ALTER TABLE jobs ADD COLUMN {col} {kind}")
        # 지원 중이던 공고는 마감이 지나도 지우지 않음: 예전 규칙으로 마감 처리된 것을 되돌림
        c.execute("UPDATE jobs SET status=prev_status, prev_status=NULL WHERE status='expired' AND prev_status IN ('prep','draft')")
        c.execute("UPDATE jobs SET status='prep' WHERE status='saved'")
        if not c.execute("SELECT 1 FROM meta WHERE k='sites_seeded'").fetchone():
            c.executemany("INSERT INTO sites(name, url, created) VALUES (?,?,?)", [(n, u, now()) for n, u in SEED_SITES])
            c.execute("INSERT INTO meta VALUES ('sites_seeded', '1')")
        purge(c)
        hide_excluded(c)   # exclude_words can grow between versions   # 관심 is gone: O goes straight to 지원 중
        # the 준비 방식 rule can change between versions: recompute it for every row
        rows = c.execute("SELECT key, apply_mode, " + ", ".join(NEEDS) + " FROM jobs").fetchall()
        for r in rows:
            needs = dict(zip(NEEDS, r[2:]))
            c.execute("UPDATE jobs SET prep_mode=? WHERE key=?", (prep_mode(needs, r[1] or ""), r[0]))
    c.close()


URL_IN_TEXT = re.compile(r"(https?://[^\s,)'\"]+|(?<![@\w.-])(?:[\w-]+\.)+(?:co\.kr|com|kr|net|io|org)(?:/[^\s,)'\"]*)?)", re.I)


def apply_url(judge: dict, posting_url: str) -> str:
    """The judge's apply_url; for feeds judged before that field existed, a URL written in how_to_apply,
    or the posting itself when it says to apply with the page's own button."""
    u = (judge.get("apply_url") or "").strip()
    if u:
        return u if u.startswith("http") else "https://" + u
    if judge.get("apply_by_email"):   # applying by mail: the 받는 곳 line is the link, not the mail domain's homepage
        return ""
    how = judge.get("how_to_apply") or ""
    m = URL_IN_TEXT.search(how)
    if m:
        u = m.group(1).rstrip(".")
        return u if u.startswith("http") else "https://" + u
    if not judge.get("apply_by_email") and re.search(r"지원하기|공고 페이지|홈페이지|사이트", how):
        return posting_url
    return ""


def read_feed() -> dict:
    """Same source as the dashboard: the encrypted feed (DASHBOARD_PASSWORD in .env) or a plain local copy."""
    from jobfeed import vault
    plain, enc = FEED / "active.json", FEED / "active.enc.json"
    empty = {"date": "", "jobs": []}
    a = json.loads(plain.read_text(encoding="utf-8")) if plain.exists() else empty
    if enc.exists():
        try:
            b = vault.read(enc, empty)
            if b.get("date", "") >= a.get("date", ""):
                a = b
        except ValueError:
            a["feed_locked"] = True
    return with_local(a)


LOCAL_FEED = ROOT / "private" / "local_feed.json"


def with_local(feed: dict) -> dict:
    """Add what this PC collected itself (캐치, backend/collect.py run_local) to the daily feed.
    Only a local feed from the last 3 days counts, so a PC that stopped collecting doesn't keep old postings."""
    if not LOCAL_FEED.exists():
        return feed
    try:
        loc = json.loads(LOCAL_FEED.read_text(encoding="utf-8"))
    except ValueError:
        return feed
    if loc.get("date", "") < (dt.datetime.now(KST) - dt.timedelta(days=3)).strftime("%Y-%m-%d"):
        return feed
    have = {j["key"] for j in feed.get("jobs", [])}
    return {**feed, "jobs": list(feed.get("jobs", [])) + [j for j in loc.get("jobs", []) if j["key"] not in have]}


def derive(j: dict) -> dict:
    """Map one feed posting (classify + judge output) onto a jobs row."""
    llm = j.get("llm") or {}
    judge = llm.get("judge") or {}
    cls = llm.get("classify") or {}
    row = {
        "key": j["key"], "source": j.get("source", ""), "company": j.get("company", ""),
        "title": j.get("title", ""), "url": j.get("url", ""), "logo": j.get("logo", ""),
        "career": "/".join(j.get("career") or []), "deadline": j.get("deadline", ""),
        "track": store.track_of(cls),
    }
    if j.get("first_seen"):   # the daily run records when it first saw the posting; '새로' follows that
        row["first_seen"] = j["first_seen"]
    if judge:
        el = judge.get("eligible")
        row.update(
            judged=1,
            verdict={"yes": "지원 가능", "unclear": "확인 필요", "no": "안 맞음"}.get(el, "확인 필요"),
            fit=int(judge.get("fit_score") or 0),
            reasons=json.dumps(judge.get("fit_reasons") or [], ensure_ascii=False),
            blockers=json.dumps(judge.get("blockers") or [], ensure_ascii=False),
            work_period=judge.get("work_period", ""), how_to_apply=judge.get("how_to_apply", ""),
            apply_mode="email" if judge.get("apply_by_email") else "site",
            apply_to=json.dumps(judge.get("apply_to") or [], ensure_ascii=False),
            apply_url=apply_url(judge, j.get("url", "")),
            subject_format=judge.get("subject_format", ""), filename_format=judge.get("filename_format", ""),
        )
        lang = judge.get("resume_language", "any")
        # the current judge has no separate ko/en/지원서 fields yet: map what it has (열린 질문 5)
        row["need_portfolio"] = "필수" if judge.get("wants_portfolio") else "불필요"
        row["need_resume_ko"] = {"ko": "필수", "en": "불필요"}.get(lang, "선택")
        row["need_resume_en"] = {"en": "필수", "ko": "불필요"}.get(lang, "선택")
        row["need_essay"] = "필수" if judge.get("needs_essay") else ("불필요" if "needs_essay" in judge else "모름")
    else:
        row.update(judged=0, verdict="미판정", fit=None, reasons="[]", blockers="[]", work_period="",
                   how_to_apply="", apply_mode="", apply_to="[]", apply_url="", subject_format="", filename_format="",
                   **{k: "모름" for k in NEEDS})
    return row


def first_status(row: dict, legacy: dict) -> str | None:
    if legacy.get("applied"):
        return "sent"
    if legacy.get("hidden"):
        return "pass"
    if legacy.get("saved"):
        return "prep"
    return "rec" if row["verdict"] in ("지원 가능", "확인 필요") else None


def ingest() -> dict:
    """Daily ingest step (PRD R1): upsert every posting, set its values and first status.
    A status the user moved (관심 and later, 패스) and need_* fields the user set by hand are kept."""
    feed = read_feed()
    legacy = store.statuses()
    c = connect()
    added = updated = 0
    with c:
        for j in feed.get("jobs", []):
            row = derive(j)
            if c.execute("SELECT 1 FROM gone WHERE key=?", (row["key"],)).fetchone():
                continue   # deleted after 패스·마감
            if excluded(row["title"], j.get("category", ""), row["company"]) and not c.execute(
                    "SELECT 1 FROM jobs WHERE key=?", (row["key"],)).fetchone():
                continue   # new and excluded: never shown
            old = c.execute("SELECT * FROM jobs WHERE key=?", (row["key"],)).fetchone()
            if old is None:
                lg = legacy.get(row["key"], {})
                if lg.get("track") in store.ROLES:
                    row["track"] = lg["track"]
                row["status"] = first_status(row, lg)
                row.setdefault("first_seen", feed.get("date") or today())
                row["need_user"] = "[]"
                added += 1
                c.execute("INSERT INTO events(key, at, from_status, to_status, note) VALUES (?,?,?,?,?)",
                          (row["key"], now(), None, row["status"], "수집"))
            else:
                old = dict(old)
                for k in json.loads(old["need_user"] or "[]"):   # need_* and apply_url the user set by hand
                    row[k] = old[k]
                row["track"] = old["track"] or row["track"]
                if old["first_seen"] and old["first_seen"] < row.get("first_seen", "9999"):
                    row["first_seen"] = old["first_seen"]   # '새로' means first seen on this PC's records, not re-seen
                st = old["status"]
                if st in (None, "rec"):   # untouched by the user: follow the new judgment
                    st = "rec" if row["verdict"] in ("지원 가능", "확인 필요") else None
                row["status"] = st
                updated += 1
            row["prep_mode"] = prep_mode(row, row["apply_mode"])
            row["updated"] = now()
            cols = ",".join(row)
            c.execute(f"INSERT INTO jobs({cols}) VALUES ({','.join('?' * len(row))}) "
                      f"ON CONFLICT(key) DO UPDATE SET {','.join(f'{k}=excluded.{k}' for k in row if k != 'key')}",
                      list(row.values()))
        keys = {j["key"] for j in feed.get("jobs", [])}
        if keys:   # untouched postings the daily run no longer keeps (closed, or filtered out by a new rule)
            for r in c.execute("SELECT key FROM jobs WHERE (status IS NULL OR status='rec') AND source IS NOT 'manual'").fetchall():
                if r["key"] not in keys:
                    c.execute("UPDATE jobs SET status=NULL, verdict='제외' WHERE key=?", (r["key"],))
        expire(c)
        hide_excluded(c)
        purge(c)
        c.execute("INSERT OR REPLACE INTO meta VALUES ('ingested', ?)", (now(),))
        c.execute("INSERT OR REPLACE INTO meta VALUES ('feed_date', ?)", (feed.get("date", ""),))
    return {"added": added, "updated": updated, "feed_date": feed.get("date", ""),
            "feed_locked": bool(feed.get("feed_locked"))}


def purge(c: sqlite3.Connection) -> int:
    """패스·마감 postings are deleted one day after they got there (사용자 2026-12-13).
    Their keys go to `gone` so the next feed doesn't bring them back."""
    cutoff = (dt.datetime.now(KST) - dt.timedelta(days=1)).strftime("%Y-%m-%d %H:%M")
    n = 0
    for r in c.execute("SELECT key, status FROM jobs WHERE status IN ('pass', 'expired')").fetchall():
        at = c.execute("SELECT MAX(at) FROM events WHERE key=? AND to_status=?", (r["key"], r["status"])).fetchone()[0]
        if not at:   # older rows with no record of when: the day starts now
            c.execute("INSERT INTO events(key, at, from_status, to_status, note) VALUES (?,?,?,?,?)",
                      (r["key"], now(), None, r["status"], "기록 시작"))
            continue
        if at <= cutoff:
            c.execute("INSERT OR REPLACE INTO gone VALUES (?, ?)", (r["key"], now()))
            c.execute("DELETE FROM events WHERE key=?", (r["key"],))
            c.execute("DELETE FROM jobs WHERE key=?", (r["key"],))
            c.execute("DELETE FROM links WHERE key=?", (r["key"],))
            n += 1
    return n


def expire(c: sqlite3.Connection) -> None:
    """Past-deadline postings she never took up become 마감; postings with no date are left alone (F1-6).
    지원 중 and 초안 stay on the board, where 오늘 할 일 asks whether they were sent: 마감 is deleted after a day,
    and a forgotten 제출 click would take the record and the memo with it."""
    for r in c.execute("SELECT key, status FROM jobs WHERE deadline != '' AND deadline < ?", (today(),)).fetchall():
        if r["status"] in (None, "rec"):
            c.execute("UPDATE jobs SET prev_status=status, status='expired' WHERE key=?", (r["key"],))
            c.execute("INSERT INTO events(key, at, from_status, to_status, note) VALUES (?,?,?,?,?)",
                      (r["key"], now(), r["status"], "expired", "마감일 지남"))
