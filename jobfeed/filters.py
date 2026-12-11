"""Stage 2: rule filter. No model."""
from __future__ import annotations

import datetime as dt

from .models import KST, Job


def is_big(name: str, names: list[str]) -> bool:
    n = name.replace(" ", "").lower()
    return any(k.replace(" ", "").lower() in n for k in names)


def apply(jobs: list[Job], cfg: dict) -> tuple[list[Job], dict]:
    today = dt.datetime.now(KST).strftime("%Y-%m-%d")
    names = list(cfg.get("big_names") or [])
    # every company a sized source calls big this run counts as big for linkareer too
    learned = {j.company for j in jobs if j.company_tier == "big" and j.company}
    keep_tiers = set(cfg.get("keep_tiers") or [])
    exp_only = set(cfg.get("experienced_only") or [])
    bad = cfg.get("exclude_words") or []
    kept, dropped = [], {"tier": 0, "experienced": 0, "expired": 0, "words": 0, "duplicate": 0}
    seen_titles: set[tuple[str, str]] = set()
    for j in jobs:
        if not j.company_tier and (is_big(j.company, names) or j.company in learned):
            j.company_tier = "big"
        elif j.company_tier in ("", "mid") and is_big(j.company, names):
            j.company_tier = "big"
        if j.company_tier not in keep_tiers:
            dropped["tier"] += 1
            continue
        if j.career and set(j.career) <= exp_only:
            dropped["experienced"] += 1
            continue
        if j.deadline and j.deadline < today:
            dropped["expired"] += 1
            continue
        text = f"{j.title} {j.category}"
        if any(w in text for w in bad):
            dropped["words"] += 1
            continue
        sig = (j.company.replace(" ", ""), j.title.replace(" ", ""))
        if sig in seen_titles:   # same posting listed on two sources
            dropped["duplicate"] += 1
            continue
        seen_titles.add(sig)
        kept.append(j)
    return kept, dropped
