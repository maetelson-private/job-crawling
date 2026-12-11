"use strict";
// 공고함 프로토타입: the dashboard's look (tokens/components), the new IA (추천 · 지원 · 이력 · 문서함 · 전체 공고).
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const enc = encodeURIComponent;
const S = { view: "rec", meta: null, filter: "all", track: "전체", q: "", careerRole: "공통", libRole: "전략기획", allStatus: "all" };
const NEED = { need_portfolio: ["포트폴리오", "포"], need_resume_ko: ["국문 이력서", "국"], need_resume_en: ["영문 이력서", "영"], need_essay: ["지원서·자소서", "지"] };

async function api(path, opt = {}) {
  const r = await fetch(path, { method: opt.method || (opt.json ? "POST" : "GET"), headers: { "Content-Type": "application/json" }, body: opt.json ? JSON.stringify(opt.json) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600); }
async function act(key, action, extra = {}) {
  try { return await api(`/api/jobs/${enc(key)}/act`, { json: { action, ...extra } }); } catch (e) { toast(e.message); throw e; }
}

// ---------- shared pieces (same markup as the dashboard) ----------
function avatar(name, logo, eager = false) {
  const ch = esc((name || "?").replace(/^\(주\)|^㈜/, "").trim().charAt(0));
  const img = logo && /^https:\/\//.test(logo) ? `<img src="${esc(logo)}" alt="" ${eager ? "" : 'loading="lazy"'} referrerpolicy="no-referrer">` : "";
  return `<div class="avatar"><span>${ch}</span>${img}</div>`;
}
document.addEventListener("error", (e) => { if (e.target.matches?.(".avatar img")) e.target.remove(); }, true);
const HEART = (on) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>`;
const CLOSE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
const SEARCH = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
function dday(j) {
  if (j.days_left == null) return `<span>상시·채용시</span>`;
  if (j.days_left < 0) return `<span>마감</span>`;
  return j.days_left <= 3 ? `<span class="urgent">D-${j.days_left === 0 ? "DAY" : j.days_left}</span>` : `<span>D-${j.days_left}</span>`;
}
function verdictBadge(j) {
  if (j.verdict === "지원 가능") return `<span class="badge badge-green">지원 가능</span>`;
  if (j.verdict === "확인 필요") return `<span class="badge badge-yellow">확인 필요</span>`;
  if (j.verdict === "안 맞음") return `<span class="badge badge-grey">요건 미달</span>`;
  return "";
}
// one badge per row: where the user is with it beats what the model thinks
function rowBadge(j) {
  if (["prep", "draft", "sent", "result", "pass", "expired"].includes(j.status)) return `<span class="badge badge-grey">${esc(j.result || j.status_label)}</span>`;
  return verdictBadge(j);
}
const needs = (j) => `<span class="needs" title="필수 제출물">${Object.entries(NEED).map(([k, [l, s]]) => `<i class="${j[k] === "필수" ? "on" : j[k] === "모름" ? "unk" : ""}" title="${l}: ${esc(j[k])}">${s}</i>`).join("")}</span>`;
function row(j, opt = {}) {
  const heart = [null, "rec", "saved"].includes(j.status);
  const on = j.status === "saved";
  return `<div class="list-row${j.verdict === "안 맞음" ? " dim" : ""}" data-key="${esc(j.key)}" tabindex="0"><div class="row-in">
    ${avatar(j.company, j.logo)}
    <div class="main"><div class="title">${esc(j.title)}</div>
      <div class="meta">${esc(j.company)}<i class="dot"></i>${dday(j)}${j.is_new && opt.showNew ? `<i class="dot"></i><span class="new">새로</span>` : ""}</div></div>
    ${j.fit != null ? `<span class="score${j.fit >= 70 ? " hi" : ""}">${j.fit}</span>` : ""}
    ${opt.extra ? opt.extra(j) : rowBadge(j)}
    ${heart && !opt.extra ? `<button class="icon-btn heart" data-heart aria-pressed="${on}" aria-label="${on ? "관심 해제" : "관심 공고에 담기"}">${HEART(on)}</button>` : ""}
  </div></div>`;
}
function bindList(root) {
  root.addEventListener("click", async (e) => {
    const r = e.target.closest("[data-key]"); if (!r) return;
    if (e.target.closest("select")) return;
    if (e.target.closest("[data-heart]")) {
      const j = await act(r.dataset.key, e.target.closest("[data-heart]").getAttribute("aria-pressed") === "true" ? "unheart" : "heart");
      toast(j.status === "saved" ? "관심 공고에 담았어요" : "관심에서 뺐어요");
      return render();
    }
    showJob(r.dataset.key);
  });
  root.addEventListener("keydown", (e) => { if (e.key === "Enter") { const r = e.target.closest("[data-key]"); if (r) showJob(r.dataset.key); } });
}
const hero = (sub, title, side = "") => `<div class="hero row lib-hero"><div><p class="t-sub">${sub}</p><h1 class="t-display">${title}</h1></div><span class="spacer"></span>${side}</div>`;
const empty = (b, t) => `<div class="empty"><b>${b}</b>${t || ""}</div>`;
function filterBar(chips, withTracks = true) {
  return `<div class="filters" id="filters"><div class="chips">${chips.map(([k, l, n]) => `<button class="chip" aria-pressed="${S.filter === k}" data-f="${k}">${l}<span class="n">${n}</span></button>`).join("")}</div>
    <div class="row filter-row">${withTracks ? `<div class="tabs">${["전체", ...S.meta.roles].map((t) => `<button class="tab" aria-selected="${S.track === t}" data-t="${t}">${t}</button>`).join("")}</div>` : ""}
      <span class="spacer"></span><label class="search">${SEARCH}<input class="input" id="q" placeholder="회사나 공고 이름" autocomplete="off" value="${esc(S.q)}"></label></div></div>`;
}
function bindFilters(redraw) {
  $$("[data-f]").forEach((b) => (b.onclick = () => { S.filter = b.dataset.f; redraw(); }));
  $$("[data-t]").forEach((b) => (b.onclick = () => { S.track = b.dataset.t; redraw(); }));
  const q = $("#q"); q.oninput = () => { S.q = q.value; clearTimeout(S.qt); S.qt = setTimeout(() => redraw(true), 150); };
}
const textMatch = (j) => !S.q.trim() || (j.company + " " + j.title).toLowerCase().includes(S.q.trim().toLowerCase());
const trackMatch = (j) => S.track === "전체" || j.track === S.track;

// ---------- 추천 ----------
async function viewRec() {
  // first tab: three filters only (전체 공고 · 새로 들어온 공고 · 3일 안에 마감), fit first
  const jobs = await api("/api/jobs?view=all");
  const live = jobs.filter((j) => !["pass", "expired"].includes(j.status));
  const gone = jobs.filter((j) => ["pass", "expired"].includes(j.status));
  const rank = (j) => (j.verdict === "지원 가능" || j.verdict === "확인 필요" ? 0 : j.verdict === "미판정" ? 1 : 2);
  live.sort((x, y) => rank(x) - rank(y) || (y.fit ?? -1) - (x.fit ?? -1) || (x.days_left ?? 999) - (y.days_left ?? 999));
  const F = { all: () => true, new: (j) => j.is_new, soon: (j) => j.days_left != null && j.days_left >= 0 && j.days_left <= 3, gone: () => true };
  if (!F[S.filter]) S.filter = "all";
  const fit = live.filter((j) => rank(j) === 0).length;
  const draw = (keepFocus) => {
    const src = S.filter === "gone" ? gone : live;
    const base = src.filter((j) => trackMatch(j) && textMatch(j));
    const shown = base.filter(F[S.filter]);
    const n = (k) => live.filter((j) => trackMatch(j) && textMatch(j)).filter(F[k]).length;
    $("#view").innerHTML = hero(`${esc(S.meta.feed_date || "-")} 기준 · 핏 순서 · 매일 08:00 갱신`, `공고 ${live.length}건 중 맞는 공고 ${fit}건`)
      + filterBar([["all", "전체 공고", n("all")], ["new", "새로 들어온 공고", n("new")], ["soon", "3일 안에 마감", n("soon")]])
      + `<section class="card card-flush" id="list">${shown.map((j) => row(j, { showNew: S.filter !== "new" })).join("") || empty("조건에 맞는 공고가 없어요")}</section>`
      + (gone.length ? `<p class="t-weak" style="text-align:center;margin:var(--s-5) 0 0"><button class="btn btn-grey btn-sm" id="gone">${S.filter === "gone" ? "다시 전체 공고 보기" : `패스·마감한 공고 ${gone.length}개 보기`}</button></p>` : "");
    bindFilters(draw); bindList($("#list")); stickFilters();
    const g = $("#gone"); if (g) g.onclick = () => { S.filter = S.filter === "gone" ? "all" : "gone"; draw(); };
    if (keepFocus) { const q = $("#q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  };
  draw();
}

// ---------- 지원 ----------
async function viewApply() {
  // the order she works in: 관심 → 준비 → 초안 확인 → 제출 → 결과, left to right; each column scrolls on its own
  const jobs = await api("/api/jobs?view=apply");
  const resultSel = (j) => `<select class="select select-sm" data-result>${["결과 선택", ...S.meta.results].map((r, i) => `<option ${j.result === r ? "selected" : ""} value="${i ? r : ""}">${r}</option>`).join("")}</select>`;
  const COLS = [
    ["saved", "관심", "준비할 공고를 골라요", (j) => `<button class="btn btn-primary btn-sm btn-block" data-do="prepare">${j.prep_mode === "자동" ? "준비하기" : "직접 준비하기"}</button>`],
    ["prep", "준비", "자동은 실행, 직접은 써서 보내요", (j) => j.prep_mode === "자동"
      ? `<button class="btn btn-primary btn-sm btn-block" data-do="run">자동 준비 실행</button>`
      : `<button class="btn btn-grey btn-sm btn-block" data-do="sent">제출했어요</button>`],
    ["draft", "초안 확인", "임시보관함에서 확인하고 보내요", () => `<button class="btn btn-primary btn-sm btn-block" data-do="sent">제출했어요</button>`],
    ["sent", "제출", "결과가 나오면 골라요", resultSel],
    ["result", "결과", "결과를 바꿀 수 있어요", resultSel],
  ];
  const card = (j, action) => `<div class="kcard" data-key="${esc(j.key)}" tabindex="0">
      <div class="t-weak">${esc(j.company)}</div>
      <div class="kcard-title">${esc(j.title)}</div>
      <div class="kcard-meta">${dday(j)}${j.fit != null ? `<i class="dot"></i><span>${j.fit}점</span>` : ""}${j.status === "prep" ? `<i class="dot"></i><span>${esc(j.prep_mode)}</span>` : ""}${j.result && j.status === "result" ? `<i class="dot"></i><b>${esc(j.result)}</b>` : ""}</div>
      <div class="kcard-act">${action(j)}</div></div>`;
  $("#view").innerHTML = hero(`지원 중인 공고 ${jobs.length}건`, "지원")
    + `<div class="kanban">${COLS.map(([st, name, hint, action], i) => {
      const arr = jobs.filter((j) => j.status === st);
      return `<section class="kcol"><div class="kcol-head"><span class="kstep">${i + 1}</span><b>${name}</b><span class="n">${arr.length}</span></div>
        <p class="t-weak kcol-hint">${hint}</p>
        <div class="kcol-body">${arr.map((j) => card(j, action)).join("") || `<p class="t-weak kcol-empty">없어요</p>`}</div></section>`;
    }).join("")}</div>`;
  const board = $(".kanban");
  board.addEventListener("click", async (e) => {
    const c = e.target.closest("[data-key]"); if (!c || e.target.closest("select")) return;
    const key = c.dataset.key, d = e.target.closest("[data-do]")?.dataset.do;
    if (!d) return showJob(key);
    const j = jobs.find((x) => x.key === key);
    if (d === "prepare" && j.prep_mode === "자동") { await showJob(key); return runPrepare(await api(`/api/jobs/${enc(key)}`)); }
    if (d === "prepare") { await act(key, "prepare", { note: "직접 써야 함" }); toast("준비로 옮겼어요"); return render(); }
    if (d === "run") { await showJob(key); return runPrepare(j); }
    if (d === "sent") { await act(key, "sent"); toast("제출로 옮겼어요"); return render(); }
  });
  board.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches(".kcard")) showJob(e.target.dataset.key); });
  $$("[data-result]").forEach((s) => (s.onchange = async () => { if (!s.value) return; await act(s.closest("[data-key]").dataset.key, "result", { result: s.value }); toast("결과를 기록했어요"); render(); }));
}

// ---------- 이력 (판정에 쓰는 메모) ----------
async function viewCareer() {
  const lib = await api("/api/library");
  const c = await api(`/api/career/${enc(S.careerRole)}`);
  $("#view").innerHTML = hero("공통 이력과 공고 직무의 이력을 합쳐 매일 지원 가능 여부를 판단해요", "직무별 이력")
    + `<section class="card"><div class="row career-bar"><div class="tabs">${lib.career.map((x) => `<button class="tab" aria-selected="${x.role === S.careerRole}" data-role="${esc(x.role)}">${esc(x.role)}</button>`).join("")}</div>
      <span class="spacer"></span><span class="t-weak" id="ss">${c.updated ? "저장됨 " + esc(c.updated) : ""}</span></div>
      <textarea class="textarea career-text" id="ed" spellcheck="false">${esc(c.text)}</textarea>
      <p class="t-weak" style="margin:var(--s-3) 0 0">${esc(c.file)} · 입력을 멈추면 자동 저장돼요. 프로토타입은 원문 편집만 있어요(편집기는 :8765 이력 탭).</p></section>`;
  $$("[data-role]").forEach((b) => (b.onclick = () => { S.careerRole = b.dataset.role; viewCareer(); }));
  const ed = $("#ed"); let t;
  ed.oninput = () => { $("#ss").textContent = "입력 중…"; clearTimeout(t); t = setTimeout(async () => {
    try { const r = await api(`/api/career/${enc(S.careerRole)}`, { method: "PUT", json: { text: ed.value } }); $("#ss").textContent = "저장됨 " + r.updated; }
    catch (e) { $("#ss").textContent = "저장 실패: " + e.message; } }, 800); };
}

// ---------- 문서함 (메일에 붙는 파일) ----------
async function viewLibrary() {
  const lib = await api("/api/library");
  const fileRow = (title, badge, file) => `<div class="list-row"><div class="pdf-ic">PDF</div><div class="main"><div class="title">${esc(title)}</div><div class="meta"><span class="badge badge-grey">${badge}</span></div></div><a class="btn btn-grey btn-sm" href="/api/files/${esc(file)}" target="_blank">열기</a></div>`;
  const resumes = lib.resumes.map((r) => fileRow(r.name, r.lang === "en" ? "영문" : "국문", r.file)).join("");
  const pieces = lib.portfolio.filter((p) => p.common || (p.roles || []).includes(S.libRole));
  $("#view").innerHTML = hero("지원 메일에 붙는 파일", "문서함")
    + `<section class="card"><div class="sec-head"><h2 class="t-heading">이력서</h2><p class="t-weak">공고 제출물의 국문·영문 칸에 맞춰 하나씩 붙어요</p></div>
      <div class="lib-list">${resumes || empty("아직 올린 이력서가 없어요", "비어 있는 동안 이력서가 필수인 공고는 확인 필요로 남아요")}</div></section>
    <section class="card"><div class="sec-head"><h2 class="t-heading">직무별 포트폴리오</h2><p class="t-weak">공통 조각 다음에 직무 조각이 붙어 PDF 하나가 돼요</p></div>
      <div class="tabs" id="role-tabs">${lib.roles.map((r) => `<button class="tab" aria-selected="${r === S.libRole}" data-lr="${r}">${r}<span class="n">${lib.built[r].length}</span></button>`).join("")}</div>
      <div class="lib-list">${pieces.map((p) => fileRow(p.title, p.common ? "공통" : S.libRole, p.file)).join("") || empty("이 직무에 들어갈 조각이 없어요")}</div>
      <p class="t-weak" style="margin:var(--s-3) 0 0">파일 추가와 순서 바꾸기는 지금 대시보드(:8765) 문서함에서 해요. 같은 파일을 써요.</p></section>`;
  $$("[data-lr]").forEach((b) => (b.onclick = () => { S.libRole = b.dataset.lr; viewLibrary(); }));
}

// ---------- 설정 ----------
async function viewSettings() {
  const m = S.meta;
  $("#view").innerHTML = hero("혼자 쓰는 사이트라 계정·로그인은 없어요", "설정")
    + `<section class="card"><div class="sec-head"><h2 class="t-heading">수집</h2><p class="t-weak">PC의 피드(feed/active.enc.json)를 SQLite(private/proto.db)로 옮겨 써요</p></div>
      <dl class="kv"><dt>피드 날짜</dt><dd>${esc(m.feed_date || "-")}</dd><dt>가져온 시각</dt><dd>${esc(m.ingested || "-")}</dd></dl>
      <div class="row sec-foot"><button class="btn btn-grey btn-sm" id="ing">피드 다시 가져오기</button><span class="t-weak" id="ingr"></span></div></section>
    <section class="card"><div class="sec-head"><h2 class="t-heading">직무 트랙</h2><p class="t-weak">판정에 쓰는 직무 목록이에요. 켜고 끄기는 다음 단계예요</p></div>
      <div class="chips">${m.roles.map((r) => `<span class="chip" aria-pressed="false" style="display:inline-flex;align-items:center">${r}</span>`).join("")}</div></section>
    <section class="card"><div class="sec-head"><h2 class="t-heading">접근 보호</h2><p class="t-weak">배포하면 Cloudflare Access가 내 이메일 하나만 들여보내요. 로컬 프로토타입은 이 PC에서만 열려요</p></div></section>`;
  $("#ing").onclick = async () => {
    const r = await api("/api/ingest", { method: "POST" });
    $("#ingr").textContent = r.feed_locked ? "피드가 잠겨 있어요 (.env의 DASHBOARD_PASSWORD)" : `새 공고 ${r.added}개, 갱신 ${r.updated}개`;
    S.meta = await api("/api/meta");
  };
}

// ---------- 공고 시트 ----------
async function showJob(key) {
  const [j, ev] = await Promise.all([api(`/api/jobs/${enc(key)}`), api(`/api/jobs/${enc(key)}/events`)]);
  const list = (xs) => xs.map((x) => `<li>${esc(x)}</li>`).join("");
  const no = `<span class="t-weak">공고에 없음</span>`;
  const sheet = $("#sheet");
  sheet.dataset.key = key;
  sheet.innerHTML = `
    <div class="sheet-head">${avatar(j.company, j.logo, true)}
      <div class="main" style="flex:1;min-width:0"><p class="t-sub" style="margin:0">${esc(j.company)}</p><h2 class="t-title">${esc(j.title)}</h2></div>
      <button class="icon-btn" data-close aria-label="닫기">${CLOSE}</button></div>
    <div class="sheet-body stack">
      <div class="row" style="flex-wrap:wrap">${verdictBadge(j)}<span class="badge badge-grey">${esc(j.status_label)}${j.result ? " · " + esc(j.result) : ""}</span><span class="badge badge-grey">${esc(j.track)}</span>${j.apply_mode === "email" ? '<span class="badge badge-grey">메일 지원</span>' : ""}</div>
      ${(j.reasons || []).length ? `<div class="callout callout-grey"><b>잘 맞는 이유</b><ul>${list(j.reasons)}</ul></div>` : ""}
      ${(j.blockers || []).length ? `<div class="callout callout-yellow"><b>걸리는 점</b><ul>${list(j.blockers)}</ul></div>` : ""}
      ${!j.judged ? `<p class="t-weak">아직 모델이 공고 본문을 읽지 않았어요. 다음 수집 때 판정돼요.</p>` : ""}
      <dl class="kv">
        <dt>적합도</dt><dd>${j.fit ?? "-"}${j.fit != null ? " / 100" : ""}</dd>
        <dt>마감</dt><dd>${esc(j.deadline || "채용시 마감")}</dd>
        <dt>근무 기간</dt><dd>${j.work_period ? esc(j.work_period) : no}</dd>
        <dt>판정 이력</dt><dd>공통 + <select class="select" data-track style="width:auto;display:inline-block">${S.meta.roles.map((r) => `<option ${r === j.track ? "selected" : ""}>${r}</option>`).join("")}</select></dd>
      </dl>
      <h3>제출물</h3>
      <div class="need-grid">${Object.entries(NEED).map(([k, [l]]) => `<label class="field"><span>${l}${(j.need_user || []).includes(k) ? `<em class="mine">내가 정함</em>` : ""}</span>
        <select class="select" data-need="${k}">${S.meta.need_values.map((v) => `<option ${j[k] === v ? "selected" : ""}>${v}</option>`).join("")}</select></label>`).join("")}</div>
      <p class="t-weak" style="margin:0">준비 방식 <b style="color:var(--text-strong)">${esc(j.prep_mode)}</b> · 지원서 필수나 사이트 지원이면 직접, 모름이 있으면 확인 필요, 나머지는 자동</p>
      <h3>제출 형식</h3>
      <dl class="kv">
        <dt>지원서</dt><dd id="apply-url">${applyUrlView(j)}</dd>
        <dt>지원 방법</dt><dd>${j.how_to_apply ? esc(j.how_to_apply) : no}</dd>
        <dt>받는 곳</dt><dd>${(j.apply_to || []).length ? esc(j.apply_to.join(", ")) : no}</dd>
        <dt>제목 형식</dt><dd>${j.subject_format ? esc(j.subject_format) : no}</dd>
        <dt>파일명</dt><dd>${j.filename_format ? esc(j.filename_format) : no}</dd>
      </dl>
      <div id="run"></div>
      <h3>상태 기록</h3>
      <ul class="events">${ev.map((e) => `<li>${esc(e.at)} · ${esc(e.from_label ?? "")} → <b>${esc(e.to_label)}</b>${e.note ? " · " + esc(e.note) : ""}</li>`).join("")}</ul>
    </div>
    <div class="sheet-foot" id="foot"></div>`;
  foot(j);
  sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
  $("[data-close]", sheet).onclick = closeSheet;
  bindApplyUrl(j);
  $("[data-track]", sheet).onchange = async (e) => { await api(`/api/jobs/${enc(key)}/track`, { json: { track: e.target.value } }); showJob(key); };
  $$("[data-need]", sheet).forEach((s) => (s.onchange = async () => { await api(`/api/jobs/${enc(key)}/need`, { json: { field: s.dataset.need, value: s.value } }); toast("제출물을 바꿨어요. 다음 판정도 이 값을 지켜요"); showJob(key); render(); }));
}

function applyUrlView(j) {
  const mine = (j.need_user || []).includes("apply_url") ? ` <span class="t-weak">· 내가 넣음</span>` : "";
  return (j.apply_url
    ? `<a class="link" href="${esc(j.apply_url)}" target="_blank" rel="noopener">${esc(j.apply_url.replace(/^https?:\/\//, "").slice(0, 60))} ↗</a>${mine}`
    : `<span class="t-weak">${j.apply_mode === "email" ? "메일로 지원해요" : "공고에 없음"}</span>`)
    + ` <button class="btn btn-grey btn-sm" data-edit-url>${j.apply_url ? "고치기" : "링크 넣기"}</button>`;
}
function bindApplyUrl(j) {
  const box = $("#apply-url");
  $("[data-edit-url]", box).onclick = () => {
    box.innerHTML = `<div class="row"><input class="input" id="url-in" placeholder="https://" value="${esc(j.apply_url || "")}"><button class="btn btn-primary btn-sm" id="url-save">저장</button></div>`;
    const inp = $("#url-in"); inp.focus();
    const save = async () => { await api(`/api/jobs/${enc(j.key)}/apply_url`, { json: { url: inp.value } }); toast("지원서 링크를 저장했어요"); showJob(j.key); };
    $("#url-save").onclick = save;
    inp.onkeydown = (e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); showJob(j.key); } };
  };
}

