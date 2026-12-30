"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* On GitHub Pages there is no server: the feed comes encrypted (data.enc.json), statuses live
   in this browser's localStorage, and the 문서함 / mail drafts stay on the PC dashboard. */
let STATIC = false;
const LS_STATUS = "jobfeed.status";
function localStatus(key, patch) {
  const all = JSON.parse(localStorage.getItem(LS_STATUS) || "{}");
  if (patch) { all[key] = { ...(all[key] || {}), ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null && v !== undefined)) }; localStorage.setItem(LS_STATUS, JSON.stringify(all)); }
  return all[key] || {};
}
async function api(path, opts = {}) {
  if (STATIC) {
    const m = path.match(/^\/api\/jobs\/(.+)\/status$/);
    if (m) return localStatus(decodeURIComponent(m[1]), opts.json);
    if (path === "/api/career") return localCareer();
    const c = path.match(/^\/api\/career\/(.+)$/);
    if (c) return saveLocalCareer(decodeURIComponent(c[1]), opts.json.text);
    throw new Error("이 기능은 PC 대시보드(python -m dashboard)에서만 돼요");
  }
  const init = { ...opts };
  if (opts.json !== undefined) { init.method = init.method || "POST"; init.headers = { "Content-Type": "application/json" }; init.body = JSON.stringify(opts.json); }
  const r = await fetch(path, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `요청 실패 (${r.status})`);
  return data;
}
const enc = (k) => k.split("/").map(encodeURIComponent).join("/");

let toastT;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600);
}

/* ---------------- state ---------------- */
const S = { data: null, lib: null, view: "jobs", filter: "all", track: "전체", q: "" };
const FILTERS = [
  ["all", "전체"], ["new", "새 공고"], ["yes", "지원 가능"], ["mail", "메일 지원"],
  ["soon", "마감 임박"],
];
// 관심 / 지원완료 are their own tabs in the top bar; there the list shows only those postings
const VIEW_TITLE = { saved: "관심 공고", applied: "지원함" };
// today in Korea; D-day and "past the deadline" use the real date even if the feed is a day old
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const today = () => S.data?.date || kstToday();
const dday = (d) => {
  if (!d) return null;
  const ms = new Date(d + "T00:00:00+09:00") - new Date(today() + "T00:00:00+09:00");
  return Math.round(ms / 86400000);
};
const judge = (j) => (j.llm && j.llm.judge) || {};
const cls = (j) => (j.llm && j.llm.classify) || {};
const isMail = (j) => !!judge(j).apply_by_email && (judge(j).apply_to || []).length > 0;
const deadline = (j) => j.deadline || "";

function closed(j) {
  const end = (judge(j).deadline || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0] || deadline(j);
  return !!end && end < kstToday();
}
function match(j, f) {
  const st = j.status || {};
  if (f !== "hidden" && st.hidden) return false;
  // past the deadline: gone from 공고 and 관심; 지원함 keeps it as a record
  if (f !== "applied" && closed(j)) return false;
  switch (f) {
    case "new": return j.first_seen === today();
    case "yes": return judge(j).eligible === "yes";
    case "mail": return isMail(j);
    case "soon": { const d = dday(deadline(j)); return d !== null && d >= 0 && d <= 3; }
    case "saved": return !!st.saved;
    case "applied": return !!(st.applied || st.drafted);   // 지원함: drafts ready to send + sent
    default: return true;
  }
}
function visible() {
  const q = S.q.trim().toLowerCase();
  const base = S.view === "jobs" ? S.filter : S.view;
  return S.data.jobs.filter((j) => match(j, base)
    && (S.track === "전체" || j.track === S.track)
    && (!q || (j.company + " " + j.title).toLowerCase().includes(q)));
}

/* ---------------- jobs view ---------------- */

