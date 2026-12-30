"""토스 커리어 (사용자가 공고 사이트에 추가, 2026-12-31). robots.txt allows /career/jobs and lists
/career/sitemap.xml; each /career/jobs?job_category=... page is server-rendered with one <a> per posting.
Toss posts mostly 경력 roles without a career label, so Haiku's entry_level_ok decides those."""
from __future__ import annotations

import html
import re
from urllib.parse import parse_qs, urlparse

from ..models import Job
from .http import pause, session

BASE = "https://toss.im"
SITEMAP = BASE + "/career/sitemap.xml"
# categories she doesn't apply to (개발, 디자인, 마케팅, 인사: 사용자 2026-12-19)
SKIP = {"engineering", "design", "marketing", "people", "security"}
ROW = re.compile(r'<a[^>]*href="(/career/job-detail\?[^"]+)"[^>]*>(.*?)</a>', re.S)
TITLE = re.compile(r"<p[^>]*>(.*?)</p>", re.S)
BADGE = re.compile(r'data-job-row-badge=""[^>]*>(.*?)</span>', re.S)
TAGS = re.compile(r"</p>\s*<span[^>]*>(.*?)</span>\s*</div>", re.S)
COMPANY = {"토스": "토스", "증권": "토스증권", "뱅크": "토스뱅크", "페이먼츠": "토스페이먼츠", "플레이스": "토스플레이스",
           "인슈어런스": "토스인슈어런스", "씨엑스": "토스씨엑스", "모바일": "토스모바일"}


def _text(s: str) -> str:
    return html.unescape(re.sub(r"<style.*?</style>|<[^>]+>", " ", s, flags=re.S)).split()


def parse(text: str, category: str = "") -> list[Job]:
    out = []
    for href, body in ROW.findall(text):
        q = parse_qs(urlparse(html.unescape(href)).query)
        jid = (q.get("job_id") or [""])[0]
        t = TITLE.search(body)
        if not jid or not t:
            continue
        title = " ".join(_text(t.group(1)))
        badge = " ".join(_text(BADGE.search(body).group(1))) if BADGE.search(body) else ""
        company = (q.get("company") or [""])[0] or COMPANY.get(badge, f"토스{badge}" if badge else "토스")
        tags = TAGS.search(body)
        out.append(Job(
            source="toss", source_id=jid, company=company, title=title,
            url=f"{BASE}/career/job-detail?job_id={jid}",
            category=", ".join(x.strip() for x in html.unescape(re.sub(r"<[^>]+>", "", tags.group(1))).split("·")
                               if x.strip()) if tags else category,
            company_tier="unicorn", logo=LOGO,
        ))
    return out


# 한 회사(토스 계열)만 나오는 소스라 CI는 토스 사이트의 앱 아이콘으로 고정 (사용자 2026-12-31)
LOGO = "https://static.toss.im/tds/favicon/favicon-196x196.png"


def categories(s) -> list[str]:
    r = s.get(SITEMAP, timeout=30)
    r.raise_for_status()
    cats = re.findall(r"job_category=([a-z-]+)</loc>", r.text)
    return [c for c in dict.fromkeys(cats) if c not in SKIP]


def fetch() -> list[Job]:
    s = session(BASE + "/career")
    out: dict[str, Job] = {}
    for cat in categories(s):
        r = s.get(f"{BASE}/career/jobs?job_category={cat}", timeout=30)
        r.raise_for_status()
        for j in parse(r.text, cat):
            out.setdefault(j.source_id, j)
        pause()
    return list(out.values())
