import { dday, hero, MODE } from "../components/common.js";
import { showJob } from "../components/sheet.js";
import { $, $$, S, act, api, can, day, esc, move, toast } from "../lib/core.js";
import { render } from "../main.js";

// ---------- 지원 ----------
const BACK = { prep: "지원 취소", draft: "초안 취소", sent: "제출 취소", result: "결과 취소" };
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
  const todo = all.filter((j) => j.todo).sort((x, y) => x.todo[0] - y.todo[0]);
  const resultSel = (j) => `<select class="select select-sm" data-result aria-label="결과">${["결과 고르기", ...S.meta.results].map((r, i) => `<option ${j.result === r ? "selected" : ""} value="${i ? r : ""}">${r}</option>`).join("")}</select>`;
  const sentBtn = (cls) => `<button class="btn ${cls} btn-sm" data-do="sent">제출했어요</button>`;
  const COLS = [
    ["prep", "지원 중", "카드를 눌러 준비할 것을 확인해요", () => sentBtn("btn-grey")],
    ["draft", "초안 확인", "초안을 다 쓴 공고를 끌어다 놓아요", () => sentBtn("btn-weak")],
    ["sent", "제출", "결과가 나오면 골라요", resultSel],
    ["result", "결과", "결과가 바뀌면 다시 골라요", resultSel],
  ].filter(([st]) => S.applyShowDone || st !== "sent");
  const meta = (j) => {
    const bits = j.status === "sent" ? [j.sent_days ? `제출한 지 ${j.sent_days}일` : "오늘 제출"]
      : j.status === "result" ? [`<b>${esc(j.result || "")}</b>`] : [dday(j), MODE[j.apply_mode]];
    return bits.filter(Boolean).map((b) => (b.startsWith("<") ? b : `<span>${b}</span>`)).join(`<i class="dot"></i>`);
  };
  const next = (j) => (j.next_at ? `${day(j.next_at)} ${j.next_what || "일정"}` : j.next_step);
  const card = (j, action) => `<div class="kcard" data-key="${esc(j.key)}" tabindex="0" draggable="true">
      <div class="t-weak">${esc(j.company)}</div>
      <div class="kcard-title">${esc(j.title)}</div>
      <div class="kcard-meta">${meta(j)}</div>
      ${next(j) && !lost(j) ? `<div class="kcard-next">${esc(next(j))}</div>` : ""}
      <div class="kcard-act">${can(j, "back") ? `<button class="btn btn-quiet btn-sm" data-do="back">${BACK[j.status]}</button>` : ""}${action(j)}</div></div>`;
  const sent = all.filter((j) => ["sent", "result"].includes(j.status)).length;
  const passed = all.filter((j) => j.status === "result" && !["서류 탈락"].includes(j.result)).length;
  $("#view").innerHTML = hero(sent ? `지금까지 제출 ${sent}건, 서류 통과 ${passed}건` : "추천에서 O를 누르면 여기로 와요", `지원 중인 공고 ${all.filter((j) => !lost(j)).length}건`)
    + (todo.length ? `<section class="card card-flush today"><div class="section-label">오늘 할 일 ${todo.length}건</div><div class="today-list">${todo.map((j) => `<div class="list-row" data-key="${esc(j.key)}" tabindex="0"><div class="row-in">
        <div class="main"><div class="title">${esc(j.todo[1])}</div><div class="meta"><span>${esc(j.company)}</span><i class="dot"></i><span class="cut">${esc(j.title)}</span></div></div></div></div>`).join("")}</div></section>` : "")
    + `<div class="kanban" style="--cols:${COLS.length}">${COLS.map(([st, name, hint, action], i) => {
      const arr = jobs.filter((j) => j.status === st);
      return `<section class="kcol" data-col="${st}"><div class="kcol-head"><span class="kstep">${i + 1}</span><b>${name}</b><span class="n">${arr.length}</span></div>
        <p class="t-weak kcol-hint">${hint}</p>
        <div class="kcol-body">${arr.map((j) => card(j, action)).join("") || `<p class="t-weak kcol-empty">없어요</p>`}</div></section>`;
    }).join("")}</div>`
    + (hidden.length ? `<div class="apply-done"><button class="btn btn-grey btn-sm" data-toggle-done>${S.applyShowDone ? "제출, 탈락 공고 숨기기" : `숨긴 제출, 탈락 공고 ${hidden.length}건 보기`}</button></div>` : "");
  const tog = $("[data-toggle-done]");
  if (tog) tog.onclick = () => { S.applyShowDone = !S.applyShowDone; render(); };
  const of = (el) => all.find((x) => x.key === el.closest("[data-key]").dataset.key);
  const go = async (j, action) => {
    if (action !== "back") return move(j, action, SAID[action], render);
    await act(j.key, "back"); toast(SAID.back); render();
  };
  const open = (e) => { const c = e.target.closest("[data-key]"); if (c) showJob(c.dataset.key); };
  const today = $(".today"), board = $(".kanban");
  if (today) { today.onclick = open; today.onkeydown = (e) => { if (e.key === "Enter") open(e); }; }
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
