"""자소설닷컴 채용달력. The calendar page loads its list from one JSON endpoint;
each company group carries business_size (big_business / middle_market / None)."""
from __future__ import annotations

import datetime as dt

from ..models import KST, Job
from .http import session

LIST = "https://jasoseol.com/employment/calendar_list.json"
# employments[].division, read off titles: 1 신입, 2 경력, 3 인턴, 4 계약직/상시, 5 신입·경력 혼합,
# 6 신입(공채), 7 교육·공모전 (not a job)
DIVISION = {1: "신입", 2: "경력", 3: "인턴", 4: "계약직", 5: "신입/경력", 6: "신입"}
TIER = {"big_business": "big", "middle_market": "mid"}


def fetch(days_back: int = 3, days_ahead: int = 60) -> list[Job]:
    now = dt.datetime.now(KST)
    body = {"start_time": (now - dt.timedelta(days=days_back)).strftime("%Y-%m-%dT00:00:00+09:00"),
            "end_time": (now + dt.timedelta(days=days_ahead)).strftime("%Y-%m-%dT00:00:00+09:00")}
    s = session("https://jasoseol.com/recruit")
    r = s.post(LIST, json=body, timeout=30)
    r.raise_for_status()
    out = []
    for e in r.json().get("employment", []):
        divs = sorted({x.get("division") for x in e.get("employments", []) if x.get("division")})
        if divs and all(d == 7 for d in divs):
            continue
        end = (e.get("end_time") or "")[:10]
        if end and end < now.strftime("%Y-%m-%d"):
            continue
        size = e.get("business_size") or (e.get("company_group") or {}).get("business_size")
        out.append(Job(
            source="jasoseol", source_id=str(e["id"]),
            company=e.get("name", ""), title=e.get("title", ""),
            url=f"https://jasoseol.com/recruit/{e['id']}",
            deadline=end, opened=(e.get("start_time") or "")[:10],
            company_tier=TIER.get(size or "", ""),
            career=[DIVISION[d] for d in divs if d in DIVISION],
            # employment.image_file_name is a full CloudFront URL; company_group's is a bare file name
            logo=e.get("image_file_name") if str(e.get("image_file_name") or "").startswith("http") else "",
        ))
    return out