function avatar(name, logo) {
  const ch = esc((name || "?").replace(/^\(주\)|^㈜/, "").trim().charAt(0));
  // company logo (CI) from the source when there is one; the first letter shows if it is missing or fails to load
  const img = logo && /^https:\/\//.test(logo)
    ? `<img src="${esc(logo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : "";
  return `<div class="avatar"><span>${ch}</span>${img}</div>`;
}
// CSP forbids inline handlers, so one capturing listener drops logos that fail to load
document.addEventListener("error", (e) => { if (e.target.matches?.(".avatar img")) e.target.remove(); }, true);
function verdictBadge(j) {
  const e = judge(j).eligible;
  if (e === "yes") return `<span class="badge badge-green">지원 가능</span>`;
  if (e === "unclear") return `<span class="badge badge-yellow">확인 필요</span>`;
  if (e === "no") return `<span class="badge badge-grey">요건 미달</span>`;
  return "";
}
// A row carries at most one badge: where the user is with it beats what the model thinks.
function rowBadge(j) {
  const st = j.status || {};
  if (st.applied) return `<span class="badge badge-grey">지원완료</span>`;
  if (st.drafted) return `<span class="badge badge-grey">초안 있음</span>`;
  const e = judge(j).eligible;
  return e === "yes" || e === "unclear" ? verdictBadge(j) : "";
}
const HEART = (on) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>`;
function ddayBadge(j) {
  const d = dday(deadline(j));
  if (d === null) return `<span>상시·채용시</span>`;
  if (d < 0) return `<span>마감</span>`;
  return d <= 3 ? `<span class="urgent">D-${d === 0 ? "DAY" : d}</span>` : `<span>D-${d}</span>`;
}
const SRC = { jasoseol: "자소설", catch: "캐치", linkareer: "링커리어", insightbay: "인사이트베이", kvca: "벤처캐피탈협회", jobkorea: "잡코리아", toss: "토스", ey: "EY한영", pwc: "삼일PwC", kpmg: "삼정KPMG", bcg: "BCG" };

function renderStats() {
  const all = S.data.jobs.filter((j) => !(j.status || {}).hidden && !closed(j));
  const n = (f) => all.filter((j) => match(j, f)).length;
  $("#stats").innerHTML = [
    ["진행 중 공고", all.length], ["지원 가능", n("yes")], ["메일로 지원", n("mail")], ["3일 안에 마감", n("soon")],
  ].map(([k, v]) => `<div class="stat"><span class="t-sub">${k}</span><b>${v}</b></div>`).join("");
  $("#chips").innerHTML = FILTERS.map(([k, label]) =>
    `<button class="chip" aria-pressed="${S.filter === k}" data-f="${k}">${label}<span class="n">${n(k)}</span></button>`).join("");
  $("#tracks").innerHTML = ["전체", ...S.data.roles].map((t) =>
    `<button class="tab" aria-selected="${S.track === t}" data-t="${t}">${t}</button>`).join("");
}

// 지원함 row: 초안만 있으면 '준비됨', 보낸 뒤엔 토글을 켜서 '지원완료'
function boxToggle(j) {
  const on = !!(j.status || {}).applied;
  return `<span class="box-state t-sub">${on ? "지원완료" : "준비됨"}</span>
    <button class="toggle" role="switch" data-sent aria-checked="${on}" aria-label="지원완료로 표시"></button>`;
}
function renderList() {
  const rows = visible();
  if (!rows.length) {
    $("#list").innerHTML = `<div class="empty"><b>조건에 맞는 공고가 없어요</b>필터를 바꾸거나 최신 공고를 받아보세요</div>`;
    return;
  }
  $("#list").innerHTML = rows.map((j) => {
    const saved = !!(j.status || {}).saved;
    const dim = judge(j).eligible === "no" ? " dim" : "";   // 요건 미달: faded instead of a badge
    return `<div class="list-row${dim}" data-key="${esc(j.key)}" tabindex="0"><div class="row-in">
      ${avatar(j.company, j.logo)}
      <div class="main">
        <div class="title">${esc(j.title)}</div>
        <div class="meta">${esc(j.company)}<i class="dot"></i>${ddayBadge(j)}</div>
      </div>
      ${S.view === "applied" ? boxToggle(j) : `${rowBadge(j)}
      <button class="icon-btn heart" data-heart aria-pressed="${saved}" aria-label="${saved ? "관심 해제" : "관심 공고에 담기"}">${HEART(saved)}</button>`}
    </div></div>`;
  }).join("");
}

function renderJobs() {
  const d = S.data;
  $("#feed-date").textContent = `${d.date || "아직 수집 전"} 기준 · ${d.llm_ready ? "모델 판단 켜짐" : STATIC ? "모델 판단 전" : "모델 판단 꺼짐(.env에 ANTHROPIC_API_KEY)"}`;
  const nNew = d.jobs.filter((j) => match(j, "new")).length;
  const inView = S.view === "jobs" ? 0 : d.jobs.filter((j) => match(j, S.view)).length;
  $("#hero-title").textContent = S.view !== "jobs" ? `${VIEW_TITLE[S.view]} ${inView}건`
    : nNew ? `오늘 새 공고 ${nNew}건이 있어요` : "새로 올라온 공고는 없어요";
  $("#stats").hidden = $("#chips").hidden = S.view !== "jobs";
  renderStats(); renderList();
}

async function loadJobs() {
  if (!STATIC) S.data = await api("/api/jobs");
  renderJobs();
}

/* ---------------- static (Pages) mode ---------------- */
// The password itself is never stored. "Remember" keeps a non-extractable PBKDF2 key in
// IndexedDB: page scripts can use it to decrypt, but cannot read the password back out of it.
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const KEY_DB = "jobfeed", KEY_STORE = "keys", CAREER_STORE = "career";
function keyDb(mode, fn, store = KEY_STORE) {
  return new Promise((res, rej) => {
    const open = indexedDB.open(KEY_DB, 2);
    open.onupgradeneeded = () => {
      for (const name of [KEY_STORE, CAREER_STORE]) if (!open.result.objectStoreNames.contains(name)) open.result.createObjectStore(name);
    };
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(store, mode), r = fn(tx.objectStore(store));
      tx.oncomplete = () => { open.result.close(); res(r && r.result); };
      tx.onerror = () => rej(tx.error);
    };
  });
}
const savedKey = () => keyDb("readonly", (st) => st.get("base")).catch(() => null);
const saveKey = (k) => keyDb("readwrite", (st) => st.put(k, "base"));
const forgetKey = () => keyDb("readwrite", (st) => st.delete("base")).catch(() => {});
const baseKey = (password) =>
  crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
async function decryptFeed(box, base) {
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: b64(box.salt), iterations: box.iter },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(box.iv) }, key, b64(box.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}
// 이력 on Pages: the notes come inside the encrypted feed (from the FEED_CAREER secret). Edits are kept
// in this browser's IndexedDB as { text, base, updated }; the PC files stay the source of the judge.
const careerDb = (mode, fn) => keyDb(mode, fn, CAREER_STORE);
const nowStamp = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace("T", " ");
async function localCareer() {
  const site = S.data?.career || [];
  const local = (await careerDb("readonly", (st) => st.getAll()).catch(() => [])) || [];
  const byRole = Object.fromEntries(local.map((x) => [x.role, x]));
  const files = site.map((f) => {
    const l = byRole[f.role];
    return l ? { ...f, text: l.text, updated: l.updated, local: true, stale: l.base !== f.text } : { ...f, local: false };
  });
  return { files, sync: { state: "local" } };
}
async function saveLocalCareer(role, text) {
  const site = (S.data?.career || []).find((f) => f.role === role);
  if (!site) throw new Error("이 이력은 아직 사이트에 없어요");
  const rec = { role, text, base: site.text, updated: nowStamp() };
  if (text === site.text) await careerDb("readwrite", (st) => st.delete(role));
  else await careerDb("readwrite", (st) => st.put(rec, role));
  return { ...site, text, updated: rec.updated, local: text !== site.text, stale: false, sync: { state: "local" } };
}
async function unlock(base, remember) {
  const box = await (await fetch("data.enc.json", { cache: "no-store" })).json();
  const data = await decryptFeed(box, base);           // throws on a wrong password
  for (const j of data.jobs) { const st = localStatus(j.key); j.status = st; if (st.track) j.track = st.track; }
  S.data = data;
  if (remember) await saveKey(base);
  $("#lock").hidden = true; $("#view-jobs").hidden = false;
  renderJobs();
}
async function boot() {
  try { STATIC = !!(await (await fetch("site.json", { cache: "no-store" })).json()).static; } catch { STATIC = false; }
  if (!STATIC) return loadJobs().catch((e) => { $("#hero-title").textContent = "공고를 불러오지 못했어요"; toast(e.message); });
  document.body.classList.add("static");
  localStorage.removeItem("jobfeed.pw"); sessionStorage.removeItem("jobfeed.pw");  // older builds kept the raw password
  $("#view-jobs").hidden = true; $("#lock").hidden = false;
  const base = await savedKey();
  if (base) { try { return await unlock(base, false); } catch { await forgetKey(); } }
  setTimeout(() => $("#lock-pw").focus(), 50);
}

