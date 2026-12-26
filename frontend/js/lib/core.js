// 공고함 화면: shared helpers and state. The look comes from the dashboard design files (/ds).
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const enc = encodeURIComponent;
export const S = { view: "rec", meta: null, filter: "all", track: "전체", q: "", careerRole: "공통", libRole: "전략기획", allStatus: "all", applyShowDone: false };
// the server decides which moves a posting allows (backend/rules.py); the screen only asks
export const can = (j, action) => (j.actions || []).includes(action);
export const NEED = { need_portfolio: ["포트폴리오", "포"], need_resume_ko: ["국문 이력서", "국"], need_resume_en: ["영문 이력서", "영"], need_essay: ["지원서·자소서", "지"] };

export async function api(path, opt = {}) {
  const r = await fetch(path, { method: opt.method || (opt.json ? "POST" : "GET"), headers: { "Content-Type": "application/json" }, body: opt.json ? JSON.stringify(opt.json) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}
export let toastT;
export function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600); }
export async function act(key, action, extra = {}) {
  try { return await api(`/api/jobs/${enc(key)}/act`, { json: { action, ...extra } }); } catch (e) { toast(e.message); throw e; }
}
