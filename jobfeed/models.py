"""One posting, normalized across sources."""
from __future__ import annotations

import datetime as dt
from dataclasses import asdict, dataclass, field

KST = dt.timezone(dt.timedelta(hours=9))


@dataclass
class Job:
    source: str                 # jasoseol | catch | linkareer | insightbay | kvca | jobkorea | toss | ey | pwc | kpmg | bcg
    source_id: str
    company: str
    title: str
    url: str
    deadline: str = ""          # YYYY-MM-DD, '' if 채용시/상시
    opened: str = ""            # YYYY-MM-DD when known
    company_tier: str = ""      # big | public | foreign | consulting | vc | mid | startup | ''
    career: list[str] = field(default_factory=list)   # 신입 / 인턴 / 경력 / 경력무관 / 계약직 ...
    category: str = ""          # job category text from the source, if any
    location: str = ""
    logo: str = ""              # company logo (CI) image URL from the source, if any
    extra: dict = field(default_factory=dict)
    # filled by later stages
    llm: dict = field(default_factory=dict)

    @property
    def key(self) -> str:
        return f"{self.source}:{self.source_id}"

    def to_dict(self) -> dict:
        d = asdict(self)
        d["key"] = self.key
        return d

    def line(self) -> str:
        """Compact one-line description for the model."""
        parts = [f"[{self.source}] {self.company} | {self.title}",
                 f"tier={self.company_tier or '?'}", f"career={'/'.join(self.career) or '?'}"]
        if self.category:
            parts.append(f"category={self.category}")
        if self.deadline:
            parts.append(f"deadline={self.deadline}")
        return " | ".join(parts)
