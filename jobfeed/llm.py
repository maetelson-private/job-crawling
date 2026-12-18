"""Stage 3 (Haiku): classify postings from their list metadata.
Stage 4 (Sonnet): read the posting text and judge eligibility and fit against the profile."""
from __future__ import annotations

from typing import Literal

import anthropic
from pydantic import BaseModel, Field

from .models import Job

_client: anthropic.Anthropic | None = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic()
    return _client


# ---------- stage 3: classify (Haiku) ----------

RoleFamily = Literal["전략/기획", "사업개발", "컨설팅", "마케팅", "데이터/AI", "개발", "PM/서비스기획",
                     "투자/VC", "재무/회계", "인사/총무", "영업", "디자인", "연구/기술", "생산/품질", "기타"]


class Classified(BaseModel):
    key: str
    is_job: bool = Field(description="False for 교육, 공모전, 설명회, ads")
    role_family: RoleFamily
    track: Literal["전략기획", "VC", "PM", "개발", "디자인"] = Field(
        description="Which portfolio fits this posting best: 전략기획 (strategy, planning, consulting, business, "
                    "finance, sales, HR), VC (investment, VC, IB, research), PM (product/service planning, "
                    "marketing, growth, data analysis, AI/tech planning, technical PM: roles that need technical "
                    "knowledge but are not mainly writing code), 개발 (pure developer/engineer roles whose main "
                    "work is writing code or hardware R&D), 디자인 (UX/UI, product, BX/visual design)")
    entry_level_ok: bool = Field(description="True if a new graduate or student intern could apply")
    relevance: int = Field(description="1-5: how well the role matches the candidate's target roles")
    note: str = Field(description="One short Korean phrase: what the role is")
    company_type: Literal["big", "unicorn", "mid", "foreign", "public", "small", "unknown"] = Field(
        description="The hiring company: big = 대기업 or its affiliate (재벌 계열사, 상호출자제한 그룹, 대형 IT 플랫폼), "
                    "unicorn = Korean startup valued at US$1B+ now or in the past (토스, 당근, 무신사, 야놀자 ...), "
                    "mid = 중견기업, foreign = 외국계 (Korean office or subsidiary of a foreign company), "
                    "public = 공공기관·공기업, small = 중소기업 or small startup, unknown = you can't tell. "
                    "If tier= is given on the line, keep it; label only lines with tier=?")


class ClassifiedList(BaseModel):
    items: list[Classified]


CLASSIFY_SYSTEM = """You sort Korean job postings for one candidate. For each line, return one item with the same key.

Candidate's target roles (relevance 5 = best):
- 5: strategy/consulting RA or intern, 전략기획, 경영기획, 사업개발, 신사업, PM/서비스기획, 데이터 분석·AI 기획
- 4: 상품기획, 투자·VC·IB 리서치, AX/DX 컨설팅, 기술 PM, roles that use technical knowledge without being a developer
- 3: other office roles in business (영업기획, 재무기획)
- 2: roles needing other majors or licenses but still office work
- 1: 생산, 현장, 의료, pure 경력직, and roles the candidate does not want (2026-12-19): 마케팅 of any kind,
  디자인 of any kind, 인사/HR/채용/노무, pure developer or engineer roles (writing code is the main job)

entry_level_ok is False only when the line clearly requires prior work experience."""


def classify(jobs: list[Job], model: str, effort: str, batch: int) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for i in range(0, len(jobs), batch):
        chunk = jobs[i:i + batch]
        lines = "\n".join(f"key={j.key} :: {j.line()}"
                          + (f" | tasks={j.extra.get('tasks')[:120]}" if j.extra.get("tasks") else "")
                          for j in chunk)
        resp = client().messages.parse(
            model=model, max_tokens=8000,
            output_config={"effort": effort},
            system=CLASSIFY_SYSTEM,
            messages=[{"role": "user", "content": lines}],
            output_format=ClassifiedList,
        )
        if resp.stop_reason == "refusal" or resp.parsed_output is None:
            continue
        for it in resp.parsed_output.items:
            out[it.key] = it.model_dump()
    return out


# ---------- stage 4: judge (Sonnet) ----------

class Judgment(BaseModel):
    eligible: Literal["yes", "no", "unclear"] = Field(description="Can the candidate apply, given education, graduation date, work period and hard requirements")
    blockers: list[str] = Field(description="Requirements the candidate fails or cannot confirm (Korean). Empty if none")
    fit_score: int = Field(description="0-100: fit and plausible screening pass")
    fit_reasons: list[str] = Field(description="2-3 short Korean bullets, each tied to a concrete item in the profile")
    deadline: str = Field(description="Deadline as the posting states it (YYYY-MM-DD HH:MM, 채용시 마감, etc.), or ''")
    work_period: str = Field(description="Work period / start date as stated, or ''")
    how_to_apply: str = Field(description="One Korean line: where/how to apply and any required format (subject, filename, language)")
    apply_by_email: bool = Field(description="True if the posting says to apply by sending an email")
    apply_url: str = Field(description="Absolute URL of the application form or the company career page where the candidate applies, exactly as given in the posting or its links (add https:// if the posting omits it); '' if applying is by email only or no link is given")
    apply_to: list[str] = Field(description="Application email addresses exactly as written in the posting; empty if none")
    subject_format: str = Field(description="Required email subject format as written, or ''")
    filename_format: str = Field(description="Required attachment filename format as written, or ''")
    resume_language: Literal["en", "ko", "any"] = Field(description="Resume language the posting asks for")
    wants_portfolio: bool = Field(description="True if the posting asks for or welcomes a portfolio / work sample")
    needs_essay: bool = Field(description="True if applying needs a 자기소개서, essay answers or an application form with written questions; False if a resume (+ portfolio) is enough")


JUDGE_SYSTEM = """You screen one job posting for one candidate. Use only facts in the profile and the posting.
Never assume experience, numbers or certificates the profile does not state; if the posting needs one
and the profile is silent, list it in blockers as '확인 필요: ...'. Write Korean.

Candidate profile:
{profile}"""


def judge(job: Job, posting_text: str, profile: str, model: str, effort: str) -> dict:
    resp = client().beta.messages.parse(
        model=model, max_tokens=4000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": effort},
        system=JUDGE_SYSTEM.format(profile=profile),
        messages=[{"role": "user", "content": f"{job.line()}\nURL: {job.url}\n\n=== posting ===\n{posting_text}"}],
        output_format=Judgment,
    )
    if resp.stop_reason == "refusal" or resp.parsed_output is None:
        raise RuntimeError(f"no judgment (stop_reason={resp.stop_reason})")
    return resp.parsed_output.model_dump()