/* ---------------- detail sheet ---------------- */
function openSheet(el) { el.classList.add("open"); el.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open"); }
function closeSheets() { $$(".sheet").forEach((s) => { s.classList.remove("open"); s.setAttribute("aria-hidden", "true"); }); $("#scrim").classList.remove("open"); }

function showJob(key) {
  const j = S.data.jobs.find((x) => x.key === key); if (!j) return;
  const jd = judge(j), c = cls(j), st = j.status || {};
  const list = (xs) => (xs || []).map((x) => `<li>${esc(x)}</li>`).join("");
  $("#sheet").innerHTML = `
    <div class="sheet-head">
      ${avatar(j.company, j.logo)}
      <div class="main" style="flex:1;min-width:0"><p class="t-sub" style="margin:0">${esc(j.company)}</p><h2 class="t-title">${esc(j.title)}</h2></div>
      <button class="icon-btn" data-close aria-label="닫기"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </div>
    <div class="sheet-body stack">
      <div class="row" style="flex-wrap:wrap">${verdictBadge(j)} ${isMail(j) ? '<span class="badge badge-grey">메일 지원</span>' : ""} <span class="badge badge-grey">${esc(j.track)}</span> ${c.role_family ? `<span class="badge badge-grey">${esc(c.role_family)}</span>` : ""}</div>
      ${jd.fit_reasons?.length ? `<div class="callout callout-grey"><b>잘 맞는 이유</b><ul>${list(jd.fit_reasons)}</ul></div>` : ""}
      ${jd.blockers?.length ? `<div class="callout callout-yellow"><b>걸리는 점</b><ul>${list(jd.blockers)}</ul></div>` : ""}
      <dl class="kv">
        <dt>적합도</dt><dd>${jd.fit_score ?? "-"}${jd.fit_score != null ? " / 100" : ""}</dd>
        <dt>마감</dt><dd>${esc(jd.deadline || j.deadline || "채용시 마감")}</dd>
        <dt>근무 기간</dt><dd>${esc(jd.work_period || "-")}</dd>
        <dt>지원 방법</dt><dd>${esc(jd.how_to_apply || "-")}</dd>
        ${(jd.apply_to || []).length ? `<dt>받는 곳</dt><dd>${esc(jd.apply_to.join(", "))}</dd>` : ""}
        ${jd.subject_format ? `<dt>제목 형식</dt><dd>${esc(jd.subject_format)}</dd>` : ""}
        ${jd.filename_format ? `<dt>파일명</dt><dd>${esc(jd.filename_format)}</dd>` : ""}
        <dt>직무 분류</dt><dd><select class="select" data-track>${S.data.roles.map((r) => `<option ${r === j.track ? "selected" : ""}>${r}</option>`).join("")}</select></dd>
        <dt>출처</dt><dd>${SRC[j.source] || j.source} · ${esc(j.first_seen || "")} 수집</dd>
      </dl>
      ${!jd.eligible ? `<p class="t-weak">아직 모델이 공고 본문을 읽지 않았어요. ${c.note ? "분류 메모: " + esc(c.note) : ""}</p>` : ""}
    </div>
    <div class="sheet-foot">
      <button class="btn btn-grey" data-act="saved">${st.saved ? "관심 해제" : "관심"}</button>
      <button class="btn btn-grey" data-act="applied">${st.applied ? "지원완료 취소" : "지원완료"}</button>
      <button class="btn btn-grey" data-act="hidden">${st.hidden ? "다시 보기" : "숨기기"}</button>
      <span class="spacer"></span>
      <a class="btn ${STATIC ? "btn-primary" : "btn-weak"}" href="${esc(j.url)}" target="_blank" rel="noopener">공고 열기</a>
      ${STATIC ? "" : `<button class="btn btn-primary" data-act="draft">메일 초안 만들기</button>`}
    </div>`;
  const sheet = $("#sheet");
  sheet.dataset.key = key;
  openSheet(sheet);
}

$("#sheet").addEventListener("click", async (e) => {
  const key = $("#sheet").dataset.key;
  if (e.target.closest("[data-close]")) return closeSheets();
  const act = e.target.closest("[data-act]")?.dataset.act; if (!act) return;
  if (act === "draft") return openDraft(key);
  const j = S.data.jobs.find((x) => x.key === key);
  const val = !(j.status || {})[act];
  j.status = await api(`/api/jobs/${enc(key)}/status`, { json: { [act]: val } });
  renderJobs(); showJob(key);
  toast({ saved: val ? "관심 공고에 담았어요" : "관심에서 뺐어요", applied: val ? "지원완료로 옮겼어요" : "지원완료에서 뺐어요", hidden: val ? "목록에서 숨겼어요" : "다시 보이게 했어요" }[act]);
});
$("#sheet").addEventListener("change", async (e) => {
  if (!e.target.matches("[data-track]")) return;
  const key = $("#sheet").dataset.key;
  const j = S.data.jobs.find((x) => x.key === key);
  j.status = await api(`/api/jobs/${enc(key)}/status`, { json: { track: e.target.value } });
  j.track = e.target.value; renderJobs(); toast(STATIC ? `${j.track}로 분류했어요` : `${j.track} 포트폴리오를 쓸게요`);
});

/* ---------------- draft sheet ---------------- */
async function openDraft(key) {
  const j = S.data.jobs.find((x) => x.key === key);
  const el = $("#draft"); el.dataset.key = key;
  if (!S.lib) S.lib = await api("/api/library");
  const jd = judge(j);
  const wantLang = jd.resume_language === "en" ? "en" : jd.resume_language === "ko" ? "ko" : null;
  const resumes = S.lib.resumes;
  const pick = resumes.find((r) => r.lang === wantLang) || resumes[0];
  const hasPieces = S.lib.portfolio.some((p) => p.common || (p.roles || []).includes(j.track));
  el.innerHTML = `
    <div class="sheet-head"><div style="flex:1"><p class="t-sub" style="margin:0">${esc(j.company)}</p><h2 class="t-title">메일 초안</h2></div>
      <button class="icon-btn" data-close aria-label="닫기"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="sheet-body stack">
      ${S.data.mail_ready ? "" : `<p class="warn">.env에 MAIL_ADDRESS와 MAIL_APP_PASSWORD가 없어서 임시보관함에 저장할 수 없어요. 초안은 만들 수 있어요.</p>`}
      <div class="draft-attach">
        <span class="t-sub">첨부</span>
        <div class="attach"><div class="pdf-ic">PDF</div><div class="main">
          ${resumes.length ? `<select class="select" id="d-resume">${resumes.map((r) => `<option value="${r.id}" ${r === pick ? "selected" : ""}>${esc(r.name)} (${r.lang === "en" ? "영문" : "국문"})</option>`).join("")}</select>`
            : `<span class="warn">문서함에 이력서를 먼저 올려주세요</span>`}
          ${wantLang ? `<p class="t-weak" style="margin:4px 0 0">공고가 ${wantLang === "en" ? "영문" : "국문"} 이력서를 원해요</p>` : ""}</div></div>
        <div class="attach"><div class="pdf-ic">PDF</div><div class="main"><b>${esc(j.track)} 포트폴리오</b>
          <p class="t-weak" style="margin:2px 0 0">${hasPieces ? "공통 + " + esc(j.track) + " 조각을 합쳐서 붙여요" : "이 직무에 넣을 조각이 아직 없어요"}</p></div>
          <button class="toggle" role="switch" id="d-port" aria-checked="${hasPieces && jd.wants_portfolio !== false}" ${hasPieces ? "" : "disabled"}></button></div>
      </div>
      <div id="d-form"><div class="load"><div class="spin"></div>공고를 읽고 초안을 쓰는 중이에요</div></div>
    </div>
    <div class="sheet-foot"><span class="spacer"></span>
      <button class="btn btn-grey" data-close>닫기</button>
      <button class="btn btn-primary" id="d-save" disabled>임시보관함에 저장</button></div>`;
  openSheet(el);
  $("#d-port", el).addEventListener("click", (e) => { const t = e.currentTarget; t.setAttribute("aria-checked", t.getAttribute("aria-checked") !== "true"); });
  try {
    const d = await api(`/api/jobs/${enc(key)}/prepare`, { json: { portfolio: $("#d-port").getAttribute("aria-checked") === "true" } });
    $("#d-form").innerHTML = `<div class="stack">
      ${d.note ? `<p class="warn">${esc(d.note)}</p>` : ""}
      <label class="field"><span>받는 사람</span><input class="input" id="d-to" value="${esc((d.to || []).join(", "))}"></label>
      ${(d.cc || []).length ? `<label class="field"><span>참조</span><input class="input" id="d-cc" value="${esc(d.cc.join(", "))}"></label>` : `<input type="hidden" id="d-cc" value="">`}
      <label class="field"><span>제목</span><input class="input" id="d-subject" value="${esc(d.subject)}"></label>
      <label class="field"><span>본문</span><textarea class="textarea" id="d-body">${esc(d.body)}</textarea></label>
      <div class="row wrap"><label class="field grow"><span>이력서 파일명</span><input class="input" id="d-rname" value="${esc(d.resume_filename)}"></label>
        <label class="field grow"><span>포트폴리오 파일명</span><input class="input" id="d-pname" value="${esc(d.portfolio_filename)}"></label></div>
      ${/\[확인 필요\]/.test(d.body + d.subject) ? `<p class="warn">[확인 필요] 표시를 채운 뒤 저장해주세요.</p>` : ""}</div>`;
    $("#d-save").disabled = !resumes.length || !S.data.mail_ready;
  } catch (err) {
    $("#d-form").innerHTML = `<p class="warn">${esc(err.message)}</p>`;
  }
}

$("#draft").addEventListener("click", async (e) => {
  if (e.target.closest("[data-close]")) { $("#draft").classList.remove("open"); return; }
  if (!e.target.closest("#d-save")) return;
  const key = $("#draft").dataset.key;
  const j = S.data.jobs.find((x) => x.key === key);
  const split = (v) => v.split(/[,;\s]+/).filter(Boolean);
  const body = {
    to: split($("#d-to").value), cc: split($("#d-cc").value), subject: $("#d-subject").value, body: $("#d-body").value,
    resume_id: $("#d-resume")?.value, resume_filename: $("#d-rname").value,
    portfolio_role: $("#d-port").getAttribute("aria-checked") === "true" ? j.track : null, portfolio_filename: $("#d-pname").value,
  };
  if (/\[확인 필요\]/.test(body.subject + body.body)) return toast("[확인 필요] 표시를 먼저 채워주세요");
  const btn = $("#d-save"); btn.disabled = true; btn.textContent = "저장하는 중";
  try {
    await api(`/api/jobs/${enc(key)}/draft`, { json: body });
    j.status = { ...(j.status || {}), drafted: true };
    closeSheets(); renderJobs(); toast("Gmail 임시보관함에 별표를 달아 저장했어요");
  } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = "임시보관함에 저장"; }
});

