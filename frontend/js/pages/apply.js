import { dday, hero } from "../components/common.js";
import { runPrepare, showJob } from "../components/sheet.js";
import { $, $$, S, act, api, esc, toast, can } from "../lib/core.js";
import { render } from "../main.js";

// ---------- 지원 ----------
export async function viewApply() {
  // the order she works in: 지원 중 → 초안 확인 → 제출 → 결과, left to right; each column scrolls on its own
  const all = await api("/api/jobs?view=apply");
  // 사용자 2026-12-26: 제출한 공고와 탈락한 공고는 보드에서 숨김 (기록은 그대로, 아래 버튼으로 다시 볼 수 있음)
  const done = (j) => j.status === "sent" || (j.status === "result" && /탈락/.test(j.result || ""));
  const hidden = all.filter(done);
  const jobs = S.applyShowDone ? all : all.filter((j) => !done(j));
  const resultSel = (j) => `<select class="select select-sm" data-result>${["결과 선택", ...S.meta.results].map((r, i) => `<option ${j.result === r ? "selected" : ""} value="${i ? r : ""}">${r}</option>`).join("")}</select>`;
  const COLS = [
    ["prep", "지원 중", "자동은 실행, 직접은 써서 보내요", (j) => j.prep_mode === "자동"
      ? `<button class="btn btn-primary btn-sm btn-block" data-do="run">자동 준비 실행</button>`
      : `<button class="btn btn-grey btn-sm btn-block" data-do="sent">제출했어요</button>`],
    ["draft", "초안 확인", "임시보관함에서 확인하고 보내요", () => `<button class="btn btn-primary btn-sm btn-block" data-do="sent">제출했어요</button>`],
    ["sent", "제출", "결과가 나오면 골라요", resultSel],
    ["result", "결과", "결과를 바꿀 수 있어요", resultSel],
  ].filter(([st]) => S.applyShowDone || st !== "sent");
  const BACK = { prep: "지원 취소", draft: "초안 취소", sent: "제출 취소", result: "결과 취소" };
  const card = (j, action) => `<div class="kcard" data-key="${esc(j.key)}" tabindex="0">
      <div class="t-weak">${esc(j.company)}</div>
      <div class="kcard-title">${esc(j.title)}</div>
      <div class="kcard-meta">${dday(j)}${j.fit != null ? `<i class="dot"></i><span>${j.fit}점</span>` : ""}${j.status === "prep" ? `<i class="dot"></i><span>${esc(j.prep_mode)}</span>` : ""}${j.result && j.status === "result" ? `<i class="dot"></i><b>${esc(j.result)}</b>` : ""}</div>
      <div class="kcard-act">${can(j, "back") ? `<button class="btn btn-grey btn-sm" data-do="back">${BACK[j.status]}</button>` : ""}${action(j)}</div></div>`;
  $("#view").innerHTML = hero(`지원 중인 공고 ${jobs.length}건`, "지원")
    + `<div class="kanban" style="--cols:${COLS.length}">${COLS.map(([st, name, hint, action], i) => {
      const arr = jobs.filter((j) => j.status === st);
      return `<section class="kcol"><div class="kcol-head"><span class="kstep">${i + 1}</span><b>${name}</b><span class="n">${arr.length}</span></div>
        <p class="t-weak kcol-hint">${hint}</p>
        <div class="kcol-body">${arr.map((j) => card(j, action)).join("") || `<p class="t-weak kcol-empty">없어요</p>`}</div></section>`;
    }).join("")}</div>`
    + (hidden.length ? `<div class="apply-done"><button class="btn btn-grey btn-sm" data-toggle-done>${S.applyShowDone ? "제출, 탈락 공고 숨기기" : `숨긴 제출, 탈락 공고 ${hidden.length}건 보기`}</button></div>` : "");
  const tog = $("[data-toggle-done]");
  if (tog) tog.onclick = () => { S.applyShowDone = !S.applyShowDone; render(); };
  const board = $(".kanban");
  board.addEventListener("click", async (e) => {
    const c = e.target.closest("[data-key]"); if (!c || e.target.closest("select")) return;
    const key = c.dataset.key, d = e.target.closest("[data-do]")?.dataset.do;
    if (!d) return showJob(key);
    const j = jobs.find((x) => x.key === key);
    if (d === "run") { await showJob(key); return runPrepare(j); }
    if (d === "sent") { await act(key, "sent"); toast("제출로 옮겼어요"); return render(); }
    if (d === "back") { await act(key, "back"); toast("한 단계 되돌렸어요"); return render(); }
  });
  board.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches(".kcard")) showJob(e.target.dataset.key); });
  $$("[data-result]").forEach((s) => (s.onchange = async () => { if (!s.value) return; await act(s.closest("[data-key]").dataset.key, "result", { result: s.value }); toast("결과를 기록했어요"); render(); }));
}
