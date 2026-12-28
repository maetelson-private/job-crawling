import { CLOSE, SAID, avatar, facts } from "./common.js";
import { $, $$, NEED, S, act, api, can, day, enc, esc, move, toast } from "../lib/core.js";
import { go, render } from "../main.js";
import { DOWN, UP, X_SM, docRow, openMerged } from "../pages/library.js";

// ---------- 시트 열고 닫기 (공고, 문서함, 사이트가 같이 써요) ----------
const BEHIND = ["#topbar", "#view", "#add-job"];   // 시트가 열린 동안 뒤 화면은 초점을 받지 않아요
let opener = null;   // 닫으면 초점이 돌아갈 공고
export function openSheet() {
  const s = $("#sheet");
  if (!s.classList.contains("open")) opener = document.activeElement?.closest?.("[data-key]")?.dataset.key || null;
  s.classList.add("open"); s.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
  BEHIND.forEach((x) => ($(x).inert = true));
}
export async function closeSheet() {
  const s = $("#sheet");
  if (!s.classList.contains("open")) return;
  s.classList.remove("open", "sheet-wide"); s.setAttribute("aria-hidden", "true"); $("#scrim").classList.remove("open");
  BEHIND.forEach((x) => ($(x).inert = false));
  let saved = false;
  try { saved = await flushDraft(); } catch (e) { toast(`저장하지 못했어요: ${e.message}`); }
  if (saved || S.dirty) { S.dirty = false; await render(); }
  if (saved) toast("저장했어요");
  if (opener && !s.classList.contains("open")) $$("#view [data-key]").find((r) => r.dataset.key === opener)?.focus({ preventScroll: true });
}

