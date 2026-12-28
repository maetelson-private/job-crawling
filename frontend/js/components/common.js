import { showJob } from "./sheet.js";
import { $, $$, S, can, esc, move } from "../lib/core.js";
import { render } from "../main.js";

// ---------- shared pieces (same markup as the dashboard) ----------
export function avatar(name, logo, eager = false) {
  const ch = esc((name || "?").replace(/^\(주\)|^㈜/, "").trim().charAt(0));
  const img = logo && /^https:\/\//.test(logo) ? `<img src="${esc(logo)}" alt="" ${eager ? "" : 'loading="lazy"'} referrerpolicy="no-referrer">` : "";
  return `<div class="avatar"><span>${ch}</span>${img}</div>`;
}
document.addEventListener("error", (e) => { if (e.target.matches?.(".avatar img")) e.target.remove(); }, true);
export const O_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/></svg>`;
export const X_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>`;
export const CLOSE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
export const SEARCH = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
export function dday(j) {
  if (j.days_left == null) return `<span>채용 시 마감</span>`;
  if (j.days_left < 0) return `<span class="urgent">마감 지남</span>`;
  return j.days_left <= 3 ? `<span class="urgent">D-${j.days_left === 0 ? "DAY" : j.days_left}</span>` : `<span>D-${j.days_left}</span>`;
}
export const MODE = { email: "메일 지원", site: "사이트 지원" };
// facts that decide 지원할지 패스할지, in one quiet line: 회사, 마감, 고용 형태, 지원 방법, 걸리는 점
export function facts(j, showNew = false) {
  const bits = [dday(j), j.career && `<span>${esc(j.career.replaceAll("/", ", "))}</span>`, MODE[j.apply_mode] && `<span>${MODE[j.apply_mode]}</span>`,
    j.blockers?.length && `<span>걸리는 점 ${j.blockers.length}개</span>`, showNew && j.is_new && `<span class="new">새로</span>`];
  return bits.filter(Boolean).join(`<i class="dot"></i>`);
}
export function row(j, opt = {}) {
  const pick = can(j, "apply");
  return `<div class="list-row${j.verdict === "안 맞음" ? " dim" : ""}" data-key="${esc(j.key)}" tabindex="0"><div class="row-in">
    ${avatar(j.company, j.logo)}
    <div class="main"><div class="title">${esc(j.title)}</div>
      <div class="meta"><span>${esc(j.company)}</span><i class="dot"></i>${facts(j, opt.showNew)}</div></div>
    ${pick ? "" : `<span class="badge badge-grey">${esc(j.result || j.status_label)}</span>`}
    ${j.fit == null ? "" : `<span class="score${j.fit >= 70 ? " hi" : ""}" title="적합도 100점 만점">${j.fit}<small>점</small></span>`}
    ${pick ? `<span class="ox"><button class="icon-btn ox-o" data-ox="apply" aria-label="지원할래요" title="지원할래요 (O)">${O_ICON}</button><button class="icon-btn ox-x" data-ox="pass" aria-label="패스" title="패스 (X)">${X_ICON}</button></span>` : ""}
  </div></div>`;
}
export const SAID = { apply: "지원 중으로 옮겼어요", pass: "패스했어요" };
// 목록에서 O, X: 옮긴 줄 자리에 온 다음 줄로 초점을 넘겨서, 자판만으로 이어서 고를 수 있어요
export async function pickRow(j, action) {
  const i = $$("#list [data-key]").findIndex((r) => r.dataset.key === j.key);
  await move(j, action, SAID[action], async (undone) => {
    await render();
    const rows = $$("#list [data-key]");
    const to = undone ? rows.find((r) => r.dataset.key === j.key) : rows[Math.min(i, rows.length - 1)];
    to?.focus({ preventScroll: true }); to?.scrollIntoView({ block: "nearest" });
  });
}
export function bindList(root, jobs) {
  root.addEventListener("click", (e) => {
    const r = e.target.closest("[data-key]"); if (!r) return;
    const ox = e.target.closest("[data-ox]");
    if (ox) return pickRow(jobs.find((j) => j.key === r.dataset.key), ox.dataset.ox);
    showJob(r.dataset.key);
  });
  root.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-key]")) showJob(e.target.dataset.key); });
}
export const hero = (sub, title, side = "") => `<div class="hero row lib-hero"><div><p class="t-sub">${sub}</p><h1 class="t-display">${title}</h1></div><span class="spacer"></span>${side}</div>`;
export const empty = (b, t) => `<div class="empty"><b>${b}</b>${t || ""}</div>`;
export function filterBar(chips) {
  return `<div class="filters" id="filters"><div class="chips">${chips.map(([k, l, n]) => `<button class="chip" aria-pressed="${S.filter === k}" data-f="${k}">${l}<span class="n">${n}</span></button>`).join("")}</div>
      <span class="spacer"></span><div class="tabs tabs-sm">${["전체", ...S.meta.roles].map((t) => `<button class="tab" aria-selected="${S.track === t}" data-t="${t}">${t}</button>`).join("")}</div>
      <label class="search">${SEARCH}<input class="input" id="q" placeholder="회사나 공고 이름" aria-label="회사나 공고 이름으로 찾기" autocomplete="off" value="${esc(S.q)}"></label></div>`;
}
export function bindFilters(redraw) {
  $$("[data-f]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; redraw(); }));
  $$("[data-t]").forEach((b) => (b.onclick = () => { S.track = b.dataset.t; redraw(); }));
  const q = $("#q"); q.oninput = () => { S.q = q.value; clearTimeout(S.qt); S.qt = setTimeout(() => redraw(true), 150); };
}
export const textMatch = (j) => !S.q.trim() || (j.company + " " + j.title).toLowerCase().includes(S.q.trim().toLowerCase());
export const trackMatch = (j) => S.track === "전체" || j.track === S.track;
