import { bindFilters, bindList, empty, filterBar, pickCard, pickRow, row, textMatch, trackMatch } from "../components/common.js";
import { $, $$, S, api, can } from "../lib/core.js";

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
  const draw = (keepFocus) => {
    const mine = (j) => trackMatch(j) && textMatch(j);
    const shown = (S.gone ? gone : live).filter(mine);
    const also = S.q.trim() && !S.gone ? taken.filter(mine) : [];
    S.listKeys = shown.map((j) => j.key);
    // 바로 고를 만한 공고 네 건은 위에 카드로, 나머지는 아래에 줄로
    const top = S.gone || S.q.trim() ? [] : shown.filter((j) => rank(j) === 0).slice(0, 4);
    let g = 0;
    const label = (t) => `<div class="section-label">${t}</div>`;
    const rows = shown.slice(top.length).map((j) => (!S.gone && rank(j) !== g ? label(GROUP[(g = rank(j))]) : "") + row(j)).join("");
    const title = S.gone ? `지나간 공고 ${gone.length}건` : live.length ? `새로 고를 공고 <b>${live.length}건</b>` : "공고를 다 골랐어요";
    const list = rows + (also.length ? label("이미 지원한 공고") + also.map(row).join("") : "");
    $("#view").innerHTML = `<div id="list"><section class="band"><h1 class="t-display">${title}</h1>${filterBar()}
        ${top.length ? `<div class="picks">${top.map(pickCard).join("")}</div>` : ""}</section>
      ${list || !top.length ? `<section class="card card-flush">${list || empty("공고가 없어요")}</section>` : ""}</div>`
      + (gone.length || S.gone ? `<p class="list-foot"><button class="btn btn-quiet btn-sm" id="gone">${S.gone ? "고를 공고로 돌아가기" : `지나간 공고 ${gone.length}건`}</button></p>` : "");
    bindFilters(draw); bindList($("#list"), jobs);
    const b = $("#gone"); if (b) b.onclick = () => { S.gone = !S.gone; draw(); window.scrollTo(0, 0); };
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
