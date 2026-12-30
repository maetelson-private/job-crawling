"""Big 3·4 회사 채용 페이지 (사용자 2026-12-31 요청). Each checked against its robots.txt:
- EY한영 (eycareers-kr.recruiter.co.kr): robots allows /. The list comes from an API that needs a token,
  so this reads the site's own sitemap (/app/seo/sitemap.xml, one URL per open posting) and each
  posting page's <title>.
- 삼일PwC (pwc.com/kr/ko/career/experienced.html, PC에서만 수집: Actions에는 403): a static table (title, 부문, 구분, 마감일, 상세 링크).
- 삼정KPMG (kpmg.com/kr/ko/careers/recruit_by-function.html): accordion items, one per posting, with
  "접수기간: ~YYYY-MM-DD" inside.
- BCG (careers.bcg.com search for Seoul): the result page embeds its jobs as JSON (Phenom).
Not used: 딜로이트 join.deloitte.co.kr (robots.txt: Disallow / for all), McKinsey and Bain (only global
standing roles such as Associate or Senior Manager; their Seoul intern and RA calls come through 인사이트베이)."""
from __future__ import annotations

import datetime as dt
import html
import json
import re

from ..models import Job
from .http import pause, session

# 소스 하나에 회사 하나라 CI는 각 회사 사이트의 아이콘으로 고정 (사용자 2026-12-31)
LOGOS = {
    "ey": "https://infra1-static.recruiter.co.kr/builder/2026/04/23/509a5873-c85a-490f-ba05-1b3424bf0d7d.png",
    "pwc": "https://www.pwc.com/content/pwc/script/network/apple-touch-icon.png",
    "kpmg": "https://kpmg.com/etc.clientlibs/kpmg/clientlibs/clientlib-site/resources/images/favicons/favicon-96x96.svg",
    "bcg": "https://cdn.phenompeople.com/CareerConnectResources/pp/BCG1US/en_global/desktop/assets/images/h/apple-touch-icon.png",
}
TAG = re.compile(r"<[^>]+>")


def _clean(s: str) -> str:
    return " ".join(html.unescape(TAG.sub(" ", s)).split())


def _career(title: str, grade: str = "") -> list[str]:
    t = f"{title} {grade}"
    out = []
    if "인턴" in t or re.search(r"\bintern", t, re.I):
        out.append("인턴")
    if "신입" in t:
        out.append("신입")
    if "계약직" in t:
        out.append("계약직")
    if ("경력" in t or re.search(r"experienced", t, re.I)) and not out:
        out.append("경력")
    return out


# ---------- EY한영 ----------
EY = "https://eycareers-kr.recruiter.co.kr"


def ey(max_jobs: int = 80) -> list[Job]:
    s = session(EY + "/career/career")
    r = s.get(EY + "/app/seo/sitemap.xml", timeout=30)
    r.raise_for_status()
    ids = re.findall(r"/career/jobs/(\d+)</loc>", r.text)
    out = []
    for jid in ids[:max_jobs]:
        p = s.get(f"{EY}/career/jobs/{jid}", timeout=30)
        if p.status_code != 200:
            continue
        m = re.search(r"<title>([^<]*)</title>", p.text)
        title = html.unescape(m.group(1)).split("|", 1)[-1].strip() if m else ""
        if title:
            out.append(Job(source="ey", source_id=jid, company="EY한영", title=title,
                           url=f"{EY}/career/jobs/{jid}", company_tier="big", career=_career(title)))
        pause()
    return out


# ---------- 삼일PwC ----------
PWC = "https://www.pwc.com"
PWC_LIST = PWC + "/kr/ko/career/experienced.html"
ROW = re.compile(r"<tr>(.*?)</tr>", re.S)
TD = re.compile(r"<td[^>]*>(.*?)</td>", re.S)


def _kdate(s: str) -> str:
    m = re.search(r"(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일", s)
    return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}" if m else ""