/* ---------------- library ---------------- */
// IA: what gets attached (이력서, 직무별 포트폴리오) above the raw material (전체 조각). Adding is one sheet:
// kind -> destination -> name -> file, so "where it goes" is decided before the file is picked.
S.role = null;
const byOrder = (a, b) => (a.order || 0) - (b.order || 0);
function piecesFor(role) {
  const P = S.lib.portfolio;
  return { common: P.filter((p) => p.common).sort(byOrder), own: P.filter((p) => !p.common && (p.roles || []).includes(role)).sort(byOrder) };
}
function roleChips(selected, sm = false, common = false) {
  return `<button type="button" class="chip ${sm ? "sm" : ""}" data-common aria-pressed="${common}">공통</button>` +
    S.lib.roles.map((r) => `<button type="button" class="chip ${sm ? "sm" : ""}" data-role="${r}" aria-pressed="${selected.includes(r)}">${r}</button>`).join("");
}
const fileRow = (inner, actions, attrs = "") => `<div class="list-row" ${attrs}><div class="pdf-ic">PDF</div><div class="main">${inner}</div>${actions}</div>`;
const viewBtn = (f) => `<a class="btn btn-grey btn-sm" href="/api/files/${f}" target="_blank">보기</a>`;
function renderLibrary() {
  const L = S.lib;
  if (!S.role || !L.roles.includes(S.role)) S.role = L.roles[0];
  $("#lib-summary").textContent = `이력서 ${L.resumes.length}개 · 포트폴리오 조각 ${L.portfolio.length}개`;

  $("#resumes").innerHTML = L.resumes.length ? L.resumes.map((r) => fileRow(
    `<div class="title">${esc(r.name)}</div><div class="meta"><span class="badge badge-grey">${r.lang === "en" ? "영문" : "국문"}</span></div>`,
    viewBtn(r.file) + `<button class="btn btn-danger btn-sm" data-del="resume/${r.id}">삭제</button>`)).join("")
    : `<div class="empty"><b>올린 이력서가 없어요</b>국문과 영문을 하나씩 올려두면 공고 언어에 맞춰 골라요<button class="btn btn-weak btn-sm" data-add="resume">이력서 추가</button></div>`;

  $("#role-tabs").innerHTML = L.roles.map((r) => {
    const n = piecesFor(r); return `<button class="tab" role="tab" data-r="${r}" aria-selected="${r === S.role}">${r} <span class="n">${n.common.length + n.own.length}</span></button>`;
  }).join("");
  const { common, own } = piecesFor(S.role);
  const total = common.length + own.length;
  $("#role-status").innerHTML = !total ? ""
    : !own.length ? `<div class="callout callout-yellow">${S.role} 조각이 아직 없어서 공통 조각만 들어가요</div>`
    : `<p class="t-sub status-line">${total}개 조각이 이 순서로 합쳐져요</p>`;
  const ordered = (list, group) => list.map((p, i) => fileRow(
    `<div class="title">${esc(p.title)}</div><div class="meta"><span class="badge badge-grey">${group === "common" ? "공통" : S.role}</span></div>`,
    `<button class="icon-btn" data-move="-1" ${i === 0 ? "disabled" : ""} aria-label="위로"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></button><button class="icon-btn" data-move="1" ${i === list.length - 1 ? "disabled" : ""} aria-label="아래로"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>` + viewBtn(p.file),
    `data-piece="${p.id}" data-group="${group}"`)).join("");
  $("#role-pieces").innerHTML = total ? ordered(common, "common") + ordered(own, "own")
    : `<div class="empty"><b>${S.role} 포트폴리오에 들어갈 조각이 없어요</b>공통 조각이나 ${S.role} 조각을 추가해주세요</div>`;
  $("#role-build").disabled = !total;

  const all = [...L.portfolio].sort((a, b) => (b.common ? 1 : 0) - (a.common ? 1 : 0) || byOrder(a, b));
  $("#pieces").innerHTML = all.length ? all.map((p) => fileRow(
    `<div class="title">${esc(p.title)}</div><div class="role-chips">${roleChips(p.roles || [], true, !!p.common)}</div>`,
    viewBtn(p.file) + `<button class="btn btn-danger btn-sm" data-del="portfolio/${p.id}">삭제</button>`, `data-piece="${p.id}"`)).join("")
    : `<div class="empty"><b>포트폴리오 조각이 없어요</b>표지·자기소개는 공통으로, 프로젝트는 직무를 골라 올려주세요<button class="btn btn-weak btn-sm" data-add="portfolio">조각 추가</button></div>`;
}
async function loadLibrary() { S.lib = await api("/api/library"); renderLibrary(); }

