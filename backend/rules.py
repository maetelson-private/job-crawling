"""공고함 rules in one place: statuses, the moves between them, 제출물 values and 준비 방식.
The screen never decides these itself: every posting the API returns carries `actions`, the moves
allowed from its status, and the screen only draws buttons for those."""
from __future__ import annotations

# one status per posting (PRD 기능명세 R4); NULL = not recommended
LABEL = {"rec": "추천", "saved": "지원 중", "prep": "지원 중", "draft": "초안 확인", "sent": "제출",
         "result": "결과", "pass": "패스", "expired": "마감", None: "추천 안 됨"}
RESULTS = ["서류 합격", "서류 탈락", "면접", "최종 합격", "최종 탈락"]
NEEDS = ["need_portfolio", "need_resume_ko", "need_resume_en", "need_essay"]
NEED_VALUES = ["필수", "선택", "불필요", "모름"]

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


FOLLOW_UP_DAYS = 14   # 제출 뒤 이만큼 소식이 없으면 결과를 확인하라고 알려줌
DOC_NAME = {"need_portfolio": "포트폴리오", "need_resume_ko": "국문 이력서", "need_resume_en": "영문 이력서",
            "need_essay": "지원서"}


def next_step(row: dict, have: dict) -> str:
    """The one thing to do next on a posting she is applying to. `have`: need_* → is that file in 문서함."""
    st = row.get("status")
    if st == "prep":
        done = row.get("docs_done") or []
        if (row.get("days_left") or 0) < 0:
            return "제출했는지 확인하기"
        # 메일로 받는 공고는 지원서 언급이 없으면 메일 본문이 대신이라 묻지 않음 (prep_mode와 같은 규칙)
        if any(row.get(k) == "모름" and not (k == "need_essay" and row.get("apply_mode") == "email") for k in NEEDS):
            return "제출물 확인하기"
        for k in ("need_resume_ko", "need_resume_en", "need_portfolio"):
            if row.get(k) == "필수" and k not in done and not have.get(k):
                return f"{DOC_NAME[k]} 올리기"
        if row.get("need_essay") == "필수" and "need_essay" not in done:
            return "지원서 쓰기"
        return {"email": "메일 보내기", "site": "사이트에서 지원하기"}.get(row.get("apply_mode"), "지원하기")
    if st == "draft":
        return "초안 확인하고 제출하기"
    if st == "sent":
        return "결과 기다리는 중"
    if st == "result" and not row.get("next_at"):
        return {"면접": "면접 날짜 적기", "서류 합격": "다음 전형 날짜 적기"}.get(row.get("result"), "")
    return ""


def todo(row: dict) -> tuple[int, str] | None:
    """Why a posting needs her today, as (order, reason); None when it can wait."""
    st, left, nxt = row.get("status"), row.get("days_left"), row.get("next_left")
    if st not in ("prep", "draft", "sent", "result") or "탈락" in (row.get("result") or ""):
        return None
    due = st in ("prep", "draft") and left is not None and left <= 3
    # 마감과 일정이 겹치면 먼저 오는 쪽. 지난 일정이 급한 마감을 가리지 않게 함
    if nxt is not None and nxt <= 1 and not (due and (nxt < 0 or left <= nxt)):
        what = row.get("next_what") or "일정"
        return (nxt, f"지난 일정, {what}" if nxt < 0 else f"{'오늘' if nxt == 0 else '내일'} {what}")
    if due:
        if left < 0:
            return (-1, "마감이 지났어요. 제출했는지 확인해 주세요")
        return (left, f"{'오늘' if left == 0 else '내일' if left == 1 else f'{left}일 뒤'} 마감, {row['next_step']}")
    if st == "sent" and nxt is None and (row.get("sent_days") or 0) >= FOLLOW_UP_DAYS:
        return (9, f"제출한 지 {row['sent_days']}일, 결과 확인하기")
    return None
