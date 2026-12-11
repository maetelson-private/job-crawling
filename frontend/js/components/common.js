import { showJob } from "./sheet.js";
import { $, $$, NEED, S, act, api, enc, esc, toast } from "../lib/core.js";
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
  if (j.days_left == null) return `<span>상시·채용시</span>`;
  if (j.days_left < 0) return `<span>마감</span>`;
  return j.days_left <= 3 ? `<span class="urgent">D-${j.days_left === 0 ? "DAY" : j.days_left}</span>` : `<span>D-${j.days_left}</span>`;
}
// 원클릭 지원: 메일로 받는 공고이고 제출물이 다 정해져 있어서 (준비 방식 자동) 내가 Gmail 임시보관함에 바로 넣을 수 있는 것
export const oneClick = (j) => j.apply_mode === "email" && j.prep_mode === "자동";
export const oneClickBadge = (j) => (oneClick(j) ? `<button type="button" class="badge badge-green oneclick" data-oneclick="${esc(j.key)}">원클릭 지원</button>` : "");

// 원클릭 지원 확인 팝업: 무엇이 어디로 들어가는지 보여 주고, 확인하면 초안 저장됨으로 옮겨요 (프로토타입: Gmail은 안 건드려요)
export async function confirmOneClick(key) {
  const [j, lib] = await Promise.all([api(`/api/jobs/${enc(key)}`), api("/api/library")]);
  const hasRes = (lang) => lib.resumes.some((r) => (r.lang === "en" ? "en" : "ko") === lang);
  const hasPf = lib.portfolio.some((x) => x.common || (x.roles || []).includes(j.track));
  // [이름, 필수인지, 문서함에 있는지]
  const files = [
    j.need_resume_ko !== "불필요" && ["국문 이력서", j.need_resume_ko === "필수", hasRes("ko")],
    j.need_resume_en !== "불필요" && ["영문 이력서", j.need_resume_en === "필수", hasRes("en")],
    j.need_portfolio !== "불필요" && [`${j.track} 포트폴리오`, j.need_portfolio === "필수", hasPf],
  ].filter(Boolean);
  const missing = files.filter(([, req, has]) => req && !has).map(([n]) => n);
  const fileLine = files.map(([n, req, has]) => (has ? esc(n) : `<span class="t-weak">${esc(n)} (문서함에 없음${req ? "" : ", 빼고 보냄"})</span>`)).join(", ");
  const box = document.createElement("div");
  box.className = "modal-wrap";
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="oc-t">
      <h2 class="t-title" id="oc-t">원클릭 지원</h2>
      <p class="t-body" style="margin:var(--s-2) 0 var(--s-4)">지금 문서함의 이력서와 지원서를 기반으로 메일 초안을 만들어 Gmail 임시보관함에 넣을까요? 보내지는 않아요.</p>
      <dl class="kv">
        <dt>공고</dt><dd>${esc(j.company)} · ${esc(j.title)}</dd>
        <dt>받는 곳</dt><dd>${(j.apply_to || []).length ? esc(j.apply_to.join(", ")) : '<span class="t-weak">공고에 없음</span>'}</dd>
        <dt>제목 형식</dt><dd>${j.subject_format ? esc(j.subject_format) : '<span class="t-weak">공고 형식이 없어 기본 형식으로</span>'}</dd>
        <dt>붙는 파일</dt><dd>${files.length ? fileLine : '<span class="t-weak">없음</span>'}</dd>
      </dl>
      ${missing.length ? `<div class="callout callout-grey" style="margin-top:var(--s-4)">필수 파일이 문서함에 없어요: ${esc(missing.join(", "))}. 문서함에 올리면 넣을 수 있어요.</div>` : ""}
      <div class="modal-foot"><button class="btn btn-grey" data-oc="no">취소</button><button class="btn btn-primary" data-oc="yes" ${missing.length ? "disabled" : ""}>임시보관함에 넣기</button></div>
    </div>`;
  document.body.append(box);
  requestAnimationFrame(() => box.classList.add("open"));
  const close = () => { box.classList.remove("open"); setTimeout(() => box.remove(), 200); document.removeEventListener("keydown", esc_); };
  const esc_ = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", esc_, true);
  box.onclick = async (e) => {
    if (e.target === box || e.target.closest('[data-oc="no"]')) return close();
    if (!e.target.closest('[data-oc="yes"]') || missing.length) return;
    if ([null, "rec"].includes(j.status)) await act(key, "apply", { note: "원클릭 지원" });
    await act(key, "drafted", { note: "원클릭 지원 (프로토타입)" });
    close();
    toast("임시보관함에 넣었어요. 프로토타입이라 실제 메일은 만들지 않아요");
    if ($("#sheet").classList.contains("open") && $("#sheet").dataset.key === key) await showJob(key);
    render();
  };
  setTimeout(() => $('[data-oc="yes"]', box).focus(), 50);
}
// one badge per row: where the user is with it, else 원클릭 지원 when it applies
export function rowBadge(j) {
  if (["prep", "draft", "sent", "result", "pass", "expired"].includes(j.status)) return `<span class="badge badge-grey">${esc(j.result || j.status_label)}</span>`;
  return oneClickBadge(j);
}
export const needs = (j) => `<span class="needs" title="필수 제출물">${Object.entries(NEED).map(([k, [l, s]]) => `<i class="${j[k] === "필수" ? "on" : j[k] === "모름" ? "unk" : ""}" title="${l}: ${esc(j[k])}">${s}</i>`).join("")}</span>`;
export function row(j, opt = {}) {
  const pick = [null, "rec"].includes(j.status);
  return `<div class="list-row${j.verdict === "안 맞음" ? " dim" : ""}" data-key="${esc(j.key)}" tabindex="0"><div class="row-in">
    ${avatar(j.company, j.logo)}
    <div class="main"><div class="title">${esc(j.title)}</div>
      <div class="meta">${esc(j.company)}<i class="dot"></i>${dday(j)}${j.is_new && opt.showNew ? `<i class="dot"></i><span class="new">새로</span>` : ""}</div></div>
    ${opt.extra ? opt.extra(j) : rowBadge(j)}
    <span class="score${j.fit >= 70 ? " hi" : ""}">${j.fit ?? ""}</span>
    ${pick && !opt.extra ? `<span class="ox"><button class="icon-btn ox-o" data-ox="apply" aria-label="지원할래요">${O_ICON}</button><button class="icon-btn ox-x" data-ox="pass" aria-label="패스">${X_ICON}</button></span>` : ""}
  </div></div>`;
}
export function bindList(root) {
  root.addEventListener("click", async (e) => {
    const r = e.target.closest("[data-key]"); if (!r) return;
    if (e.target.closest("select")) return;
    if (e.target.closest("[data-oneclick]")) return confirmOneClick(r.dataset.key);
    const ox = e.target.closest("[data-ox]");
    if (ox) {
      await act(r.dataset.key, ox.dataset.ox);
      toast(ox.dataset.ox === "apply" ? "지원 중으로 옮겼어요. 지원 탭에서 이어가요" : "패스했어요. 목록 아래에서 되살릴 수 있어요");
      return render();
    }
    showJob(r.dataset.key);
  });
  root.addEventListener("keydown", (e) => { if (e.key === "Enter") { const r = e.target.closest("[data-key]"); if (r) showJob(r.dataset.key); } });
}
export const hero = (sub, title, side = "") => `<div class="hero row lib-hero"><div><p class="t-sub">${sub}</p><h1 class="t-display">${title}</h1></div><span class="spacer"></span>${side}</div>`;
export const empty = (b, t) => `<div class="empty"><b>${b}</b>${t || ""}</div>`;
export function filterBar(chips, withTracks = true) {
  return `<div class="filters" id="filters"><div class="chips">${chips.map(([k, l, n]) => `<button class="chip" aria-pressed="${S.filter === k}" data-f="${k}">${l}<span class="n">${n}</span></button>`).join("")}</div>
    <div class="row filter-row">${withTracks ? `<div class="tabs">${["전체", ...S.meta.roles].map((t) => `<button class="tab" aria-selected="${S.track === t}" data-t="${t}">${t}</button>`).join("")}</div>` : ""}
      <span class="spacer"></span><label class="search">${SEARCH}<input class="input" id="q" placeholder="회사나 공고 이름" autocomplete="off" value="${esc(S.q)}"></label></div></div>`;
}
export function bindFilters(redraw) {
  $$("[data-f]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; redraw(); }));
  $$("[data-t]").forEach((b) => (b.onclick = () => { S.track = b.dataset.t; redraw(); }));
  const q = $("#q"); q.oninput = () => { S.q = q.value; clearTimeout(S.qt); S.qt = setTimeout(() => redraw(true), 150); };
}
export const textMatch = (j) => !S.q.trim() || (j.company + " " + j.title).toLowerCase().includes(S.q.trim().toLowerCase());
export const trackMatch = (j) => S.track === "전체" || j.track === S.track;
