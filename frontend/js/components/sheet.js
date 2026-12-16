import { CLOSE, avatar, confirmOneClick, oneClick, oneClickBadge, row } from "./common.js";
import { $, $$, NEED, S, act, api, enc, esc, toast, can } from "../lib/core.js";
import { render } from "../main.js";
import { X_SM, docRow } from "../pages/library.js";

// ---------- 공고 시트 ----------
// 공고 시트의 직무·제출물 칩: 누르면 화면에서만 바뀌고, 시트를 닫거나 다른 동작을 할 때 한 번에 저장해요.
S.draft = null;
export async function flushDraft(beacon = false) {
  const d = S.draft; S.draft = null;
  if (!d || (!d.track && !Object.keys(d.need).length)) return false;
  const send = (url, body) => beacon
    ? fetch(url, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    : api(url, { json: body });
  if (d.track) await send(`/api/jobs/${enc(d.key)}/track`, { track: d.track });
  for (const [field, value] of Object.entries(d.need)) await send(`/api/jobs/${enc(d.key)}/need`, { field, value });
  return true;
}
window.addEventListener("pagehide", () => flushDraft(true));
export async function showJob(key) {
  await flushDraft();
  const j = await api(`/api/jobs/${enc(key)}`);
  const list = (xs) => xs.map((x) => `<li>${esc(x)}</li>`).join("");
  const no = `<span class="t-weak">공고에 없음</span>`;
  const sheet = $("#sheet");
  sheet.dataset.key = key;
  sheet.innerHTML = `
    <div class="sheet-head">${avatar(j.company, j.logo, true)}
      <div class="main" style="flex:1;min-width:0"><p class="t-sub" style="margin:0">${esc(j.company)}</p><h2 class="t-title">${esc(j.title)}</h2></div>
      <button class="icon-btn" data-close aria-label="닫기">${CLOSE}</button></div>
    <div class="sheet-body stack">
      ${oneClick(j) && (can(j, "apply") || can(j, "drafted")) ? `<div class="row">${oneClickBadge(j)}</div>` : ""}
      <div class="track-pick"><span class="t-sub">판정 이력 · 공통 +</span><div class="chips">${S.meta.roles.map((r) => `<button type="button" class="chip sm" data-track="${r}" aria-pressed="${r === j.track}">${r}</button>`).join("")}</div></div>
      ${(j.reasons || []).length ? `<div class="callout callout-grey"><b>잘 맞는 이유</b><ul>${list(j.reasons)}</ul></div>` : ""}
      ${(j.blockers || []).length ? `<div class="callout callout-yellow"><b>걸리는 점</b><ul>${list(j.blockers)}</ul></div>` : ""}
      ${!j.judged && j.source !== "manual" ? `<p class="t-weak">아직 모델이 공고 본문을 읽지 않았어요. 다음 수집 때 판정돼요.</p>` : ""}
      <dl class="kv">
        <dt>공고 원문</dt><dd>${!j.url ? no : `<a class="link" href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.url.replace(/^https?:\/\//, ""))} ↗</a>`}</dd>
        <dt>적합도</dt><dd>${j.source === "manual" ? '<span class="t-weak">직접 추가한 공고</span>' : `${j.fit ?? "-"}${j.fit != null ? " / 100" : ""}`}</dd>
        <dt>마감</dt><dd>${esc(j.deadline || "채용시 마감")}</dd>
        <dt>근무 기간</dt><dd>${j.work_period ? esc(j.work_period) : no}</dd>
      </dl>
      <h3>링크</h3>
      <div id="job-links"></div>
      <form class="row link-add" id="link-form">
        <input class="input" id="link-url" placeholder="주소 붙여넣기" inputmode="url" aria-label="링크 주소">
        <input class="input" id="link-name" placeholder="이름 (비워도 돼요)" aria-label="링크 이름">
        <button class="btn btn-grey btn-sm" type="submit">추가</button>
      </form>
      <h3>제출물</h3>
      <dl class="kv need-kv">${Object.entries(NEED).map(([k, [l]]) => `<dt>${l}</dt>
        <dd><div class="chips">${S.meta.need_values.map((v) => `<button type="button" class="chip sm" data-need="${k}" data-v="${v}" aria-pressed="${j[k] === v}">${v}</button>`).join("")}</div></dd>`).join("")}</dl>
      <p class="t-weak" style="margin:0">준비 방식 <b style="color:var(--text-strong)">${esc(j.prep_mode)}</b> · 지원서 필수나 사이트 지원이면 직접, 모름이 있으면 확인 필요, 나머지는 자동</p>
      <h3>제출 형식</h3>
      <dl class="kv">
        <dt>지원 방법</dt><dd>${j.how_to_apply ? esc(j.how_to_apply) : no}</dd>
        <dt>받는 곳</dt><dd>${(j.apply_to || []).length ? esc(j.apply_to.join(", ")) : no}</dd>
        <dt>제목 형식</dt><dd>${j.subject_format ? esc(j.subject_format) : no}</dd>
        <dt>파일명</dt><dd>${j.filename_format ? esc(j.filename_format) : no}</dd>
      </dl>
      <div id="run"></div>
    </div>
    <div class="sheet-foot" id="foot"></div>`;
  foot(j);
  drawLinks(key);
  $("#link-form").onsubmit = async (e) => {
    e.preventDefault();
    const url = $("#link-url").value.trim(), name = $("#link-name").value.trim();
    if (!url) return toast("주소를 적어주세요");
    try { await api(`/api/jobs/${enc(key)}/links`, { json: { name, url } }); } catch (err) { return toast(err.message); }
    $("#link-url").value = ""; $("#link-name").value = "";
    drawLinks(key); toast("링크를 달았어요");
  };
  sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
  sheet.onclick = (e) => { const b = e.target.closest("[data-oneclick]"); if (b) confirmOneClick(b.dataset.oneclick); };   // replaces the 문서함 sheets' handler
  $("[data-close]", sheet).onclick = closeSheet;
  S.draft = { key, track: null, need: {} };
  const pick = (c, group) => $$(group, sheet).forEach((x) => x.setAttribute("aria-pressed", x === c));
  $$("[data-track]", sheet).forEach((c) => (c.onclick = () => {
    pick(c, "[data-track]");
    S.draft.track = c.dataset.track === j.track ? null : c.dataset.track;
  }));
  $$("[data-need]", sheet).forEach((c) => (c.onclick = () => {
    pick(c, `[data-need="${c.dataset.need}"]`);
    if (c.dataset.v === j[c.dataset.need]) delete S.draft.need[c.dataset.need]; else S.draft.need[c.dataset.need] = c.dataset.v;
  }));
}

// 공고별 링크: 지원 페이지, 기사, 노션 메모처럼 이 공고에 붙여 두는 주소. 이 PC에 저장돼요 (links 표).
const host = (u) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return u; } };
async function drawLinks(key) {
  const box = $("#job-links"); if (!box) return;
  const list = await api(`/api/jobs/${enc(key)}/links`);
  if ($("#sheet").dataset.key !== key) return;   // the sheet moved on to another posting meanwhile
  box.innerHTML = list.length ? list.map((l) => docRow(l.name || host(l.url), [l.name ? host(l.url) : ""],
    `<span class="row" style="gap:4px"><a class="btn btn-grey btn-sm" href="${esc(l.url)}" target="_blank" rel="noopener">열기</a><button class="icon-btn" type="button" data-del-link="${l.id}" aria-label="빼기">${X_SM}</button></span>`)).join("")
    : `<p class="t-weak" style="margin:0">아직 단 링크가 없어요</p>`;
  $$("[data-del-link]", box).forEach((b) => (b.onclick = async () => {
    try { await api(`/api/links/${b.dataset.delLink}`, { method: "DELETE" }); } catch (e) { return toast(e.message); }
    drawLinks(key); toast("링크를 뺐어요");
  }));
}

export function foot(j) {
  const f = $("#foot"), st = j.status;
  const refresh = async (msg) => { if (msg) toast(msg); await showJob(j.key); render(); };
  const b = (label, cls, fn) => { const x = document.createElement("button"); x.className = "btn " + cls; x.innerHTML = label; x.onclick = fn; f.appendChild(x); return x; };
  if (can(j, "unpass")) b("되살리기", "btn-grey", async () => { await act(j.key, "unpass"); refresh("되살렸어요"); });
  if (can(j, "pass")) b("패스", "btn-grey", async () => { await act(j.key, "pass"); refresh("패스했어요. 목록 아래에서 되살릴 수 있어요"); });
  const BACK = { prep: ["지원 취소", "추천으로 되돌렸어요"], draft: ["초안 취소", "지원 중으로 되돌렸어요"], sent: ["제출 취소", "초안 저장됨으로 되돌렸어요"], result: ["결과 취소", "제출로 되돌렸어요"] };
  if (can(j, "back")) b(BACK[st][0], "btn-grey", async () => { await act(j.key, "back"); refresh(BACK[st][1]); });
  if (can(j, "apply")) b("지원하기", "btn-primary", async () => { await act(j.key, "apply", { note: "지원하기" }); refresh("지원 중으로 옮겼어요"); });
  if (can(j, "drafted") && j.prep_mode === "자동") b("자동 준비 실행", "btn-primary", () => runPrepare(j));
  else if (can(j, "sent")) b("제출했어요", "btn-primary", async () => { await act(j.key, "sent"); refresh("제출로 옮겼어요"); });
}

export async function runPrepare(j) {
  // prototype: shows the five steps of 준비 실행 without writing a mail or touching Gmail
  if (can(j, "apply")) j = await act(j.key, "apply", { note: "지원하기" });
  const langs = [j.need_resume_ko !== "불필요" && "국문", j.need_resume_en !== "불필요" && "영문"].filter(Boolean).join("·") || "없음";
  const steps = ["자격 요건 다시 확인", "메일 본문 작성 (Sonnet)", `이력서 붙이기 (${langs})`, j.need_portfolio === "불필요" ? "포트폴리오 필요 없음" : `${j.track} 포트폴리오 붙이기`, "Gmail 임시보관함에 저장 (보내지 않음)"];
  const html = `<div class="callout callout-grey"><b>준비 실행</b><ul class="steps-v" style="margin-top:8px">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p class="t-weak" style="margin:8px 0 0">프로토타입이라 흐름만 보여 줘요. 메일과 초안은 만들지 않아요.</p></div>`;
  $("#run").innerHTML = html;
  for (const li of $$("#run li")) { await new Promise((r) => setTimeout(r, 300)); li.classList.add("done"); }
  const done = $("#run").innerHTML;
  await act(j.key, "drafted", { note: "자동 준비 (프로토타입)" });
  toast("초안 저장됨으로 옮겼어요");
  await showJob(j.key); $("#run").innerHTML = done; render();
}
export function closeSheet() {
  const s = $("#sheet"); s.classList.remove("open", "sheet-wide"); s.setAttribute("aria-hidden", "true"); $("#scrim").classList.remove("open");
  flushDraft().then((saved) => { if (saved) { toast("저장했어요"); render(); } });
}

// ---------- 공고 직접 추가 (오른쪽 아래 + 버튼) ----------
export function openAddJob() {
  const sheet = $("#sheet");
  sheet.dataset.key = "";
  sheet.classList.toggle("sheet-wide", false);
  const roles = S.meta?.roles || [];
  sheet.innerHTML = `<div class="sheet-head"><div style="flex:1"><h2 class="t-title">공고 추가</h2></div><button class="icon-btn" type="button" data-close aria-label="닫기">${CLOSE}</button></div>
    <form class="sheet-body add-form" id="job-form">
      <label class="field"><span>회사</span><input class="input" id="nj-company" placeholder="예: 삼일PwC" autocomplete="off"></label>
      <label class="field"><span>공고 이름</span><input class="input" id="nj-title" placeholder="예: Consulting RA" autocomplete="off"></label>
      <label class="field"><span>공고 주소</span><input class="input" id="nj-url" placeholder="비워도 돼요" inputmode="url"></label>
      <label class="field"><span>마감일</span><input class="input" id="nj-deadline" type="date"></label>
      <div class="field"><span>직무</span><div class="chips" id="nj-track">${roles.map((r, i) => `<button type="button" class="chip" data-r="${esc(r)}" aria-pressed="${i === 0}">${esc(r)}</button>`).join("")}</div></div>
    </form>
    <div class="sheet-foot" id="foot"><button class="btn btn-grey" type="button" data-close>닫기</button><button class="btn btn-primary" type="submit" form="job-form">추가</button></div>`;
  sheet.onclick = (e) => {
    if (e.target.closest("[data-close]")) return closeSheet();
    const c = e.target.closest("#nj-track [data-r]");
    if (c) $$("#nj-track [data-r]").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
  };
  $("#job-form").onsubmit = async (e) => {
    e.preventDefault();
    const body = { company: $("#nj-company").value.trim(), title: $("#nj-title").value.trim(), url: $("#nj-url").value.trim(),
      deadline: $("#nj-deadline").value, track: $('#nj-track [aria-pressed="true"]')?.dataset.r || "" };
    if (!body.company || !body.title) return toast("회사와 공고 이름을 적어주세요");
    let j;
    try { j = await api("/api/jobs", { json: body }); } catch (err) { return toast(err.message); }
    await render(); toast("공고를 추가했어요. 추천에 들어갔어요");
    showJob(j.key);
  };
  sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
  setTimeout(() => $("#nj-company").focus(), 250);
}
