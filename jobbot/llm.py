"""Claude calls: (1) evaluate a posting and extract its apply instructions,
(2) tailor the resume and write the application email."""
from __future__ import annotations

import datetime as dt
import json
import re
from typing import Literal

import anthropic
import yaml
from pydantic import BaseModel, Field

from .resume import PRIVATE

_client: anthropic.Anthropic | None = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic()
    return _client


def _call(model: str, effort: str, system: str, user: str, schema: type[BaseModel]) -> BaseModel:
    # Server-side fallback: if a safety classifier declines, the API retries on a
    # suitable model inside the same call.
    resp = client().beta.messages.parse(
        model=model,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        thinking={"type": "adaptive"},
        output_config={"effort": effort},
        system=system,
        messages=[{"role": "user", "content": user}],
        output_format=schema,
    )
    if resp.stop_reason == "refusal" or resp.parsed_output is None:
        raise RuntimeError(f"LLM returned no structured output (stop_reason={resp.stop_reason})")
    return resp.parsed_output


# ---------- 1. evaluate ----------

class Evaluation(BaseModel):
    is_job_posting: bool = Field(description="False for notices/campaigns/ads that are not a position")
    company: str
    role_title: str
    role_tag: str = Field(description="Short tag for file/subject names, e.g. ACT, SR, RA, 인턴")
    work_period: str = Field(description="As stated in the posting, or '' if not stated")
    deadline: str = Field(description="As stated (e.g. 2026-11-20, ASAP), or ''")
    fit_score: int = Field(description="0-100. How well the candidate fits and would plausibly pass screening")
    fit_reasons: list[str] = Field(description="2-4 short Korean bullets explaining the score")
    blockers: list[str] = Field(description="Hard requirements the candidate clearly fails (Korean). Empty if none")
    apply_via_email: bool
    to: list[str] = Field(description="Recipient emails for the application, exactly as the posting says")
    cc: list[str]
    subject: str = Field(description="Final email subject, filled in with the candidate's details, following the posting's required format exactly. If none is given, a sensible default")
    attachment_filename: str = Field(description="Final resume filename including .pdf, if the posting dictates one, filled in; else ''")
    resume_language: Literal["en", "ko"] = Field(description="Resume language the posting asks for; 'en' if it says English or either")
    email_language: Literal["en", "ko"]
    required_body_items: list[str] = Field(description="Every item the posting says must appear in the email body")
    missing_info: list[str] = Field(description="Things the posting requires that are NOT in the candidate profile or attachable documents (Korean). Empty if nothing missing")
    other_instructions: str = Field(description="Any other application instruction worth showing the candidate (Korean), or ''")
    resume_position: str = Field(default="", description="Position to state inside the resume header, only when the posting asks the resume to name the role applied for (e.g. 'RA', '프로젝트 참여형 RA'); else ''")
    start_date: str = Field(default="", description="Latest start date the posting accepts, YYYY-MM-DD; '' if not stated or negotiable")
    start_negotiable: bool = Field(default=False, description="True if the posting says the start date can be adjusted")
    requires_essay: bool = Field(default=False, description="True if the application requires a separately written essay, cover letter, 자기소개서 or answers to essay questions beyond the resume and a short email")


EVAL_SYSTEM = """You screen job postings for one candidate and extract exact application instructions.

The postings come from a Korean consulting-intern board. A cafe post usually links to an
insightbay (아이컨 하이포) page; when present, that page's text is the authority on how to apply,
and the '지원하기' button email is the primary recipient.

Rules:
- Copy recipient addresses, CC addresses, subject formats and filename formats exactly.
  Fill placeholders (이름, 학교, 전공, 근무가능 일시 ...) with the candidate's real details.
- The candidate can work full-time only from profile availability.start (2026-12-11); any duration
  after that. For "근무가능 일시/기간" use the posting's work period, but never starting before
  2026-12-11. Use the date format of the posting's example.
- Set start_date to the latest acceptable start the posting allows (YYYY-MM-DD): e.g. a fixed period
  starting 11/23 -> that date; 'ASAP' or '긴급' -> today; not stated or '협의' -> ''. Set
  start_negotiable=true when the posting says the start date can be adjusted (협의 가능, 조정 가능).
- For school and major in names and filenames, use the short forms given in the profile.
- Score fit honestly. A hard requirement the candidate fails (language, nationality, degree level,
  location they cannot work at, required experience they lack) goes in blockers and caps the score at 30.
- Never invent facts about the candidate. If the posting needs information or documents the profile
  does not contain, list them in missing_info.
- If the posting asks the resume itself to state the position (지원 분야 명기), set resume_position
  to the role, using the posting's wording; the bot prints it in the resume header. Do not list
  that requirement in missing_info.
- Set requires_essay=true when the posting asks for a separate essay, cover letter (자기소개서,
  지원동기서, 에세이) or written answers to questions. A short line of motivation in the email
  body, a transcript or a portfolio does not count. The candidate skips these postings."""


def evaluate(posting_text: str, subject: str, profile: dict, today: dt.date, model: str, effort: str) -> Evaluation:
    user = (
        f"Today: {today.isoformat()}\n\n"
        f"<candidate_profile>\n{yaml.safe_dump(profile, allow_unicode=True, sort_keys=False)}</candidate_profile>\n\n"
        f"<posting title=\"{subject}\">\n{posting_text}\n</posting>"
    )
    return _call(model, effort, EVAL_SYSTEM, user, Evaluation)  # type: ignore[return-value]


