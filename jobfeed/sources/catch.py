"""캐치 채용정보 list API (public, no login). Size=1 is 대기업, Size=4 공공기관.
robots.txt allows /api/v1.0/recruit/information/*; we never touch /Search or /Company."""
from __future__ import annotations

import datetime as dt

from ..models import KST, Job
from .http import pause, session

LIST = ("https://www.catch.co.kr/api/v1.0/recruit/information/getRecruitList"
        "?Keyword=&JobCode=&Sido=&Career=&JCode=&Size={size}&EduLevel=&WorkPosition=&CompID=&GroupCode="
        "&Sort=0&curpage={page}&pageSize=100&onRecruitYN=Y")
LOGO = "https://board.catch.co.kr/Upload/Job/Company/CI/"   # + CI, a file name such as 350257.jpg
SIZES = {"1": "big", "4": "public"}


def _date(s: str | None) -> str:
    if not s:
        return ""
    t = dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(KST)
    return t.strftime("%Y-%m-%d")


def fetch(sizes: list[str] | None = None, max_pages: int = 15) -> list[Job]:
    s = session("https://www.catch.co.kr/NCS/RecruitInformation")
    out: list[Job] = []
    for size in sizes or list(SIZES):
        for page in range(1, max_pages + 1):
            r = s.get(LIST.format(size=size, page=page), timeout=30)
            r.raise_for_status()
            rows = r.json().get("recruitData") or []
            for x in rows:
                career = [c for c in (x.get("CareerGubunCode") or "").split("/") if c]
                gubun = x.get("GubunCode") or ""
                if "인턴" in gubun:
                    career.append("인턴")
                tier = SIZES.get(size, "")
                if x.get("PopularCategory") == "외국계":
                    tier = "foreign"
                out.append(Job(
                    source="catch", source_id=str(x["RecruitID"]),
                    company=x.get("CompName", ""), title=x.get("RecruitTitle", ""),
                    url=f"https://www.catch.co.kr/NCS/RecruitInfoDetails/{x['RecruitID']}",
                    deadline="" if x.get("ApplyEndCode") else _date(x.get("ApplyEndDatetime")),
                    opened=_date(x.get("ApplyStartDatetime")),
                    company_tier=tier, career=career,
                    category=x.get("Depth") or "", location=x.get("WorkArea") or "",
                    logo=LOGO + x["CI"] if x.get("CI") else "",
                    extra={"employment": gubun, "tasks": x.get("AssignedTaskNameListString") or "",
                           "label": x.get("PopularCategory") or ""},
                ))
            if len(rows) < 100:
                break
            pause()
    return out
