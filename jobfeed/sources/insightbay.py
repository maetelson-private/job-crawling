"""인사이트베이 (아이컨 하이포): consulting and finance RA / intern posts. Reuses jobbot's list parser."""
from __future__ import annotations

import re

from jobbot import crawler

from ..models import Job


# Recruiters (헤드헌터, the board itself) register posts under their own name; the firm that is
# hiring is in the title, e.g. "[Kearney Korea] Digital RA".
BRACKET = re.compile(r"^\s*\[([^\]]+)\]")
AGENTS = ("인사이트베이", "비하베스트", "헤드헌", "서치펌")


def hiring_company(registered: str, title: str) -> str:
    m = BRACKET.match(title)
    if m and (not registered or any(a in registered for a in AGENTS)):
        return m.group(1).strip()
    return registered


def fetch(pages: int = 3) -> list[Job]:
    out = []
    for p in crawler.fetch_insightbay_list(pages):
        pid = p.article_id.removeprefix("ib")
        company = hiring_company(p.company, p.subject)
        out.append(Job(
            source="insightbay", source_id=pid, company=company,
            title=p.subject.split(" (#")[0], url=p.url,
            deadline=p.deadline, company_tier="consulting", career=["인턴/RA"], logo=p.logo if company == p.company else "",
        ))
    return out