def parse_pwc(text: str) -> list[Job]:
    out = []
    for row in ROW.findall(text):
        cells = TD.findall(row)
        if len(cells) < 4:
            continue
        a = re.search(r'href="([^"]+)"[^>]*>(.*?)</a>', cells[0], re.S)
        if not a:
            continue
        href, title = a.group(1), _clean(a.group(2))
        sid = re.sub(r"\W+", "-", href.rsplit("/", 1)[-1].replace(".html", "")).strip("-")
        grade, due = _clean(cells[2]), _clean(cells[3])
        out.append(Job(source="pwc", source_id=sid, company="삼일PwC", title=title,
                       url=href if href.startswith("http") else PWC + href, deadline=_kdate(due),
                       company_tier="big", career=_career(title, grade), category=_clean(cells[1])))
    return out


def pwc() -> list[Job]:
    r = session(PWC + "/kr/ko/career.html").get(PWC_LIST, timeout=30)
    r.raise_for_status()
    return parse_pwc(r.text)


# ---------- 삼정KPMG ----------
KPMG_LIST = "https://kpmg.com/kr/ko/careers/recruit_by-function.html"
ITEM = re.compile(r'<div class="cmp-accordion__item"[^>]*id="([^"]+)"')


def parse_kpmg(text: str) -> list[Job]:
    out = []
    starts = [(m.start(), m.group(1)) for m in ITEM.finditer(text)]
    for i, (pos, iid) in enumerate(starts):
        block = text[pos: starts[i + 1][0] if i + 1 < len(starts) else len(text)]
        t = re.search(r'<span class="cmp-accordion__title">(.*?)</span>', block, re.S)
        if not t:
            continue
        title = _clean(t.group(1))
        body = _clean(block)
        d = re.search(r"접수\s*기간\s*:?\s*~?\s*(\d{4})[-.](\d{1,2})[-.](\d{1,2})", body)
        out.append(Job(source="kpmg", source_id=iid.rsplit("-", 1)[-1], company="삼정KPMG", title=title,
                       url=f"{KPMG_LIST}#{iid}",
                       deadline=f"{d.group(1)}-{int(d.group(2)):02d}-{int(d.group(3)):02d}" if d else "",
                       company_tier="big", career=_career(title)))
    return out


def kpmg() -> list[Job]:
    r = session("https://kpmg.com/kr/ko/careers.html").get(KPMG_LIST, timeout=30)
    r.raise_for_status()
    return parse_kpmg(r.text)


# ---------- BCG ----------
BCG = "https://careers.bcg.com/global/en/search-results?keywords=Seoul"


def parse_bcg(text: str) -> list[Job]:
    i = text.find('"eagerLoadRefineSearch":')
    if i < 0:
        return []
    data, _ = json.JSONDecoder().raw_decode(text, i + len('"eagerLoadRefineSearch":'))
    out = []
    for j in (data.get("data") or {}).get("jobs") or []:
        if "korea" not in f"{j.get('country', '')} {j.get('location', '')}".lower() and j.get("city") != "Seoul":
            continue
        title = j.get("title") or ""
        sub = j.get("subCategory") or ""
        out.append(Job(source="bcg", source_id=str(j.get("jobId")), company="BCG", title=title,
                       url=f"https://careers.bcg.com/global/en/job/{j.get('jobId')}",
                       opened=(j.get("postedDate") or "")[:10], company_tier="foreign",
                       career=_career(f"{title} {sub}"), category=j.get("category") or ""))
    return out


def bcg() -> list[Job]:
    r = session("https://careers.bcg.com/global/en").get(BCG, timeout=30)
    r.raise_for_status()
    return parse_bcg(r.text)


def fetch_pwc() -> list[Job]:
    """PwC answers 403 to GitHub Actions, so the 공고함 app collects it on the PC (local_sources)."""
    out = pwc()
    for j in out:
        j.logo = j.logo or LOGOS["pwc"]
    return out


def fetch() -> list[Job]:
    """EY, KPMG, BCG; one site failing doesn't stop the others (its error is printed)."""
    out = []
    for name, fn in (("ey", ey), ("kpmg", kpmg), ("bcg", bcg)):
        try:
            got = fn()
            for j in got:
                j.logo = j.logo or LOGOS[name]
            print(f"bigfour {name}: {len(got)}")
            out += got
        except Exception as e:
            print(f"bigfour {name} failed: {type(e).__name__}: {e}"[:200])
        pause()
    return out
