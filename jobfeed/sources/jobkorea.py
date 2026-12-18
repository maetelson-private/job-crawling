"""잡코리아 대기업 공채 모아보기 (/Starter). Server-rendered list, about 40 per page.
robots.txt allows it for ordinary crawlers (it blocks only /login, /User, /Corp and the like).
No company size on the list: the rules match big_names and Haiku labels the rest, like linkareer."""
from __future__ import annotations

import html
import re

from ..models import Job
from .http import pause, session

LIST = ("https://www.jobkorea.co.kr/Starter?JoinPossible_Stat=0&ProfileJoinPossible_Stat=0&schOrderBy=0"
        "&LinkGubun=0&LinkNo=0&schType=0&schGid=0&Page={page}")
ITEM = re.compile(r'<li class="AgiCntnts"(.*?)</li>\s*(?=<li class="AgiCntnts"|</ul>)', re.S)
BRAZE = re.compile(r'data-brazeinfo="([^"]*)"')
SPANS = re.compile(r"<span>([^<]*)</span>")


def _block(item: str, cls: str) -> str:
    m = re.search(rf'<div class="{cls}">(.*?)</div>', item, re.S)
    return m.group(1) if m else ""


def parse(text: str) -> list[Job]:
    out = []
    for m in ITEM.finditer(text):
        item = m.group(1)
        b = BRAZE.search(item)
        if not b:
            continue
        # title | 공고 번호 | 지원 번호 | 시작일 | 마감일 | 회사 | 회사 번호
        f = html.unescape(b.group(1)).split("|")
        if len(f) < 6:
            continue
        title, gno, _, start, end, company = (x.strip() for x in f[:6])
        company = re.sub(r"^(㈜|\(주\)|주식회사)\s*|\s*(㈜|\(주\)|주식회사)$", "", company)
        desc = _block(item, "sDesc")
        career = re.findall(r"<strong>([^<]*)</strong>", desc)
        spans = [html.unescape(s).strip() for s in SPANS.findall(desc)]
        out.append(Job(
            source="jobkorea", source_id=gno, company=company, title=title,
            url=f"https://www.jobkorea.co.kr/Recruit/GI_Read/{gno}",
            deadline=end if re.fullmatch(r"\d{4}-\d{2}-\d{2}", end) else "",
            opened=start if re.fullmatch(r"\d{4}-\d{2}-\d{2}", start) else "",
            career=[c.strip() for c in re.split(r"[·/]", html.unescape("/".join(career))) if c.strip()],
            category=", ".join(html.unescape(s).strip() for s in SPANS.findall(_block(item, "sTit"))),
            location=spans[-1] if spans else "",
        ))
    return out


def _get(s, url: str, tries: int = 3):
    """잡코리아 sometimes doesn't answer GitHub's runners (connect timeout on 2026-12-19): try again."""
    import time
    import requests
    for i in range(tries):
        try:
            r = s.get(url, timeout=30)
            r.raise_for_status()
            return r
        except (requests.ConnectionError, requests.Timeout):
            if i == tries - 1:
                raise
            time.sleep(20 * (i + 1))


def fetch(max_pages: int = 10) -> list[Job]:
    s = session("https://www.jobkorea.co.kr/starter/")
    out: dict[str, Job] = {}
    for page in range(1, max_pages + 1):
        r = _get(s, LIST.format(page=page))
        got = parse(r.text)
        if not got:
            break
        new = [j for j in got if j.source_id not in out]
        out.update({j.source_id: j for j in got})
        if not new or f'data-page="{page + 1}"' not in r.text:
            break
        pause()
    return list(out.values())