function foot(j) {
  const f = $("#foot"), st = j.status;
  const refresh = async (msg) => { if (msg) toast(msg); await showJob(j.key); render(); };
  const b = (label, cls, fn) => { const x = document.createElement(label.startsWith("http") ? "a" : "button"); x.className = "btn " + cls; x.textContent = label; x.onclick = fn; f.appendChild(x); return x; };
  const spacer = () => f.insertAdjacentHTML("beforeend", `<span class="spacer"></span>`);
  if (st === "rec" || st === null) b("관심", "btn-grey", async () => { await act(j.key, "heart"); refresh("관심 공고에 담았어요"); });
  if (st === "saved") b("관심 해제", "btn-grey", async () => { await act(j.key, "unheart"); refresh("관심에서 뺐어요"); });
  if (st === "pass") b("되살리기", "btn-grey", async () => { await act(j.key, "unpass"); refresh("되살렸어요"); });
  else if (st !== "expired") b("패스", "btn-grey", async () => { await act(j.key, "pass"); refresh("패스했어요. 전체 공고에서 되살릴 수 있어요"); });
  spacer();
  const link = (label, href) => { const a = document.createElement("a"); a.className = "btn btn-weak"; a.href = href; a.target = "_blank"; a.rel = "noopener"; a.textContent = label; f.appendChild(a); };
  link("공고 열기", j.url);
  if (j.apply_url && j.apply_url !== j.url) link("지원서 열기", j.apply_url);
  if ([null, "rec", "saved"].includes(st)) {
    if (j.prep_mode === "자동") b("준비하기", "btn-primary", () => runPrepare(j));
    else if (j.prep_mode === "직접") b("직접 준비하기", "btn-primary", async () => { await act(j.key, "prepare", { note: "직접 써야 함" }); refresh("준비 중으로 옮겼어요"); });
  }
  if (st === "prep") {
    if (j.prep_mode === "자동") b("자동 준비 실행", "btn-primary", () => runPrepare(j));
    else b("제출했어요", "btn-primary", async () => { await act(j.key, "sent"); refresh("제출로 옮겼어요"); });
  }
  if (st === "draft") b("제출했어요", "btn-primary", async () => { await act(j.key, "sent"); refresh("제출로 옮겼어요"); });
  if (st === "sent") b("제출 취소", "btn-grey", async () => { await act(j.key, "unsent"); refresh("초안 저장됨으로 되돌렸어요"); });
}

