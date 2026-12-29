import { avatar, dday, hero } from "../components/common.js";
import { showJob } from "../components/sheet.js";
import { $, $$, S, act, api, day, esc, move, toast } from "../lib/core.js";
import { render } from "../main.js";

// ---------- 지원 ----------
const SAID = { drafted: "초안 확인으로 옮겼어요", sent: "제출로 옮겼어요", back: "한 단계 되돌렸어요" };
// 끌어서 옮길 수 있는 칸: 지금 칸 → 놓은 칸 → 동작. 결과는 어떤 결과인지 골라야 해서 끌어서는 못 옮겨요
const DROP = { prep: { draft: "drafted", sent: "sent" }, draft: { prep: "back", sent: "sent" }, sent: { draft: "back", prep: "back" }, result: { sent: "back" } };

export async function viewApply() {
  // the order she works in: 지원 중 → 초안 확인 → 제출 → 결과, left to right; each column scrolls on its own
  const all = await api("/api/jobs?view=apply");
  // 사용자 2026-12-26: 제출한 공고와 탈락한 공고는 보드에서 숨김 (기록은 그대로, 아래 버튼으로 다시 볼 수 있음)
  const lost = (j) => /탈락/.test(j.result || "");
  const done = (j) => j.status === "sent" || (j.status === "result" && lost(j));
  const hidden = all.filter(done);
  const jobs = S.applyShowDone ? all : all.filter((j) => !done(j));
  const resultSel = (j) => `<select class="select select-sm" data-result aria-label="결과">${["결과 고르기", ...S.meta.results].map((r, i) => `<option ${j.result === r ? "selected" : ""} value="${i ? r : ""}">${r}</option>`).join("")}</select>`;
  const sentBtn = () => `<button class="btn btn-weak btn-sm" data-do="sent">제출했어요</button>`;
  const COLS = [["prep", "지원 중", sentBtn], ["draft", "초안 확인", sentBtn], ["sent", "제출", resultSel], ["result", "결과", resultSel]]
    .filter(([st]) => S.applyShowDone || st !== "sent");
  const when = (j) => (j.next_at ? `<span class="next">${day(j.next_at)} ${esc(j.next_what || "일정")}</span>`
    : j.status === "sent" ? `<span>${j.sent_days ? `제출한 지 ${j.sent_days}일` : "오늘 제출"}</span>`
    : j.status === "result" ? `<span>${esc(j.result)}</span>` : dday(j));
  // 단추는 카드에 올리거나 초점이 갔을 때만 보여요 (사용자 2026-12-28: 지원 탭 정보량 줄이기)
  const card = (j, action) => `<div class="kcard" data-key="${esc(j.key)}" tabindex="0" draggable="true">
      <div class="kcard-top">${avatar(j.company, j.logo)}<span class="when">${when(j)}</span></div>
      <div class="kcard-title">${esc(j.title)}</div>
      <div class="kcard-co">${esc(j.company)}</div><span class="kcard-act">${action(j)}</span></div>`;
  $("#view").innerHTML = hero(`지원 중인 공고 <b>${all.filter((j) => !lost(j)).length}건</b>`)
    + `<div class="kanban" style="--cols:${COLS.length}">${COLS.map(([st, name, action]) => {
      const arr = jobs.filter((j) => j.status === st);
      return `<section class="kcol" data-col="${st}"><div class="kcol-head"><b>${name}</b><span class="n">${arr.length}</span></div>
        <div class="kcol-body">${arr.map((j) => card(j, action)).join("") || `<p class="t-weak kcol-empty">없어요</p>`}</div></section>`;
    }).join("")}</div>`
    + (hidden.length ? `<div class="apply-done"><button class="btn btn-quiet btn-sm" data-toggle-done>${S.applyShowDone ? "제출, 탈락 공고 숨기기" : `제출, 탈락 공고 ${hidden.length}건 보기`}</button></div>` : "");
  const tog = $("[data-toggle-done]");
  if (tog) tog.onclick = () => { S.applyShowDone = !S.applyShowDone; render(); };
  const of = (el) => all.find((x) => x.key === el.closest("[data-key]").dataset.key);
  const go = async (j, action) => {
    if (action !== "back") return move(j, action, SAID[action], render);
    await act(j.key, "back"); toast(SAID.back); render();
  };
  const open = (e) => { const c = e.target.closest("[data-key]"); if (c) showJob(c.dataset.key); };
  const board = $(".kanban");
  board.onclick = (e) => {
    if (e.target.closest("select")) return;
    const d = e.target.closest("[data-do]")?.dataset.do;
    return d ? go(of(e.target), d) : open(e);
  };
  board.onkeydown = (e) => { if (e.key === "Enter" && e.target.matches(".kcard")) open(e); };
  $$("[data-result]").forEach((s) => (s.onchange = async () => {
    if (!s.value) return;
    const j = of(s), date = ["서류 합격", "면접"].includes(s.value);
    await move(j, "result", "결과를 기록했어요", render, { result: s.value });
    if (date) toast("결과를 기록했어요", () => showJob(j.key, true), "다음 일정 적기");
  }));
  let held = null;
  const cols = $$(".kcol"), action = (col) => held && DROP[held.status]?.[col.dataset.col];
  board.ondragstart = (e) => { held = of(e.target); e.dataTransfer.effectAllowed = "move"; e.target.classList.add("held"); cols.forEach((c) => c.classList.toggle("can-drop", !!action(c))); };
  board.ondragend = (e) => { held = null; e.target.classList.remove("held"); cols.forEach((c) => c.classList.remove("can-drop", "over")); };
  cols.forEach((c) => {
    c.ondragover = (e) => { if (action(c)) { e.preventDefault(); c.classList.add("over"); } };
    c.ondragleave = (e) => { if (!c.contains(e.relatedTarget)) c.classList.remove("over"); };
    c.ondrop = (e) => { const a = action(c); if (a) { e.preventDefault(); go(held, a); } };
  });
}
