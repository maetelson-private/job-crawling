"""Render a resume (master or tailored) to a one-page A4 PDF."""
from __future__ import annotations

import base64
import copy
import datetime as dt
import html
import re
from pathlib import Path

import yaml
from jinja2 import Environment, FileSystemLoader
from markupsafe import Markup
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent.parent
PRIVATE = ROOT / "private"

FONT_STEPS = {"en": [10.5, 10.2, 9.9, 9.6], "ko": [10.5, 10.2, 10, 9.7]}  # shrink until it fits on one page


def load_master() -> dict:
    return yaml.safe_load((PRIVATE / "resume_master.yaml").read_text(encoding="utf-8"))


def _md(text: str) -> Markup:
    """Escape, then allow **bold** only."""
    escaped = html.escape(text, quote=False)
    return Markup(re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escaped))


def _fill_dates(resume: dict, today: dt.date) -> dict:
    r = copy.deepcopy(resume)
    today_en = f"{today:%b} {today.day}, {today.year}"
    today_ko = f"{today.year}.{today.month:02d}.{today.day:02d}"
    for s in r["sections"]:
        for e in s["entries"]:
            e["bullets"] = [b.replace("{today_en}", today_en).replace("{today_ko}", today_ko) for b in e["bullets"]]
    return r


def _photo_data_uri() -> str | None:
    p = PRIVATE / "photo.jpg"
    if not p.exists():
        return None
    return "data:image/jpeg;base64," + base64.b64encode(p.read_bytes()).decode()


def render_html(resume: dict, lang: str, font_pt: float, today: dt.date | None = None) -> str:
    env = Environment(loader=FileSystemLoader(ROOT / "templates"), autoescape=True)
    env.filters["md"] = _md
    r = _fill_dates(resume, today or dt.date.today())
    sections = r["sections"]
    first = sections[0] if sections and sections[0]["id"] == "education" else None
    rest = sections[1:] if first else sections
    return env.get_template("resume.html.j2").render(
        r=r, lang=lang, font_pt=font_pt, photo=_photo_data_uri(),
        first_section=first, rest_sections=rest,
    )


def render_pdf(resume: dict, lang: str, out_path: Path, today: dt.date | None = None) -> dict:
    """Render to PDF, shrinking the font a little if needed to stay on one page.

    Returns {"pages": n, "font_pt": x}. pages > 1 means it still overflows at the
    smallest size and the caller should cut content.
    """
    from playwright.sync_api import sync_playwright

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        pages = 0
        for size in FONT_STEPS[lang]:
            page.set_content(render_html(resume, lang, size, today), wait_until="networkidle")
            page.evaluate("document.fonts.ready")
            page.pdf(path=str(out_path), format="A4", prefer_css_page_size=True, print_background=True)
            pages = len(PdfReader(str(out_path)).pages)
            if pages == 1:
                break
        browser.close()
    return {"pages": pages, "font_pt": size}


if __name__ == "__main__":
    master = load_master()
    for lang in ("en", "ko"):
        out = ROOT / "out" / f"master_{lang}.pdf"
        print(lang, render_pdf(master[lang], lang, out), out)