async function runPrepare(j) {
  // prototype: shows the five steps of 준비 실행 without writing a mail or touching Gmail
  if (j.status !== "prep") j = await act(j.key, "prepare", { note: "준비하기" });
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
function closeSheet() { const s = $("#sheet"); s.classList.remove("open"); s.setAttribute("aria-hidden", "true"); $("#scrim").classList.remove("open"); }

// ---------- routing ----------
function stickFilters() {
  document.documentElement.style.setProperty("--topbar-h", $("#topbar").offsetHeight + "px");
  const f = $("#filters"); if (!f) return;
  const top = $("#topbar").offsetHeight;
  const on = () => f.classList.toggle("stuck", f.getBoundingClientRect().top <= top + 0.5);
  window.onscroll = on; on();
}
const VIEWS = { rec: viewRec, apply: viewApply, career: viewCareer, library: viewLibrary, settings: viewSettings };
async function render() {
  S.meta = await api("/api/meta");
  $$(".gnb .tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.view === S.view)));
  if (S.view === "career" && document.activeElement === $("#ed")) return;
  window.onscroll = null;
  await VIEWS[S.view]();
}
function go(v) { if (v !== S.view) { S.filter = "all"; S.q = ""; S.track = "전체"; } S.view = v; location.hash = v; window.scrollTo(0, 0); render(); }
$$("[data-view]").forEach((b) => (b.onclick = () => go(b.dataset.view)));
$("#scrim").onclick = closeSheet;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
S.view = (location.hash || "#rec").slice(1);
if (!VIEWS[S.view]) S.view = "rec";
render().catch((e) => ($("#view").innerHTML = empty("불러오지 못했어요", esc(e.message))));
