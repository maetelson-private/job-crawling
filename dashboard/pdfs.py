"""Merge portfolio pieces into one PDF per role track."""
from __future__ import annotations

from pathlib import Path

from pypdf import PdfReader, PdfWriter

from . import store


def pieces_for(role: str, lib: dict) -> list[dict]:
    items = [p for p in lib["portfolio"] if p.get("common") or role in p.get("roles", [])]
    # common pieces first (cover, about), then role picks; each group by its order
    return sorted(items, key=lambda p: (0 if p.get("common") else 1, p.get("order", 0), p.get("title", "")))


def build_portfolio(role: str) -> tuple[Path, list[str]]:
    lib = store.library()
    items = pieces_for(role, lib)
    if not items:
        raise ValueError(f"'{role}' 포트폴리오에 넣을 파일이 없어요. 문서함에서 공통이나 {role} 태그를 단 파일을 올려주세요.")
    w = PdfWriter()
    for p in items:
        w.append(PdfReader(str(store.file_path(p["file"]))))
    store.OUT.mkdir(parents=True, exist_ok=True)
    out = store.OUT / f"portfolio_{role}.pdf"
    with out.open("wb") as f:
        w.write(f)
    return out, [p["title"] for p in items]