async function movePiece(row, dir) {
  const { common, own } = piecesFor(S.role);
  const list = row.dataset.group === "common" ? common : own;
  const i = list.findIndex((p) => p.id === row.dataset.piece), j = i + dir;
  if (j < 0 || j >= list.length) return;
  const reordered = [...list]; [reordered[i], reordered[j]] = [reordered[j], reordered[i]];
  await api("/api/library/portfolio/reorder", { json: { ids: reordered.map((p) => p.id) } });
  await loadLibrary();
}

$("#view-library").addEventListener("click", async (e) => {
  const t = e.target;
  const del = t.closest("[data-del]")?.dataset.del;
  if (del) {
    if (!confirm("이 파일을 문서함에서 지울까요? 되돌릴 수 없어요.")) return;
    await api(`/api/library/${del}`, { method: "DELETE" }); await loadLibrary(); return toast("지웠어요");
  }
  const r = t.closest("[data-r]")?.dataset.r; if (r) { S.role = r; return renderLibrary(); }
  const mv = t.closest("[data-move]"); if (mv) return movePiece(mv.closest("[data-piece]"), Number(mv.dataset.move)).catch((err) => toast(err.message));
  const add = t.closest("[data-add]")?.dataset.add; if (add) return openAdd(add);
  if (t.closest("#add-open")) return openAdd("portfolio");
  if (t.closest("#role-add")) return openAdd("portfolio", S.role);
  if (t.closest("#role-build")) {
    try { const res = await api(`/api/portfolio/${encodeURIComponent(S.role)}`, { method: "POST" }); window.open(res.url, "_blank"); toast(`${S.role} 포트폴리오 ${res.pieces.length}개 조각을 합쳤어요`); }
    catch (err) { toast(err.message); }
    return;
  }
  const chip = t.closest("#pieces .chip");
  if (chip) {
    chip.setAttribute("aria-pressed", chip.getAttribute("aria-pressed") !== "true");
    const row = chip.closest("[data-piece]");
    const roles = $$(".chip[data-role]", row).filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.role);
    const common = $(".chip[data-common]", row).getAttribute("aria-pressed") === "true";
    if (!roles.length && !common) { chip.setAttribute("aria-pressed", "true"); return toast("공통이나 직무를 하나는 골라야 해요"); }
    await api(`/api/library/portfolio/${row.dataset.piece}`, { method: "PATCH", json: { roles, common } });
    await loadLibrary();
  }
});

