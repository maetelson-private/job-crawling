"""공고함 rules in one place: statuses, the moves between them, 제출물 values and 준비 방식.
The screen never decides these itself: every posting the API returns carries `actions`, the moves
allowed from its status, and the screen only draws buttons for those."""
from __future__ import annotations

# one status per posting (PRD 기능명세 R4); NULL = not recommended
LABEL = {"rec": "추천", "saved": "지원 중", "prep": "지원 중", "draft": "초안 저장됨", "sent": "제출",
         "result": "결과", "pass": "패스", "expired": "마감", None: "추천 안 됨"}
RESULTS = ["서류 합격", "서류 탈락", "면접", "최종 합격", "최종 탈락"]
NEEDS = ["need_portfolio", "need_resume_ko", "need_resume_en", "need_essay"]
NEED_VALUES = ["필수", "선택", "불필요", "모름"]
BEFORE_SENT = {"rec", "saved", "prep", "draft", None}   # 마감 can still take these

# action → (statuses it may start from, status it leads to)
MOVES = {
    "apply":   ({"rec", None}, "prep"),      # O in the list / 지원하기 in the sheet → 지원 중
    "unapply": ({"prep"}, "rec"),
    "prepare": ({"rec", None}, "prep"),
    "drafted": ({"prep"}, "draft"),
    "sent":    ({"draft", "prep"}, "sent"),
    "unsent":  ({"sent"}, "draft"),
    "result":  ({"sent", "result"}, "result"),
    # one step back from each column: 지원 중 → 추천, 초안 → 지원 중, 제출 → 초안, 결과 → 제출
    "back":    ({"prep", "draft", "sent", "result"}, None),
    # 패스 from anywhere before 마감 (a 마감 posting is already out of the way)
    "pass":    ({None, "rec", "saved", "prep", "draft", "sent", "result"}, "pass"),
}
BACK = {"prep": "rec", "draft": "prep", "sent": "draft", "result": "sent"}


def target(action: str, status: str | None) -> str:
    """The status `action` leads to from `status`; ValueError when it isn't allowed."""
    if action not in MOVES:
        raise ValueError("모르는 동작이에요")
    allowed, to = MOVES[action]
    if status not in allowed:
        raise ValueError(f"'{LABEL.get(status, status)}' 상태에서는 할 수 없어요")
    return BACK[status] if action == "back" else to


def actions(status: str | None) -> list[str]:
    """Every action allowed from `status` (unpass only from 패스)."""
    out = [a for a, (allowed, _) in MOVES.items() if status in allowed]
    if status == "pass":
        out.append("unpass")
    return out


def prep_mode(needs: dict, apply_mode: str) -> str:
    """직접 when an essay is required or the posting takes applications on its own site,
    확인 필요 when any of the four is unknown, else 자동 (PRD R1 F1-4)."""
    if needs.get("need_essay") == "필수" or apply_mode == "site":
        return "직접"
    # an email posting that doesn't mention an essay wants the mail body as the cover note,
    # so 지원서 모름 doesn't block 자동 there
    unknown = [k for k in NEEDS if needs.get(k) == "모름" and not (k == "need_essay" and apply_mode == "email")]
    if unknown:
        return "확인 필요"
    return "자동"


def one_click(row: dict) -> bool:
    """원클릭 지원: a mail application whose files can all be prepared automatically."""
    return row.get("apply_mode") == "email" and row.get("prep_mode") == "자동"
