"""Send, save as Gmail draft, or digest. Credentials come from env:
MAIL_ADDRESS, MAIL_APP_PASSWORD, optional DIGEST_TO (defaults to MAIL_ADDRESS)."""
from __future__ import annotations

import html
import imaplib
import os
import re
import smtplib
import ssl
import time
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from pathlib import Path


def _creds() -> tuple[str, str]:
    addr, pw = os.environ.get("MAIL_ADDRESS"), os.environ.get("MAIL_APP_PASSWORD")
    if not addr or not pw:
        raise RuntimeError("MAIL_ADDRESS / MAIL_APP_PASSWORD not set")
    return addr, pw.replace(" ", "")


def build_message(sender: str, to: list[str], cc: list[str], subject: str, body: str,
                  attachment: Path | None = None, filename: str | None = None) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = ", ".join(to)
    if cc:
        msg["Cc"] = ", ".join(cc)
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid()
    msg.set_content(body)
    if attachment:
        msg.add_attachment(attachment.read_bytes(), maintype="application", subtype="pdf",
                           filename=filename or attachment.name)
    return msg


def send(msg: EmailMessage, cfg: dict) -> None:
    addr, pw = _creds()
    with smtplib.SMTP_SSL(cfg["smtp_host"], cfg["smtp_port"], context=ssl.create_default_context()) as s:
        s.login(addr, pw)
        s.send_message(msg)


def save_draft(msg: EmailMessage, cfg: dict, starred: bool = False) -> None:
    addr, pw = _creds()
    with imaplib.IMAP4_SSL(cfg["imap_host"]) as m:
        m.login(addr, pw)
        drafts = None
        _, boxes = m.list()
        for raw in boxes or []:
            line = raw.decode(errors="replace")
            if "\\Drafts" in line:
                drafts = re.search(r'"([^"]+)"\s*$', line) or re.search(r"(\S+)\s*$", line)
                drafts = drafts.group(1) if drafts else None
                break
        if not drafts:
            raise RuntimeError("Drafts folder not found over IMAP")
        flags = "(\\Draft \\Flagged)" if starred else "\\Draft"  # \Flagged shows as a Gmail star
        m.append(f'"{drafts}"', flags, imaplib.Time2Internaldate(time.time()), msg.as_bytes())


def send_digest(rows: list[dict], cfg: dict, date_str: str) -> None:
    addr, _ = _creds()
    to = os.environ.get("DIGEST_TO") or addr
    order = {"sent": 0, "drafted": 1, "ready": 2, "manual": 3, "skipped": 4, "error": 5}
    rows = sorted(rows, key=lambda r: (order.get(r["action"], 9), -r.get("score", 0)))
    label = {"sent": "✅ 발송", "drafted": "⭐ 임시보관함", "ready": "📁 준비됨", "manual": "👀 직접 확인", "skipped": "⏭ 패스", "error": "⚠️ 오류"}
    trs = []
    for r in rows:
        trs.append(
            "<tr>"
            f"<td>{label.get(r['action'], r['action'])}</td>"
            f"<td>{r.get('score', '')}</td>"
            f"<td><a href=\"{html.escape(r['url'])}\">{html.escape(r['title'])}</a></td>"
            f"<td>{html.escape(r.get('note', ''))}</td>"
            "</tr>"
        )
    body = (
        f"<p>{date_str} 공고 {len(rows)}건 처리 결과</p>"
        "<table border=1 cellpadding=6 cellspacing=0 style='border-collapse:collapse;font-size:13px'>"
        "<tr><th>결과</th><th>점수</th><th>공고</th><th>메모</th></tr>" + "".join(trs) + "</table>"
        "<p>⭐ = 핏이 잘 맞아 Gmail 임시보관함에 별표를 달아 넣어둔 초안. 확인 후 보내기만 누르면 돼요.<br>"
        "📁 = 지원할 수는 있지만 핏이 덜 맞아 초안은 만들지 않은 공고. 원하면 out/ 폴더의 이력서와 email.txt로 직접 보내면 돼요.</p>"
    )
    msg = EmailMessage()
    msg["From"], msg["To"] = addr, to
    msg["Subject"] = f"[공고봇] {date_str} 결과: " + ", ".join(
        f"{label[k].split()[1]} {sum(r['action'] == k for r in rows)}"
        for k in ("sent", "drafted", "ready", "manual") if any(r["action"] == k for r in rows)
    ) or f"[공고봇] {date_str} 결과"
    msg.set_content("HTML 메일입니다.")
    msg.add_alternative(body, subtype="html")
    send(msg, cfg)
