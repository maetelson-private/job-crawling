import { bindFilters, bindList, empty, filterBar, hero, row, textMatch, trackMatch } from "../components/common.js";
import { $, S, api, esc } from "../lib/core.js";
import { stickFilters } from "../main.js";

// ---------- 추천 ----------
export async function viewRec() {
  // first tab: three filters only (전체 공고 · 새로 들어온 공고 · 3일 안에 마감), fit first
  const jobs = await api("/api/jobs?view=all");
  const live = jobs.filter((j) => !["pass", "expired"].includes(j.status));
  const gone = jobs.filter((j) => ["pass", "expired"].includes(j.status));
  const rank = (j) => (["지원 가능", "확인 필요", "직접 추가"].includes(j.verdict) ? 0 : j.verdict === "미판정" ? 1 : 2);
  live.sort((x, y) => rank(x) - rank(y) || (y.fit ?? -1) - (x.fit ?? -1) || (x.days_left ?? 999) - (y.days_left ?? 999));
  const F = { all: () => true, new: (j) => j.is_new, soon: (j) => j.days_left != null && j.days_left >= 0 && j.days_left <= 3, gone: () => true };
  if (!F[S.filter]) S.filter = "all";
  const fit = live.filter((j) => rank(j) === 0).length;
  const draw = (keepFocus) => {
    const src = S.filter === "gone" ? gone : live;
    const base = src.filter((j) => trackMatch(j) && textMatch(j));
    const shown = base.filter(F[S.filter]);
    const n = (k) => live.filter((j) => trackMatch(j) && textMatch(j)).filter(F[k]).length;
    $("#view").innerHTML = hero(`${esc(S.meta.feed_date || "-")} 기준 · 핏 순서 · 매일 08:00 갱신`, `공고 ${live.length}건 중 맞는 공고 ${fit}건`)
      + filterBar([["all", "전체 공고", n("all")], ["new", "새로 들어온 공고", n("new")], ["soon", "3일 안에 마감", n("soon")]])
      + `<section class="card card-flush" id="list">${shown.map((j) => row(j, { showNew: S.filter !== "new" })).join("") || empty("조건에 맞는 공고가 없어요")}</section>`
      + (gone.length ? `<p class="t-weak" style="text-align:center;margin:var(--s-5) 0 0"><button class="btn btn-grey btn-sm" id="gone">${S.filter === "gone" ? "다시 전체 공고 보기" : `패스·마감한 공고 ${gone.length}개 보기`}</button></p>` : "");
    bindFilters(draw); bindList($("#list")); stickFilters();
    const g = $("#gone"); if (g) g.onclick = () => { S.filter = S.filter === "gone" ? "all" : "gone"; draw(); };
    if (keepFocus) { const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  };
  draw();
}