# ---------- 2. tailor resume + write email ----------

class TailoredEntry(BaseModel):
    entry_id: str
    bullets: list[str]


class TailoredSection(BaseModel):
    section_id: str
    entries: list[TailoredEntry]


class Application(BaseModel):
    sections: list[TailoredSection] = Field(description="Full resume in display order")
    email_body: str = Field(description="Plain-text email body, signature included")
    tailoring_notes: str = Field(description="1-2 Korean sentences: what was emphasized and why")


TAILOR_SYSTEM = """You tailor a one-page consulting-firm resume and write a short application email.

Resume rules (consulting style: one page, results-first bullets, action verbs, numbers):
- Use ONLY facts in the master resume. You may reorder sections and entries, drop weaker bullets
  or whole project/experience entries, and tighten or reword bullets to foreground what this
  posting values. Never add a number, tool, award or claim that is not in the master.
- Keep sections 'education', 'leadership' and 'additional' (education first, additional last).
  Keep leadership entries with empty bullets. Keep each entry_id exactly as in the master.
- Write in the requested resume language, matching the master's tone for that language
  (English: past-tense action verbs; Korean: 개조식, 명사형 종결 such as 도출/설계/수상, one point
  per bullet, never two sentences joined by a period, no trailing period, like the master's ko text).
- Korean must read like a Korean student wrote it, not a translation or an AI:
  no chains of nouns joined by '·' (write 'A와 B', 'A, B'), no repeated '기반', no stacked
  noun phrases like '...별 ...화 ... 도출'. In the email, plain polite sentences; avoid stock
  phrases such as '기여할 수 있습니다', '역량을 발휘', '시너지', '열정'.
- English: one achievement per bullet, strong past-tense verb first, plain words. Avoid
  'leveraged', 'spearheaded', 'cutting-edge', 'robust', 'seamless', 'passionate', 'production-ready'
  and semicolon chains of unrelated results.
- It must still fit one page: do not make bullets longer than the master's on average.

Email rules:
- Requested email language. Short and professional: greeting, one line on who the candidate is,
  every required body item as a clear list (label: value), 2-3 sentences on fit drawn from the
  resume, attachment mention, sign-off with name, phone and email.
- Never invent facts. If a required item is unknown, write "[확인 필요]" so a human catches it."""


def tailor(master_lang: dict, ev: Evaluation, posting_text: str, profile: dict, model: str, effort: str) -> Application:
    user = (
        f"<resume_language>{ev.resume_language}</resume_language>\n"
        f"<email_language>{ev.email_language}</email_language>\n"
        f"<required_body_items>{json.dumps(ev.required_body_items, ensure_ascii=False)}</required_body_items>\n\n"
        f"<candidate_profile>\n{yaml.safe_dump(profile, allow_unicode=True, sort_keys=False)}</candidate_profile>\n\n"
        f"<master_resume>\n{yaml.safe_dump(master_lang, allow_unicode=True, sort_keys=False)}</master_resume>\n\n"
        f"<posting>\n{posting_text}\n</posting>"
    )
    return _call(model, effort, TAILOR_SYSTEM, user, Application)  # type: ignore[return-value]


# ---------- guardrails ----------

_NUM = re.compile(r"\d[\d,.]*")


def _numbers(text: str) -> set[str]:
    return {n.rstrip(".,").replace(",", "") for n in _NUM.findall(text)}


def build_resume(master_lang: dict, app: Application) -> tuple[dict, list[str]]:
    """Merge the tailored bullets into the master structure. Returns (resume, problems).

    Problems (unknown ids, numbers not in the master, missing required sections)
    mean the caller should fall back to the master resume.
    """
    problems: list[str] = []
    master_text = yaml.safe_dump(master_lang, allow_unicode=True)
    allowed = _numbers(master_text) | {str(dt.date.today().year)}
    msec = {s["id"]: s for s in master_lang["sections"]}
    out_sections = []
    for ts in app.sections:
        ms = msec.get(ts.section_id)
        if not ms:
            problems.append(f"unknown section {ts.section_id}")
            continue
        ment = {e["id"]: e for e in ms["entries"]}
        entries = []
        for te in ts.entries:
            me = ment.get(te.entry_id)
            if not me:
                problems.append(f"unknown entry {te.entry_id}")
                continue
            for b in te.bullets:
                extra = _numbers(b) - allowed
                if extra:
                    problems.append(f"new numbers {sorted(extra)} in: {b[:60]}")
            entries.append({**me, "bullets": te.bullets if ts.section_id != "additional" else me["bullets"]})
        out_sections.append({"id": ms["id"], "title": ms["title"], "entries": entries})
    ids = [s["id"] for s in out_sections]
    for req in ("education", "additional"):
        if req not in ids:
            problems.append(f"missing section {req}")
    resume = {**master_lang, "sections": out_sections}
    return resume, problems


def load_profile() -> dict:
    return yaml.safe_load((PRIVATE / "profile.yaml").read_text(encoding="utf-8"))
