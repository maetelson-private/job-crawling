"""Write an application email for one posting and save it to Gmail drafts."""
from __future__ import annotations

import os
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from pathlib import Path

from pydantic import BaseModel, Field

from . import store

PROFILE = store.ROOT / "private" / "feed_profile.md"


class Draft(BaseModel):
    to: list[str] = Field(description="Recipient addresses exactly as the posting gives them")
    cc: list[str]
    subject: str = Field(description="Subject filled in with the candidate's details, following the posting's required format exactly")
    body: str = Field(description="Email body in the posting's language. Short and polite. Covers every item the posting says must be in the body. Only facts from the profile; write [확인 필요] where a required fact is missing")
    resume_filename: str = Field(description="Attachment filename for the resume, following the posting's format if it gives one, ending in .pdf")
    portfolio_filename: str = Field(description="Attachment filename for the portfolio, ending in .pdf")
    needs_essay: bool = Field(description="True if the posting asks for a 자기소개서, essay answers, a cover letter with set questions, or an application form beyond resume/portfolio")
    todo: list[str] = Field(description="Short Korean items the candidate must still do by hand before sending (extra documents, facts marked [확인 필요], required fields). Empty if none")


SYSTEM = """You write a job application email for one candidate, for the candidate to review before sending.
Follow the posting's instructions on subject, filename, language and required body items exactly.
Use only facts from the profile. Never invent numbers, dates or experience; put [확인 필요] where a
required item is not in the profile. Sign with the candidate's name.

Candidate profile:
{profile}"""


def profile_text(track: str | None = None) -> str:
    """공통 + the posting's role notes from the 이력 tab; the older single profile as a fallback."""
    parts = []
    for role in ("공통", track):
        f = store.career_dir() / f"{role}.md" if role else None
        if f and f.exists() and f.read_text(encoding="utf-8").strip():
            parts.append(f"## {role} 이력\n" + f.read_text(encoding="utf-8"))
    if parts:
        return "\n\n".join(parts)
    return os.environ.get("FEED_PROFILE") or (PROFILE.read_text(encoding="utf-8") if PROFILE.exists() else "")


def prepare(job: dict, posting_text: str, attach_portfolio: bool) -> dict:
    jd = (job.get("llm") or {}).get("judge") or {}
    if not os.environ.get("ANTHROPIC_API_KEY"):
        to = jd.get("apply_to") or []
        name = os.environ.get("APPLICANT_NAME") or "[이름]"  # from .env, kept out of the public repo
        return {"to": to, "cc": [], "subject": jd.get("subject_format") or f"[지원] {job['title']} - {name}",
                "body": f"안녕하세요. {job['title']} 포지션에 지원합니다.\n이력서{'와 포트폴리오' if attach_portfolio else ''}를 첨부합니다.\n\n감사합니다.\n{name} 드림",
                "resume_filename": f"{name}_이력서.pdf", "portfolio_filename": f"{name}_포트폴리오.pdf",
                "needs_essay": False, "todo": ["제목·파일명 형식의 빈칸 채우기"],
                "note": "ANTHROPIC_API_KEY가 없어 기본 문안으로 채웠어요. 제목·파일명 형식의 빈칸(이름, 학교 등)은 직접 채워주세요."}
    import anthropic
    client = anthropic.Anthropic()
    user = (f"Company: {job['company']}\nPosting: {job['title']}\nURL: {job['url']}\n"
            f"Known apply info: to={jd.get('apply_to')}, subject_format={jd.get('subject_format')!r}, "
            f"filename_format={jd.get('filename_format')!r}, language={jd.get('resume_language')}\n"
            f"Attachments: resume{' + portfolio' if attach_portfolio else ''}\n\n=== posting ===\n{posting_text}")
    resp = client.beta.messages.parse(
        model=os.environ.get("DRAFT_MODEL", "claude-sonnet-5-5"), max_tokens=6000,
        betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        output_config={"effort": "medium"},
        system=SYSTEM.format(profile=profile_text(job.get("track")) or "(no profile file: write [확인 필요] for every personal fact)"),
        messages=[{"role": "user", "content": user}],
        output_format=Draft,
    )
    if resp.stop_reason == "refusal" or resp.parsed_output is None:
        raise RuntimeError(f"초안을 만들지 못했어요 (stop_reason={resp.stop_reason})")
    return resp.parsed_output.model_dump()


def save_draft(d: dict, attachments: list[tuple[Path, str]]) -> None:
    from jobbot import mailer
    import yaml
    cfg = yaml.safe_load((store.ROOT / "config.yaml").read_text(encoding="utf-8"))["sending"]
    addr, _ = mailer._creds()
    msg = EmailMessage()
    msg["From"] = addr
    msg["To"] = ", ".join(d["to"])
    if d.get("cc"):
        msg["Cc"] = ", ".join(d["cc"])
    msg["Subject"] = d["subject"]
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid()
    msg.set_content(d["body"])
    for path, name in attachments:
        msg.add_attachment(path.read_bytes(), maintype="application", subtype="pdf", filename=store.safe_name(name))
    mailer.save_draft(msg, cfg, starred=True)
