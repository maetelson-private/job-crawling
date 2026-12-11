"""링커리어 채용 목록 (인턴, 신입). The list page is server-rendered; its __NEXT_DATA__
holds the Apollo cache with every Activity on the page. No company size, so the
pipeline tiers these by matching names against the big-company list."""
from __future__ import annotations

import datetime as dt
import json
import re

from ..models import KST, Job
from .http import pause, session

LIST = ("https://linkareer.com/list/{kind}?filterBy_activityTypeID=5&filterBy_jobTypes={jt}"
        "&filterBy_status=OPEN&orderBy_direction=DESC&orderBy_field=RECENT&page={page}")
KINDS = {"intern": "INTERN", "recruit": "NEW"}
JT = {"INTERN": "인턴", "NEW": "신입", "EXPERIENCED": "경력", "CONTRACT": "계약직"}
NEXT = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)


def fetch(pages: int = 3) -> list[Job]:
    s = session("https://linkareer.com/")
    out: dict[str, Job] = {}
    for kind, jt in KINDS.items():
        for page in range(1, pages + 1):
            r = s.get(LIST.format(kind=kind, jt=jt, page=page), timeout=30)
            r.raise_for_status()
            m = NEXT.search(r.text)
            if not m:
                break
            cache = json.loads(m.group(1))["props"]["pageProps"].get("__APOLLO_STATE__", {})
            for k, a in cache.items():
                if not k.startswith("Activity:") or a.get("type") != 5:
                    continue
                close = a.get("recruitCloseAt")
                deadline = (dt.datetime.fromtimestamp(close / 1000, KST).strftime("%Y-%m-%d")
                            if close and a.get("recruitType") != "ASAP" else "")
                ref = (a.get("logoImage") or a.get("thumbnailImage") or {}).get("__ref", "")
                logo = (cache.get(ref) or {}).get("url") or ""
                out[a["id"]] = Job(
                    source="linkareer", source_id=a["id"],
                    company=a.get("organizationName") or "", title=a.get("title") or "",
                    url=f"https://linkareer.com/activity/{a['id']}",
                    deadline=deadline,
                    career=[JT.get(t, t) for t in a.get("jobTypes") or []],
                    location=", ".join(x.get("name", "") for x in a.get("regions") or []),
                    logo=logo,
                )
            pause()
    return list(out.values())
