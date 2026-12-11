"""한국벤처캐피탈협회(KVCA) 채용 게시판: VC firms post 투자심사역·인턴 openings here.

The board is plain server-rendered HTML (10 rows a page). The list has number, 구분, title
(link to listbody.html?...&po_no=ID), views and date. The detail page has labelled fields
(채용구분, 채용마감일, 모집인원, 작성자 = company) and the body, which usually carries the
application email. Most posts are 경력 roles, so only titles naming 인턴 / 신입 / RA are kept,
and only those get a detail request. No logos on this board.
"""
from __future__ import annotations

import html
import re
from urllib.parse import urljoin

from ..models import Job
from .http import pause, session

BASE = "https://www.kvca.or.kr/Program/user_board/"
LIST = BASE + "list.html?a_gb=board&a_cd=7&a_item=0&sm=3_2&page={page}"
DETAIL = BASE + "listbody.html?a_gb=board&a_cd=7&a_item=0&sm=3_2&type=R&po_no={id}"
WANT = re.compile(r"인턴|신입|\bRA\b|리서치\s*어시스턴트|Intern", re.I)
ROW = re.compile(r"<tr[^>]*>(.*?)</tr>", re.S | re.I)
LINK = re.compile(r'<a[^>]+href="([^"]*po_no=(\d+)[^"]*)"[^>]*>(.*?)</a>', re.S | re.I)
DATE = re.compile(r"(20\d\d)[-.](\d\d)[-.](\d\d)")
TAG = re.compile(r"<[^>]+>")


def text(fragment: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(TAG.sub(" ", fragment))).strip()


def company_from_title(title: str) -> str:
    m = re.match(r"\s*\[([^\]]+)\]", title) or re.match(r"\s*(\S+?(?:\(주\)|㈜|주식회사)|\(주\)\S+|㈜\S+)", title)
    return (m.group(1) if m else title.split()[0]).strip() if title else ""


def field(page: str, label: str) -> str:
    """Value after a label like '채용마감일' in the detail page text."""
    m = re.search(label + r"\s*:?\s*(.{0,60})", page)
    return m.group(1).strip() if m else ""


SUFFIX = re.compile(r"\s*(\(주\)|\(유\)|㈜|주식회사|유한회사)\s*")


def clean_company(name: str) -> str:
    return SUFFIX.sub("", name).strip()


def fetch(pages: int = 2) -> list[Job]:
    s = session(LIST.format(page=1))
    out: dict[str, Job] = {}
    for page in range(1, pages + 1):
        r = s.get(LIST.format(page=page), timeout=30)
        r.raise_for_status()
        r.encoding = r.encoding or "utf-8"
        for row in ROW.findall(r.text):
            m = LINK.search(row)
            if not m:
                continue
            href, pid, raw_title = m.groups()
            title = text(raw_title)
            if not WANT.search(title) or pid in out:
                continue
            d = DATE.search(text(row))
            pause()
            body = s.get(DETAIL.format(id=pid), timeout=30)
            body.encoding = body.encoding or "utf-8"
            page_text = text(body.text)
            dl = DATE.search(field(page_text, "채용마감일"))
            company = clean_company(field(page_text, "작성자").split(" ")[0] or company_from_title(title))
            kind = field(page_text, "채용구분").split(" ")[0]
            opened = "-".join(d.groups()) if d else ""
            deadline = "-".join(dl.groups()) if dl else ""
            if opened and deadline and deadline < opened:   # stale form value (e.g. 채용시까지 posts): no deadline
                deadline = ""
            out[pid] = Job(
                source="kvca", source_id=pid, company=company, title=title,
                url=urljoin(BASE, html.unescape(href)) if href else DETAIL.format(id=pid),
                deadline=deadline, opened=opened,
                company_tier="vc",
                career=["인턴"] if "인턴" in title else (["신입"] if "신입" in title else []),
                category="투자/VC" + (f" · {kind}" if kind else ""),
                extra={"tasks": page_text[:400]},
            )
        pause()
    return list(out.values())
