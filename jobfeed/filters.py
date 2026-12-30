"""Stage 2: rule filter. No model."""
from __future__ import annotations

import datetime as dt
import re

from .models import KST, Job


ALIASES = {"pwc": ["삼일", "PwC"], "kpmg": ["삼정", "KPMG"], "ey": ["한영", "EY"], "deloitte": ["안진", "딜로이트", "Deloitte"],
           "bcg": ["BCG", "보스턴컨설팅", "Boston Consulting"], "bain": ["베인", "Bain"], "mckinsey": ["맥킨지", "McKinsey"]}


def same_posting(company: str, title: str) -> tuple[str, str]:
    """Signature for one posting listed on two sites: Big 3·4 names folded together, title without a
    leading [회사] tag, spaces or punctuation."""
    co = re.sub(r"㈜|\(주\)|주식회사|\s", "", company or "")
    for canon, names in ALIASES.items():
        if any(n.lower() in co.lower() for n in names):
            co = canon
            break
    t = re.sub(r"^\s*(\[[^\]]*\]\s*)+", "", title or "")
    return co, re.sub(r"[\W_]+", "", t).lower()


def is_big(name: str, names: list[str]) -> bool:
    n = name.replace(" ", "").lower()
    return any(k.replace(" ", "").lower() in n for k in names)


def apply(jobs: list[Job], cfg: dict) -> tuple[list[Job], dict]:
    today = dt.datetime.now(KST).strftime("%Y-%m-%d")
    names = list(cfg.get("big_names") or [])
    unicorns = list(cfg.get("unicorn_names") or [])
    ask_llm = bool(cfg.get("llm_company_type"))
    # every company a sized source calls big this run counts as big for linkareer too
    learned = {j.company for j in jobs if j.company_tier == "big" and j.company}
    keep_tiers = set(cfg.get("keep_tiers") or [])
    exp_only = set(cfg.get("experienced_only") or [])
    bad = cfg.get("exclude_words") or []
    keep_names = list(cfg.get("always_keep") or [])
    any_size = list(cfg.get("keep_any_size") or [])
    keep_words = list(cfg.get("always_keep_words") or [])
    kept, dropped = [], {"tier": 0, "experienced": 0, "expired": 0, "words": 0, "duplicate": 0}
    seen_titles: set[tuple[str, str]] = set()
    for j in jobs:
        must = is_big(j.company, keep_names)   # Big 3·4
        if must or is_big(j.company, any_size):   # 투자 업계: any size
            j.company_tier = "consulting" if j.company_tier == "consulting" else "big"
        if not j.company_tier and (is_big(j.company, names) or j.company in learned):
            j.company_tier = "big"
        elif j.company_tier in ("", "mid") and is_big(j.company, names):
            j.company_tier = "big"
        if j.company_tier in ("", "startup", "mid") and is_big(j.company, unicorns):
            j.company_tier = "unicorn"
        # no size from the source: Haiku labels the company later (main.company_ok)
        if j.company_tier not in keep_tiers and not (ask_llm and j.company_tier == ""):
            dropped["tier"] += 1
            continue
        if j.career and set(j.career) <= exp_only:
            dropped["experienced"] += 1
            continue
        if j.deadline and j.deadline < today:
            dropped["expired"] += 1
            continue
        text = f"{j.title} {j.category}"
        if any(w in text for w in bad) and not (must and any(w in j.title for w in keep_words)):
            dropped["words"] += 1
            continue
        sig = same_posting(j.company, j.title)
        if sig in seen_titles:   # same posting listed on two sources
            dropped["duplicate"] += 1
            continue
        seen_titles.add(sig)
        kept.append(j)
    return kept, dropped


def company_ok(j: Job, cfg: dict, llm: dict | None = None) -> bool:
    """After stage 3. A posting with no tier from its source takes Haiku's company_type."""
    keep = set(cfg.get("keep_tiers") or [])
    if is_big(j.company, list(cfg.get("always_keep") or []) + list(cfg.get("keep_any_size") or [])):
        return True
    # named 대기업·유니콘 win over Haiku's label (it can call a unicorn 'mid' or 'unknown')
    if is_big(j.company, list(cfg.get("unicorn_names") or [])):
        j.company_tier = "unicorn"
    elif is_big(j.company, list(cfg.get("big_names") or [])):
        j.company_tier = "big"
    else:
        ct = ((llm if llm is not None else j.llm).get("classify") or {}).get("company_type")
        # 자소설 calls many 중견 big_business; Haiku's mid / small / public wins over the source's 'big'
        # unless the name is on our lists (사용자 패스 기록 2026-12-18: 35건이 이 경우, 남긴 공고는 0건)
        if j.company_tier == "big" and ct in set(cfg.get("llm_size_overrides") or []):
            j.company_tier = ct
    if j.company_tier:
        return j.company_tier in keep
    ct = ((llm if llm is not None else j.llm).get("classify") or {}).get("company_type")
    if ct:
        j.company_tier = ct
    return j.company_tier in keep


def role_ok(j: Job, cfg: dict, llm: dict | None = None) -> bool:
    """After stage 3. Haiku's track or role family on the excluded lists leaves the feed (개발·디자인·마케팅·인사,
    사용자 2026-12-19); Big 3·4 and 투자 always stay."""
    if is_big(j.company, list(cfg.get("always_keep") or [])):
        return True
    c = (llm if llm is not None else j.llm).get("classify") or {}
    return (c.get("track") not in set(cfg.get("exclude_tracks") or [])
            and c.get("role_family") not in set(cfg.get("exclude_role_families") or []))


def relevant(j: Job, cfg: dict, llm: dict | None = None) -> bool:
    """After stage 3. Haiku's relevance (1-5) below min_relevance leaves the feed; Big 3·4 and 투자 always stay.
    A posting Haiku hasn't classified yet stays."""
    if is_big(j.company, list(cfg.get("always_keep") or [])):
        return True
    rel = ((llm if llm is not None else j.llm).get("classify") or {}).get("relevance")
    return rel is None or rel >= int(cfg.get("min_relevance") or 0)