/* add sheet */
const ADD = { kind: "portfolio", lang: "ko" };
function setSeg(box, attr, val) { $$(`[data-${attr}]`, box).forEach((b) => b.setAttribute("aria-selected", b.dataset[attr] === val)); }
function openAdd(kind, role) {
  const form = $("#add-form"); form.reset(); resetDrop();
  ADD.kind = kind; ADD.lang = "ko";
  $("#add-roles").innerHTML = roleChips(role ? [role] : [], false, false);
  syncAdd(); openSheet($("#add")); setTimeout(() => $("#add-name").focus(), 250);
}
function syncAdd() {
  setSeg($("#add-kind"), "kind", ADD.kind); setSeg($("#add-lang"), "lang", ADD.lang);
  $$("#add-form [data-for]").forEach((f) => { f.hidden = f.dataset.for !== ADD.kind; });
  $("#add-name").placeholder = ADD.kind === "resume" ? "예: 영문 이력서 v2" : "예: 롯데마트 3040 파일럿 전략";
}
$("#add").addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) return closeSheets();
  const k = e.target.closest("[data-kind]")?.dataset.kind; if (k) { ADD.kind = k; return syncAdd(); }
  const l = e.target.closest("[data-lang]")?.dataset.lang; if (l) { ADD.lang = l; return syncAdd(); }
  const chip = e.target.closest("#add-roles .chip"); if (chip) chip.setAttribute("aria-pressed", chip.getAttribute("aria-pressed") !== "true");
});
const drop = $("#add [data-drop]"), fileIn = $("input[type=file]", drop), DROP_LABEL = drop.firstChild.textContent;
function resetDrop() { drop.firstChild.textContent = DROP_LABEL; drop.classList.remove("has"); }
function showFile() {
  const f = fileIn.files[0]; drop.firstChild.textContent = f ? `✓ ${f.name}` : DROP_LABEL; drop.classList.toggle("has", !!f);
  if (f && !$("#add-name").value) $("#add-name").value = f.name.replace(/\.pdf$/i, "");
}
fileIn.addEventListener("change", showFile);
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); fileIn.files = e.dataTransfer.files; showFile(); });
$("#add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(), file = fileIn.files[0], name = $("#add-name").value.trim();
  if (!name) return toast("이름을 적어주세요");
  if (!file) return toast("PDF 파일을 골라주세요");
  fd.set("file", file);
  let path;
  if (ADD.kind === "resume") { path = "/api/library/resume"; fd.set("name", name); fd.set("lang", ADD.lang); }
  else {
    const roles = $$("#add-roles .chip[data-role]").filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.role);
    const common = $("#add-roles .chip[data-common]").getAttribute("aria-pressed") === "true";
    if (!roles.length && !common) return toast("넣을 곳을 하나 이상 골라주세요");
    const last = Math.max(0, ...S.lib.portfolio.map((p) => p.order || 0));
    path = "/api/library/portfolio"; fd.set("title", name); fd.set("common", common); fd.set("roles", roles.join(",")); fd.set("order", last + 10);
  }
  try { await api(path, { method: "POST", body: fd }); closeSheets(); await loadLibrary(); toast("올렸어요"); }
  catch (err) { toast(err.message); }
});

/* ---------------- career notes (PC only) ---------------- */
// Notion-style editor (Milkdown, vendored in static/vendor, built from dashboard/editor).
// '원문' shows the same markdown as plain text. Files stay markdown on disk.
const CAR = { files: [], role: "공통", dirty: false, mode: "edit", text: "", ed: null, loading: null };
function loadEditorLib() {
  if (window.CareerEditor) return Promise.resolve();
  return CAR.loading ||= new Promise((ok, fail) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/editor.css"; document.head.append(css);
    const js = document.createElement("script"); js.src = "vendor/editor.js"; js.onload = ok; js.onerror = () => fail(new Error("편집기를 불러오지 못했어요"));
    document.head.append(js);
  });
}
async function loadCareer() {
  await saveCareer();
  const [res] = await Promise.all([api("/api/career"), loadEditorLib().catch((e) => toast(e.message))]);
  CAR.files = res.files; CAR.sync = res.sync;
  if (STATIC && !CAR.files.length) {
    $("#career-tabs").innerHTML = ""; $("#career-editor").innerHTML = "";
    return careerMeta("아직 사이트에 올라온 이력이 없어요. PC 대시보드에서 이력을 저장하면 다음 배포부터 보여요");
  }
  if (!CAR.files.some((f) => f.role === CAR.role)) CAR.role = CAR.files[0].role;
  renderCareer();
}
// autosave: write 1s after the last keystroke; tab switches and closing flush first
function syncNote() {
  const y = CAR.sync || {}, role = CAR.role;
  if (role === "전체 자료") return " · 판정에는 안 쓰여요";
  if (y.state === "local") return " · 이 브라우저에만 저장돼요. 판정에 반영하려면 PC 대시보드에서 고쳐 주세요";
  return { pending: " · 잠시 뒤 판정에 반영", syncing: " · 판정에 반영 중", ok: ` · 판정 반영 ${y.at}`, off: " · 판정 반영 꺼짐", error: ` · 판정 반영 실패: ${y.error}` }[y.state] || "";
}
function careerMeta(text) { $("#career-meta").textContent = text; }
function markDirty(text) {
  CAR.text = text; CAR.dirty = true; careerMeta("입력 중…");
  clearTimeout(CAR.timer); CAR.timer = setTimeout(saveCareer, 1000);
}
async function saveCareer() {
  clearTimeout(CAR.timer);
  if (CAR.ed) {        // the editor reports changes after a short delay: read it now
    const md = CAR.ed.markdown();
    if (md !== CAR.last) { CAR.last = md; CAR.text = md; CAR.dirty = true; }
  }
  if (!CAR.dirty) return CAR.saving;
  if (CAR.saving) { await CAR.saving; return saveCareer(); }   // one write at a time
  const role = CAR.role, text = CAR.text;
  CAR.dirty = false; careerMeta("저장 중…");
  CAR.saving = api(`/api/career/${enc(role)}`, { method: "PUT", json: { text } })
    .then((f) => {
      CAR.files = CAR.files.map((x) => (x.role === f.role ? f : x));
      CAR.sync = f.sync; careerButtons();
      if (role === CAR.role && !CAR.dirty) careerMeta(`${f.file} · ${f.updated.slice(11)} 자동 저장됨${syncNote()}`);
    })
    .catch((err) => {
      if (role === CAR.role) { CAR.dirty = true; careerMeta("저장하지 못했어요. 다시 시도할게요"); CAR.timer = setTimeout(saveCareer, 5000); }
      toast(err.message);
    })
    .finally(() => { CAR.saving = null; });
  return CAR.saving;
}
async function mountEditor() {
  const host = $("#career-editor");
  if (CAR.ed) { CAR.ed.destroy(); CAR.ed = null; }
  host.innerHTML = "";
  if (!window.CareerEditor) { setCareerMode("raw"); return; }
  const role = CAR.role;
  const ed = await window.CareerEditor.create(host, CAR.text, (md) => { if (CAR.ed === ed && md !== CAR.last) { CAR.last = md; markDirty(md); } });
  if (role !== CAR.role || CAR.mode !== "edit") { ed.destroy(); return; }
  CAR.ed = ed; CAR.last = ed.markdown();   // what the editor would write for the untouched file
}
function setCareerMode(mode) {
  CAR.mode = mode;
  document.querySelectorAll("#career-mode [data-mode]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));
  const raw = mode === "raw";
  $("#career-editor").hidden = raw; $("#career-text").hidden = !raw;
  if (raw) { if (CAR.ed) { saveCareer(); CAR.ed.destroy(); CAR.ed = null; } $("#career-text").value = CAR.text; $("#career-text").focus(); }
  else mountEditor();
}
function renderCareer() {
  $("#career-tabs").innerHTML = CAR.files.map((f) =>
    `<button class="tab" role="tab" aria-selected="${f.role === CAR.role}" data-role="${esc(f.role)}">${esc(f.role)}</button>`).join("");
  const f = CAR.files.find((x) => x.role === CAR.role) || {};
  CAR.text = f.text || "";
  $("#career-text").placeholder = `${CAR.role} 이력을 마크다운으로 적어 주세요`;
  careerMeta((f.updated ? `${f.file} · ${f.updated} 저장됨` : `${f.file || ""}${STATIC ? "" : " · 아직 없음"}`) + syncNote()
    + (f.stale ? " · PC에서 이력이 바뀌었어요. 되돌리면 새 버전을 받아요" : ""));
  careerButtons();
  CAR.dirty = false;
  setCareerMode(CAR.mode);
}
$("#career-mode").addEventListener("click", (e) => { const m = e.target.closest("[data-mode]")?.dataset.mode; if (m && m !== CAR.mode) setCareerMode(m); });
$("#career-tabs").addEventListener("click", (e) => {
  const r = e.target.closest("[data-role]")?.dataset.role; if (!r || r === CAR.role) return;
  saveCareer().then(() => { CAR.role = r; renderCareer(); });
});
$("#career-text").addEventListener("input", () => markDirty($("#career-text").value));
function careerButtons() {
  const f = CAR.files.find((x) => x.role === CAR.role) || {};
  $("#career-reset").hidden = !(STATIC && f.local);
}
$("#career-reset").addEventListener("click", async () => {
  clearTimeout(CAR.timer); CAR.dirty = false;
  await careerDb("readwrite", (st) => st.delete(CAR.role));
  const res = await localCareer(); CAR.files = res.files;
  renderCareer(); toast("PC 버전으로 되돌렸어요");
});
$("#career-export").addEventListener("click", async () => {
  await saveCareer();
  const f = CAR.files.find((x) => x.role === CAR.role) || {};
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([CAR.text], { type: "text/markdown;charset=utf-8" }));
  a.download = f.file || `${CAR.role}.md`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "s" && !$("#view-career").hidden) { e.preventDefault(); saveCareer(); }
});
document.addEventListener("visibilitychange", () => { if (document.hidden) saveCareer(); });
window.addEventListener("beforeunload", (e) => { if (CAR.dirty) { e.preventDefault(); e.returnValue = ""; } });

