// 공고함 화면: shared helpers and state. The look comes from the dashboard design files (/ds).
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const enc = encodeURIComponent;
export const S = { view: "rec", meta: null, gone: false, track: "전체", q: "", careerRole: "공통", libRole: "전략기획", allStatus: "all", applyShowDone: false };
// the server decides which moves a posting allows (backend/rules.py); the screen only asks
export const can = (j, action) => (j.actions || []).includes(action);
export const NEED = { need_portfolio: ["포트폴리오", "포"], need_resume_ko: ["국문 이력서", "국"], need_resume_en: ["영문 이력서", "영"], need_essay: ["지원서(자소서)", "지"] };

// 서버가 꺼지면 앱 창(app.pyw)이 몇 초 안에 다시 켜요. 그동안 화면은 기다렸다가 이어서 열어요
const DOWN = "앱 연결이 끊겼어요. 창을 닫고 다시 열어 주세요";
let back = null;   // 여러 요청이 한꺼번에 끊겨도 한 번만 기다려요
const waitBack = () => (back ||= (async () => {
  toast("앱을 다시 연결하는 중이에요");
  for (let i = 0; i < 40; i++) {
    await new Promise((ok) => setTimeout(ok, 500));
    try { if ((await fetch("/api/meta")).ok) return true; } catch {}
  }
  return false;
})().finally(() => (back = null)));
async function send(path, init) {
  try { return await fetch(path, init); } catch {
    const up = await waitBack();
    if (up && init.method === "GET") return fetch(path, init);   // 바꾸는 요청은 두 번 보내지 않아요
    const msg = up ? "다시 연결했어요. 한 번 더 눌러 주세요" : DOWN;
    toast(msg); throw new Error(msg);
  }
}
export async function api(path, opt = {}) {
  const r = await send(path, { method: opt.method || (opt.json ? "POST" : "GET"), headers: { "Content-Type": "application/json" }, body: opt.json ? JSON.stringify(opt.json) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}
let toastT;
// undo: an async function; the toast then carries a 되돌리기 button and stays longer
export function toast(msg, undo = null, label = "되돌리기") {
  const t = $("#toast"); t.textContent = msg; t.classList.toggle("has-action", !!undo);
  if (undo) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label;
    b.onclick = async () => { t.classList.remove("show"); await undo(); };
    t.append(b);
  }
  t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), undo ? 6000 : 2600);
}
export async function act(key, action, extra = {}) {
  try { return await api(`/api/jobs/${enc(key)}/act`, { json: { action, ...extra } }); } catch (e) { toast(e.message); throw e; }
}
// 상태를 옮기고, 토스트에 되돌리기를 붙여요. after: 옮긴 뒤와 되돌린 뒤에 화면을 다시 그리는 함수
export async function move(j, action, msg, after, extra = {}) {
  const now = await act(j.key, action, extra);
  toast(msg, async () => {
    if (action === "pass") await act(j.key, "unpass");
    else if (action === "result" && j.status === "result") await act(j.key, "result", { result: j.result });
    else await act(j.key, "back");
    await after(true); toast("되돌렸어요");
  });
  await after(false);
  return now;
}
const DOW = "일월화수목금토";
export const day = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return `${m}월 ${d}일 (${DOW[new Date(y, m - 1, d).getDay()]})`; };
