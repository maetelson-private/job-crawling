"""Merge portfolio pieces into one PDF per role track."""
from __future__ import annotations

from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject

from . import store


PAGE_WIDTH = 1920   # same as frontend/js/lib/pdf.js


def _is_back(p: dict) -> bool:
    return bool(p.get("common")) and p.get("pos") == "back"


def pieces_for(role: str, lib: dict) -> list[dict]:
    """The order shown in 문서함 (orderedPieces in frontend/js/pages/library.js): the order saved by dragging,
    with pieces uploaded later at the 맨 앞 / 맨 뒤 they were given."""
    items = sorted((p for p in lib["portfolio"] if p.get("common") or role in p.get("roles", [])),
                   key=lambda p: p.get("order", 0))
    by_id = {p["id"]: p for p in items}
    saved = (lib.get("order") or {}).get(role) or []
    kept = [by_id[i] for i in saved if i in by_id]
    added = [p for p in items if p["id"] not in saved]
    end = len(kept)
    while end and _is_back(kept[end - 1]):
        end -= 1
    return ([p for p in added if p.get("common") and not _is_back(p)] + kept[:end]
            + [p for p in added if not p.get("common")] + kept[end:] + [p for p in added if _is_back(p)])


def _fit_width(page) -> None:
    """Scale a landscape page to PAGE_WIDTH, so Figma and browser exports look the same size."""
    w, h = float(page.cropbox.width), float(page.cropbox.height)
    if page.rotation % 180:
        w, h = h, w
    if w <= h:
        return
    page.scale_by(PAGE_WIDTH / w)
    for name in ("mediabox", "cropbox", "bleedbox", "trimbox", "artbox"):   # whole-number sizes
        b = getattr(page, name)
        x, top = float(b.left), float(b.top)
        setattr(page, name, RectangleObject((x, top - round(float(b.height)), x + round(float(b.width)), top)))


def build_portfolio(role: str) -> tuple[Path, list[str]]:
    lib = store.library()
    items = pieces_for(role, lib)
    if not items:
        raise ValueError(f"'{role}' 포트폴리오에 넣을 파일이 없어요. 문서함에서 공통이나 {role} 태그를 단 파일을 올려주세요.")
    w = PdfWriter()
    for p in items:
        w.append(PdfReader(str(store.file_path(p["file"]))))
    for page in w.pages:
        _fit_width(page)
    store.OUT.mkdir(parents=True, exist_ok=True)
    out = store.OUT / f"portfolio_{role}.pdf"
    with out.open("wb") as f:
        w.write(f)
    return out, [p["title"] for p in items]