/* ---------------- 바로 지원 (PC only) ---------------- */
// Postings that only want an email with resume (+ portfolio). 진행 runs the steps in order on the PC and
// leaves a Gmail draft; the page then lists only what the person still has to do. Nothing is sent.
const TODO = { data: null, timer: null };
const STEP_IC = { wait: "○", doing: "◐", ok: "✓", skip: "–", stop: "!", error: "✕" };
async function loadTodo() {
  clearTimeout(TODO.timer);
  try { TODO.data = await api("/api/todo"); } catch (err) { return toast(err.message); }
  renderTodo();
  const d = TODO.data;
  if (!$("#view-todo").hidden && (d.running || d.warming)) TODO.timer = setTimeout(loadTodo, 1500);
  else if (S.data && d.todo.some((r) => !(S.data.jobs.find((j) => j.key === r.key)?.status || {}).drafted)) loadJobs();
}
function todoRow(r, right) {
  return `<div class="list-row todo-row" data-tkey="${esc(r.key)}"><div class="row-in">
    ${avatar(r.company, r.logo)}
    <div class="main"><div class="title">${esc(r.title)}</div>
      <div class="meta">${esc(r.company)}<i class="dot"></i>${esc(r.track || "")}${r.deadline ? `<i class="dot"></i>마감 ${esc(r.deadline)}` : ""}</div>
      ${r.run ? `<ol class="steps">${r.run.steps.map((s) => `<li class="st-${s.state}" title="${esc(s.note)}"><span aria-hidden="true">${STEP_IC[s.state]}</span>${esc(s.name)}${s.note && s.state !== "ok" ? ` · ${esc(s.note)}` : ""}</li>`).join("")}</ol>` : ""}
      ${r.todo?.length && right === "sent" ? `<ul class="todo-list">${r.todo.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    </div>${right === "run" ? `<span class="t-weak prep">${r.prepared ? "문안 준비됨" : TODO.data.warming ? "문안 쓰는 중" : "진행 때 작성"}</span>
      <button class="btn btn-weak btn-sm" data-run ${TODO.data.queue.includes(r.key) ? "disabled" : ""}>${TODO.data.queue.includes(r.key) ? "진행 중" : "진행"}</button>`
    : right === "sent" ? `<a class="btn btn-weak btn-sm" href="https://mail.google.com/mail/u/0/#drafts" target="_blank" rel="noopener">Gmail 열기</a>
      <button class="btn btn-grey btn-sm" data-sentbtn>보냈어요</button>`
    : `<a class="btn btn-weak btn-sm" href="${esc(r.url)}" target="_blank" rel="noopener">공고 열기</a>`}
  </div></div>`;
}
function renderTodo() {
  const d = TODO.data;
  $("#todo-title").textContent = d.auto.length ? `바로 지원할 수 있는 공고 ${d.auto.length}건` : "바로 지원할 공고가 없어요";
  const warn = [!d.llm_ready && ".env에 ANTHROPIC_API_KEY가 없어 기본 문안만 써요", !d.mail_ready && ".env에 MAIL_ADDRESS·MAIL_APP_PASSWORD가 있어야 임시보관함에 넣을 수 있어요", d.warm_error && `문안 작성 실패: ${d.warm_error}`].filter(Boolean);
  $("#todo-auto").innerHTML = `<div class="row sec-head"><div><h2 class="t-heading">진행하면 알아서 해요</h2>
      <p class="t-sub">${d.steps.join(" → ")}. 보내지는 않아요</p></div><span class="spacer"></span>
      ${d.auto.length ? `<button class="btn btn-primary btn-sm" data-runall ${d.running ? "disabled" : ""}>${d.running ? `진행 중 (${d.queue.length}건 남음)` : `${d.auto.length}건 모두 진행`}</button>` : ""}</div>
    ${warn.map((w) => `<p class="warn">${esc(w)}</p>`).join("")}
    ${d.auto.length ? d.auto.map((r) => todoRow(r, "run")).join("") : `<div class="empty"><b>지금은 없어요</b>메일·서류만 내는 공고가 들어오면 여기에 모여요</div>`}`;
  $("#todo-mine").innerHTML = `<div class="row sec-head"><div><h2 class="t-heading">내가 마지막으로 할 일 ${d.todo.length}건</h2>
      <p class="t-sub">임시보관함 초안을 확인하고 보내면 돼요. 보낸 뒤 '보냈어요'를 누르면 지원함에서 지원완료로 바뀌어요</p></div></div>
    ${d.todo.length ? d.todo.map((r) => todoRow(r, "sent")).join("") : `<div class="empty"><b>할 일이 없어요</b>진행한 공고가 여기에 쌓여요</div>`}`;
  const manual = [...d.essay.map((r) => ({ ...r, why: "자소서" })), ...d.site.map((r) => ({ ...r, why: "채용 사이트" }))]
    .sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999"));
  $("#todo-manual").innerHTML = `<div class="row sec-head"><div><h2 class="t-heading">직접 써야 하는 공고 ${manual.length}건</h2>
      <p class="t-sub">자소서나 지원 사이트 양식이 필요해서 자동으로 못 해요. 마감 순서예요</p></div></div>
    ${manual.length ? manual.map((r) => todoRow({ ...r, track: `${r.why} · ${r.track || ""}` }, "open")).join("") : `<div class="empty"><b>없어요</b></div>`}`;
}
$("#view-todo").addEventListener("click", async (e) => {
  const row = e.target.closest("[data-tkey]");
  let keys = null;
  if (e.target.closest("[data-runall]")) keys = TODO.data.auto.map((r) => r.key);
  else if (row && e.target.closest("[data-run]")) keys = [row.dataset.tkey];
  if (keys) {
    try { TODO.data = await api("/api/todo/run", { json: { keys } }); renderTodo(); toast("순서대로 진행할게요. 보내지는 않아요"); }
    catch (err) { return toast(err.message); }
    TODO.timer = setTimeout(loadTodo, 1000); return;
  }
  if (row && e.target.closest("[data-sentbtn]")) {
    await api(`/api/todo/sent/${enc(row.dataset.tkey)}`, { method: "POST" });
    const j = S.data?.jobs.find((x) => x.key === row.dataset.tkey); if (j) j.status = { ...(j.status || {}), applied: true };
    toast("지원완료로 옮겼어요"); loadTodo();
  }
});

/* ---------------- shell ---------------- */
$$(".topbar .tab").forEach((t) => t.addEventListener("click", () => {
  if (!S.data && !["library", "career", "todo"].includes(t.dataset.view)) return;   // still locked or loading
  $$(".topbar .tab").forEach((x) => x.setAttribute("aria-selected", x === t));
  const v = t.dataset.view, lib = v === "library", car = v === "career", todo = v === "todo";
  if (STATIC && !S.data) return;   // still locked
  $("#view-jobs").hidden = lib || car || todo;
  $("#view-library").hidden = !lib;
  $("#view-career").hidden = !car;
  $("#view-todo").hidden = !todo;
  if (lib) return loadLibrary();
  if (car) return loadCareer();
  if (todo) return loadTodo();
  S.view = t.dataset.view;
  renderJobs();
}));
$("#chips").addEventListener("click", (e) => { const f = e.target.closest("[data-f]")?.dataset.f; if (f) { S.filter = f; renderStats(); renderList(); } });
$("#tracks").addEventListener("click", (e) => { const t = e.target.closest("[data-t]")?.dataset.t; if (t) { S.track = t; renderStats(); renderList(); } });
$("#q").addEventListener("input", (e) => { S.q = e.target.value; renderList(); });
$("#list").addEventListener("click", async (e) => {
  const r = e.target.closest("[data-key]"); if (!r) return;
  if (e.target.closest("[data-sent]")) {
    const j = S.data.jobs.find((x) => x.key === r.dataset.key);
    const val = !(j.status || {}).applied;
    j.status = await api(`/api/jobs/${enc(j.key)}/status`, { json: { applied: val } });
    renderJobs(); return toast(val ? "지원완료로 바꿨어요" : "준비됨으로 되돌렸어요");
  }
  if (!e.target.closest("[data-heart]")) return showJob(r.dataset.key);
  const j = S.data.jobs.find((x) => x.key === r.dataset.key);
  const val = !(j.status || {}).saved;
  j.status = await api(`/api/jobs/${enc(j.key)}/status`, { json: { saved: val } });
  renderJobs();
  toast(val ? "관심 공고에 담았어요" : "관심에서 뺐어요");
});
$("#list").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.target.closest("[data-heart],[data-sent]")) { const r = e.target.closest("[data-key]"); if (r) showJob(r.dataset.key); } });
$("#scrim").addEventListener("click", closeSheets);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheets(); });
$("#sync").addEventListener("click", async (e) => {
  const b = e.currentTarget; b.disabled = true; b.textContent = "받는 중";
  try { const r = await api("/api/sync", { method: "POST" }); await loadJobs(); toast(r.ok ? "최신 공고를 받았어요" : "git pull 실패: " + r.output); }
  catch (err) { toast(err.message); }
  b.disabled = false; b.textContent = "최신 공고 받기";
});

$("#lock-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#lock-form .btn-primary"); btn.disabled = true;
  try { await unlock(await baseKey($("#lock-pw").value), $("#lock-remember").getAttribute("aria-checked") === "true"); $("#lock-pw").value = ""; }
  catch { $("#lock-err").hidden = false; $("#lock-pw").select(); }
  btn.disabled = false;
});
$("#lock-remember").addEventListener("click", (e) => { const t = e.currentTarget; t.setAttribute("aria-checked", t.getAttribute("aria-checked") !== "true"); });
boot();

/* sticky filter bar: sit right under the top bar, show a hairline once it is stuck */
(() => {
  const bar = $(".topbar"), f = $(".filters");
  if (!bar || !f) return;
  const setH = () => document.documentElement.style.setProperty("--topbar-h", `${bar.offsetHeight}px`);
  setH(); new ResizeObserver(setH).observe(bar);
  const onScroll = () => f.classList.toggle("stuck", f.getBoundingClientRect().top <= bar.offsetHeight + 0.5 && window.scrollY > 0);
  window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
})();
