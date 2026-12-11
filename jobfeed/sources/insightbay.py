"""인사이트베이 (아이컨 하이포): consulting and finance RA / intern posts. Reuses jobbot's list parser."""
from __future__ import annotations

from jobbot import crawler

from ..models import Job


def fetch(pages: int = 3) -> list[Job]:
    out = []
    for p in crawler.fetch_insightbay_list(pages):
        pid = p.article_id.removeprefix("ib")
        out.append(Job(
            source="insightbay", source_id=pid, company=p.company,
            title=p.subject.split(" (#")[0], url=p.url,
            deadline=p.deadline, company_tier="consulting", career=["인턴/RA"], logo=p.logo,
        ))
    return out