// ---------- 공고 시트 ----------
// 직무, 제출물 칩과 메모, 다음 일정: 화면에서 먼저 바뀌고 시트를 닫거나 다른 동작을 할 때 저장해요.
// 메모와 일정은 입력을 멈추면 먼저 저장해요.
S.draft = null;
let planT;
export async function flushDraft(beacon = false) {
  const d = S.draft; S.draft = null; clearTimeout(planT);
  if (!d) return false;
  const send = (url, body) => beacon
    ? fetch(url, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    : api(url, { json: body });
  const base = `/api/jobs/${enc(d.key)}`, jobs = [];
  if (d.track) jobs.push([`${base}/track`, { track: d.track }]);
  for (const [field, value] of Object.entries(d.need)) jobs.push([`${base}/need`, { field, value }]);
  if (Object.keys(d.plan).length) jobs.push([`${base}/plan`, d.plan]);
  for (const [url, body] of jobs) { const p = send(url, body); if (!beacon) await p; }
  return jobs.length > 0;
}
window.addEventListener("pagehide", () => flushDraft(true));

function editPlan(patch, now = false) {
  const d = S.draft; if (!d) return;
  Object.assign(d.plan, patch); S.dirty = true; clearTimeout(planT);
  const say = (t) => { const el = $("#plan-state"); if (el) el.textContent = t; };
  planT = setTimeout(async () => {
    const plan = d.plan; d.plan = {};
    try { await api(`/api/jobs/${enc(d.key)}/plan`, { json: plan }); say("저장했어요"); }
    catch (e) { d.plan = { ...plan, ...d.plan }; say(`저장하지 못했어요: ${e.message}`); }
  }, now ? 0 : 600);
}

const CHECK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
const copyBtn = (text) => `<button type="button" class="btn btn-grey btn-sm copy" data-copy="${esc(text)}">복사</button>`;
const link = (url) => `<a class="link" href="${esc(url)}" target="_blank" rel="noopener">${esc(url.replace(/^https?:\/\//, ""))}</a>`;

// 제출 준비: 필수와 선택 제출물을 한 줄씩. 문서함에 있으면 바로 열고, 없으면 문서함으로 가요
function prepRows(j, lib) {
  const need = (k) => S.draft?.need[k] || j[k], track = S.draft?.track || j.track;
  const keys = Object.keys(NEED).filter((k) => ["필수", "선택"].includes(need(k)));
  const unknown = Object.keys(NEED).filter((k) => need(k) === "모름").map((k) => NEED[k][0]);
  const file = (k) => {
    if (k === "need_essay") return ["", ""];
    if (k === "need_portfolio") return lib.portfolio.some((p) => p.common || (p.roles || []).includes(track))
      ? [`${track} 포트폴리오`, `<button type="button" class="btn btn-grey btn-sm" data-merged="${esc(track)}">보기</button>`]
      : ["문서함에 없어요", `<button type="button" class="btn btn-weak btn-sm" data-upload="portfolio">올리러 가기</button>`];
    const r = lib.resumes.find((x) => (x.lang === "en") === (k === "need_resume_en"));
    return r ? [r.name, `<a class="btn btn-grey btn-sm" href="/api/files/${esc(r.file)}" target="_blank">열기</a>`]
      : ["문서함에 없어요", `<button type="button" class="btn btn-weak btn-sm" data-upload="resume">올리러 가기</button>`];
  };
  return keys.map((k) => {
    const [note, action] = file(k), on = (j.docs_done || []).includes(k);
    const sub = [need(k), note].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join(`<i class="dot"></i>`);
    return `<div class="prep-row"><button type="button" class="tick" role="checkbox" aria-checked="${on}" data-doc="${k}">
        <span class="box">${CHECK}</span><span class="main"><b>${NEED[k][0]}</b><span class="meta">${sub}</span></span></button>${action}</div>`;
  }).join("") + (unknown.length ? `<p class="t-weak prep-note">필요한지 아직 모르는 것: ${esc(unknown.join(", "))}. 공고를 보고 아래 제출물에서 골라 주세요</p>` : "");
}

export async function showJob(key, toNext = false) {
  await flushDraft();
  const [j, lib] = await Promise.all([api(`/api/jobs/${enc(key)}`), api("/api/library")]);
  const mine = ["prep", "draft", "sent", "result"].includes(j.status), prepping = ["prep", "draft"].includes(j.status);
  const list = (xs) => xs.map((x) => `<li>${esc(x)}</li>`).join("");
  const no = `<span class="t-weak">공고에 없음</span>`;
  const sheet = $("#sheet"), keys = S.view === "rec" ? S.listKeys || [] : [], at = keys.indexOf(key);
  const applyUrl = j.apply_url && j.apply_url !== j.url ? j.apply_url : "";
  const copyRow = (label, v) => `<dt>${label}</dt><dd class="${v ? "with-copy" : ""}">${v ? `<span>${esc(v)}</span>${copyBtn(v)}` : no}</dd>`;
  sheet.dataset.key = key;
  sheet.classList.remove("sheet-wide");
  sheet.innerHTML = `
    <div class="sheet-head">${avatar(j.company, j.logo, true)}
      <div class="main" style="flex:1;min-width:0"><p class="t-sub" style="margin:0">${esc(j.company)}</p><h2 class="t-title">${esc(j.title)}</h2>
        <p class="sheet-facts">${j.fit == null ? "" : `<b>${j.fit}점</b><i class="dot"></i>`}${facts(j)}</p></div>
      ${at < 0 ? "" : `<span class="sheet-nav"><button class="icon-btn" data-go="${at - 1}" aria-label="이전 공고" ${at ? "" : "disabled"}>${UP}</button><button class="icon-btn" data-go="${at + 1}" aria-label="다음 공고" ${at < keys.length - 1 ? "" : "disabled"}>${DOWN}</button></span>`}
      <button class="icon-btn" data-close aria-label="닫기">${CLOSE}</button></div>
    <div class="sheet-body job-body">
      <div class="track-pick"><span class="t-sub">판정에 쓴 이력</span><div class="chips">${S.meta.roles.map((r) => `<button type="button" class="chip sm" data-track="${r}" aria-pressed="${r === j.track}">${r}</button>`).join("")}</div></div>
      ${prepping ? `<section><h3>제출 준비</h3><div id="prep">${prepRows(j, lib)}</div></section>` : ""}
      ${mine ? `<section><h3>다음 일정과 메모 <span class="t-weak" id="plan-state"></span></h3>
        <div class="plan"><input class="input" type="date" id="next-at" aria-label="다음 일정 날짜" value="${esc(j.next_at)}"><input class="input" id="next-what" aria-label="다음 일정 이름" placeholder="예: 1차 면접" value="${esc(j.next_what)}">
        <textarea class="textarea" id="memo" aria-label="메모" placeholder="담당자, 면접 질문, 다음에 챙길 것">${esc(j.memo)}</textarea></div></section>` : ""}
      ${(j.blockers || []).length ? `<div class="callout callout-yellow"><b>걸리는 점</b><ul>${list(j.blockers)}</ul></div>` : ""}
      ${(j.reasons || []).length ? `<div class="callout callout-grey"><b>잘 맞는 이유</b><ul>${list(j.reasons)}</ul></div>` : ""}
      ${!j.judged && j.source !== "manual" ? `<p class="t-weak" style="margin:0">아직 모델이 공고 본문을 읽지 않았어요. 다음 수집 때 판정돼요.</p>` : ""}
      <section><h3>공고</h3><dl class="kv">
        <dt>공고 원문</dt><dd>${j.url ? link(j.url) : no}</dd>
        ${applyUrl ? `<dt>지원 페이지</dt><dd>${link(applyUrl)}</dd>` : ""}
        <dt>마감</dt><dd>${j.deadline ? day(j.deadline) : "채용 시 마감"}</dd>
        <dt>근무 기간</dt><dd>${j.work_period ? esc(j.work_period) : no}</dd>
      </dl></section>
      <section><h3>제출물</h3>
      <dl class="kv need-kv">${Object.entries(NEED).map(([k, [l]]) => `<dt>${l}</dt>
        <dd><div class="chips">${S.meta.need_values.map((v) => `<button type="button" class="chip sm" data-need="${k}" data-v="${v}" aria-pressed="${j[k] === v}">${v}</button>`).join("")}</div></dd>`).join("")}</dl></section>
      <section><h3>제출 방법</h3>
      <dl class="kv">
        <dt>지원 방법</dt><dd>${j.how_to_apply ? esc(j.how_to_apply) : no}</dd>
        ${j.apply_mode === "site" ? "" : copyRow("받는 곳", (j.apply_to || []).join(", "))}
        ${j.apply_mode === "site" && !j.subject_format ? "" : copyRow("제목 형식", j.subject_format)}
        ${copyRow("파일명", j.filename_format)}
      </dl></section>
      <section><h3>링크</h3>
      <div id="job-links"></div>
      <form class="row link-add" id="link-form">
        <input class="input" id="link-url" placeholder="주소 붙여넣기" inputmode="url" aria-label="링크 주소">
        <input class="input" id="link-name" placeholder="이름 (비워도 돼요)" aria-label="링크 이름">
        <button class="btn btn-grey btn-sm" type="submit">추가</button>
      </form></section>
      ${mine ? `<section><h3>지나온 기록</h3><ol class="events" id="events"></ol></section>` : ""}
    </div>
    <div class="sheet-foot" id="foot"></div>`;
  foot(j);
  drawLinks(key);
  if (mine) drawEvents(key);
  $("#link-form").onsubmit = async (e) => {
    e.preventDefault();
    const url = $("#link-url").value.trim(), name = $("#link-name").value.trim();
    if (!url) return toast("주소를 적어주세요");
    try { await api(`/api/jobs/${enc(key)}/links`, { json: { name, url } }); } catch (err) { return toast(err.message); }
    $("#link-url").value = ""; $("#link-name").value = "";
    drawLinks(key); toast("링크를 달았어요");
  };
  openSheet();
  S.draft = { key, track: null, need: {}, plan: {} };
  const pick = (c, group) => $$(group, sheet).forEach((x) => x.setAttribute("aria-pressed", x === c));
  const redrawPrep = () => { const p = $("#prep"); if (p) p.innerHTML = prepRows(j, lib); };
  sheet.onclick = async (e) => {
    const hit = (sel) => e.target.closest(sel);
    let b;
    if (hit("[data-close]")) return closeSheet();
    if ((b = hit("[data-go]"))) return showJob(keys[+b.dataset.go]);
    if ((b = hit("[data-copy]"))) {
      try { await navigator.clipboard.writeText(b.dataset.copy); toast("복사했어요"); } catch { toast("복사하지 못했어요. 글자를 끌어서 복사해 주세요"); }
      return;
    }
    if ((b = hit("[data-doc]"))) {
      const k = b.dataset.doc, on = b.getAttribute("aria-checked") !== "true";
      b.setAttribute("aria-checked", on);
      j.docs_done = on ? [...(j.docs_done || []), k] : (j.docs_done || []).filter((x) => x !== k);
      return editPlan({ docs_done: j.docs_done }, true);
    }
    if ((b = hit("[data-merged]"))) { await flushDraft(); S.lib = lib; S.order = lib.order || {}; return openMerged(b.dataset.merged); }
    if ((b = hit("[data-upload]"))) { S.libTab = b.dataset.upload; await closeSheet(); return go("library"); }
    if ((b = hit("[data-track]"))) {
      pick(b, "[data-track]"); S.draft.track = b.dataset.track === j.track ? null : b.dataset.track;
      return redrawPrep();
    }
    if ((b = hit("[data-need]"))) {
      const f = b.dataset.need;
      pick(b, `[data-need="${f}"]`);
      if (b.dataset.v === j[f]) delete S.draft.need[f]; else S.draft.need[f] = b.dataset.v;
      return redrawPrep();
    }
  };
  if (mine) {
    $("#next-at").onchange = (e) => editPlan({ next_at: e.target.value }, true);
    $("#next-what").oninput = (e) => editPlan({ next_what: e.target.value });
    $("#memo").oninput = (e) => editPlan({ memo: e.target.value });
  }
  if (toNext && mine) $("#next-at").focus(); else $("[data-close]", sheet).focus({ preventScroll: true });
}

// 언제 어디로 옮겼는지: 새것이 위
async function drawEvents(key) {
  const list = await api(`/api/jobs/${enc(key)}/events`), box = $("#events");
  if (!box || $("#sheet").dataset.key !== key) return;
  const what = (e) => (e.note === "수집" ? "공고가 들어옴" : e.note === "직접 추가" ? "직접 추가함" : e.to_status === "result" ? e.note || "결과" : e.to_label);
  box.innerHTML = list.map((e) => `<li><span>${day(e.at)}</span><b>${esc(what(e))}</b></li>`).join("");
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
  const b = (label, cls, fn) => { const x = document.createElement("button"); x.className = "btn " + cls; x.textContent = label; x.onclick = fn; f.appendChild(x); return x; };
  const again = async () => { await render(); if ($("#sheet").classList.contains("open")) await showJob(j.key); };
  // 추천에서 패스하면 다음 공고를 이어서 보여 줘요
  const pass = async () => {
    await flushDraft();
    const keys = S.view === "rec" ? S.listKeys || [] : [], at = keys.indexOf(j.key), next = at < 0 ? null : keys[at + 1] || keys[at - 1];
    await move(j, "pass", SAID.pass, async (undone) => {
      await render();
      if (undone) return showJob(j.key);
      if (next && S.filter !== "gone") await showJob(next); else await closeSheet();
    });
  };
  const step = (action, msg) => async () => { await flushDraft(); await move(j, action, msg, again); };
  if (can(j, "unpass")) b("되살리기", "btn-grey", async () => { await act(j.key, "unpass"); toast("되살렸어요"); await again(); });
  if (can(j, "pass")) b("패스", "btn-grey", pass);
  const BACK = { prep: "지원 취소", draft: "초안 취소", sent: "제출 취소", result: "결과 취소" };
  if (can(j, "back")) b(BACK[st], "btn-grey", async () => { await flushDraft(); await act(j.key, "back"); toast("한 단계 되돌렸어요"); await again(); });
  if (can(j, "apply")) b("지원하기", "btn-primary", step("apply", SAID.apply));
  if (can(j, "drafted")) b("초안 썼어요", "btn-weak", step("drafted", "초안 확인으로 옮겼어요"));
  if (can(j, "sent")) b("제출했어요", "btn-primary", step("sent", "제출로 옮겼어요"));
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
  openSheet();
  setTimeout(() => $("#nj-company").focus(), 250);
}
