import { bindFilters, bindList, empty, filterBar, hero, pickRow, row, textMatch, trackMatch } from "../components/common.js";
import { $, $$, S, api, can, day } from "../lib/core.js";
import { stickFilters } from "../main.js";

// ---------- 추천 ----------
// 아직 정하지 않은 공고만 보여요. O를 누른 공고는 지원 탭으로 가고, 검색하면 지원한 공고도 같이 찾아요.
const rank = (j) => (["지원 가능", "확인 필요", "직접 추가"].includes(j.verdict) ? 0 : j.verdict === "미판정" ? 1 : 2);
const GROUP = ["", "아직 판정 전", "안 맞는 공고"];
let byKey = new Map();

export async function viewRec() {
  const jobs = await api("/api/jobs?view=all");
  byKey = new Map(jobs.map((j) => [j.key, j]));
  const gone = jobs.filter((j) => ["pass", "expired"].includes(j.status));
  const rest = jobs.filter((j) => !["pass", "expired"].includes(j.status));
  const order = (x, y) => rank(x) - rank(y) || (y.fit ?? -1) - (x.fit ?? -1) || (x.days_left ?? 999) - (y.days_left ?? 999);
  const live = rest.filter((j) => can(j, "apply")).sort(order), taken = rest.filter((j) => !can(j, "apply")).sort(order);
  const F = { all: () => true, new: (j) => j.is_new, soon: (j) => j.days_left != null && j.days_left >= 0 && j.days_left <= 3, gone: () => true };
  if (!F[S.filter]) S.filter = "all";
  const fit = live.filter((j) => rank(j) === 0).length;
  const draw = (keepFocus) => {
    const base = live.filter((j) => trackMatch(j) && textMatch(j));
    const n = (k) => base.filter(F[k]).length;
    const shown = S.filter === "gone" ? gone.filter((j) => trackMatch(j) && textMatch(j)) : base.filter(F[S.filter]);
    const also = S.q.trim() && S.filter !== "gone" ? taken.filter((j) => trackMatch(j) && textMatch(j)) : [];
    S.listKeys = shown.map((j) => j.key);
    let g = 0;
    const label = (t) => `<div class="section-label">${t}</div>`;
    const rows = shown.map((j) => {
      const head = S.filter !== "gone" && rank(j) !== g ? label(GROUP[(g = rank(j))]) : "";
      return head + row(j, { showNew: S.filter !== "new" });
    }).join("");
    $("#view").innerHTML = hero(S.meta.feed_date ? `${day(S.meta.feed_date)}까지 들어온 공고, 적합도 높은 순` : "아직 받아 온 공고가 없어요", live.length ? `고를 공고 ${live.length}건 중 맞는 공고 ${fit}건` : "고를 공고를 다 봤어요")
      + filterBar([["all", "전체 공고", n("all")], ["new", "새로 들어온 공고", n("new")], ["soon", "3일 안에 마감", n("soon")]])
      + `<section class="card card-flush" id="list">${rows}${also.length ? label("이미 지원한 공고") + also.map((j) => row(j)).join("") : ""}${rows || also.length ? "" : empty("조건에 맞는 공고가 없어요")}</section>
        <p class="t-weak list-foot"><span class="keys"><kbd>O</kbd> 지원 <kbd>X</kbd> 패스 <kbd>↑</kbd><kbd>↓</kbd> 이동 <kbd>Enter</kbd> 자세히</span>${gone.length || S.filter === "gone" ? `<button class="btn btn-grey btn-sm" id="gone">${S.filter === "gone" ? "전체 공고 보기" : `패스하거나 마감한 공고 ${gone.length}건 보기`}</button>` : ""}</p>`;
    bindFilters(draw); bindList($("#list"), jobs); stickFilters();
    const b = $("#gone"); if (b) b.onclick = () => { S.filter = S.filter === "gone" ? "all" : "gone"; draw(); window.scrollTo(0, 0); };
    if (keepFocus) { const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  };
  draw();
}

// e.code로 봐서 한글 입력 상태에서도 되게 해요
let busy = false;
document.addEventListener("keydown", async (e) => {
  if (S.view !== "rec" || e.ctrlKey || e.metaKey || e.altKey || $("#sheet").classList.contains("open")) return;
  if (e.target.matches("input, textarea, select")) return;
  const rows = $$("#list [data-key]"), at = rows.indexOf(document.activeElement?.closest?.("#list [data-key]"));
  const step = { ArrowDown: 1, KeyJ: 1, ArrowUp: -1, KeyK: -1 }[e.code];
  if (step && rows.length) {
    e.preventDefault();
    const to = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + step))];
    to.focus({ preventScroll: true }); return to.scrollIntoView({ block: "nearest" });
  }
  const action = { KeyO: "apply", KeyX: "pass" }[e.code], j = at >= 0 && byKey.get(rows[at].dataset.key);
  if (!action || !j || !can(j, "apply") || e.repeat || busy) return;
  busy = true;
  try { await pickRow(j, action); } finally { busy = false; }
});
