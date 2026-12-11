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
const O_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/></svg>`;
const X_ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>`;
const CLOSE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
const SEARCH = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
function dday(j) {
  if (j.days_left == null) return `<span>상시·채용시</span>`;
  if (j.days_left < 0) return `<span>마감</span>`;
  return j.days_left <= 3 ? `<span class="urgent">D-${j.days_left === 0 ? "DAY" : j.days_left}</span>` : `<span>D-${j.days_left}</span>`;
}
// 원클릭 지원: 메일로 받는 공고이고 제출물이 다 정해져 있어서 (준비 방식 자동) 내가 Gmail 임시보관함에 바로 넣을 수 있는 것
const oneClick = (j) => j.apply_mode === "email" && j.prep_mode === "자동";
const oneClickBadge = (j) => (oneClick(j) ? `<button type="button" class="badge badge-green oneclick" data-oneclick="${esc(j.key)}">원클릭 지원</button>` : "");

// 원클릭 지원 확인 팝업: 무엇이 어디로 들어가는지 보여 주고, 확인하면 초안 저장됨으로 옮겨요 (프로토타입: Gmail은 안 건드려요)
async function confirmOneClick(key) {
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
function rowBadge(j) {
  if (["prep", "draft", "sent", "result", "pass", "expired"].includes(j.status)) return `<span class="badge badge-grey">${esc(j.result || j.status_label)}</span>`;
  return oneClickBadge(j);
}
const needs = (j) => `<span class="needs" title="필수 제출물">${Object.entries(NEED).map(([k, [l, s]]) => `<i class="${j[k] === "필수" ? "on" : j[k] === "모름" ? "unk" : ""}" title="${l}: ${esc(j[k])}">${s}</i>`).join("")}</span>`;
function row(j, opt = {}) {
  const pick = [null, "rec"].includes(j.status);
  return `<div class="list-row${j.verdict === "안 맞음" ? " dim" : ""}" data-key="${esc(j.key)}" tabindex="0"><div class="row-in">
    ${avatar(j.company, j.logo)}
    <div class="main"><div class="title">${esc(j.title)}</div>
      <div class="meta">${esc(j.company)}<i class="dot"></i>${dday(j)}${j.is_new && opt.showNew ? `<i class="dot"></i><span class="new">새로</span>` : ""}</div></div>
    ${j.fit != null ? `<span class="score${j.fit >= 70 ? " hi" : ""}">${j.fit}</span>` : ""}
    ${opt.extra ? opt.extra(j) : rowBadge(j)}
    ${pick && !opt.extra ? `<span class="ox"><button class="icon-btn ox-o" data-ox="apply" aria-label="지원할래요">${O_ICON}</button><button class="icon-btn ox-x" data-ox="pass" aria-label="패스">${X_ICON}</button></span>` : ""}
  </div></div>`;
}
function bindList(root) {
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
  // the order she works in: 지원 중 → 초안 확인 → 제출 → 결과, left to right; each column scrolls on its own
  const jobs = await api("/api/jobs?view=apply");
  const resultSel = (j) => `<select class="select select-sm" data-result>${["결과 선택", ...S.meta.results].map((r, i) => `<option ${j.result === r ? "selected" : ""} value="${i ? r : ""}">${r}</option>`).join("")}</select>`;
  const COLS = [
    ["prep", "지원 중", "자동은 실행, 직접은 써서 보내요", (j) => j.prep_mode === "자동"
      ? `<button class="btn btn-primary btn-sm btn-block" data-do="run">자동 준비 실행</button>`
      : `<button class="btn btn-grey btn-sm btn-block" data-do="sent">제출했어요</button>`],
    ["draft", "초안 확인", "임시보관함에서 확인하고 보내요", () => `<button class="btn btn-primary btn-sm btn-block" data-do="sent">제출했어요</button>`],
    ["sent", "제출", "결과가 나오면 골라요", resultSel],
    ["result", "결과", "결과를 바꿀 수 있어요", resultSel],
  ];
  const BACK = { prep: "지원 취소", draft: "초안 취소", sent: "제출 취소", result: "결과 취소" };
  const card = (j, action) => `<div class="kcard" data-key="${esc(j.key)}" tabindex="0">
      <div class="t-weak">${esc(j.company)}</div>
      <div class="kcard-title">${esc(j.title)}</div>
      <div class="kcard-meta">${dday(j)}${j.fit != null ? `<i class="dot"></i><span>${j.fit}점</span>` : ""}${j.status === "prep" ? `<i class="dot"></i><span>${esc(j.prep_mode)}</span>` : ""}${j.result && j.status === "result" ? `<i class="dot"></i><b>${esc(j.result)}</b>` : ""}</div>
      <div class="kcard-act"><button class="btn btn-grey btn-sm" data-do="back">${BACK[j.status]}</button>${action(j)}</div></div>`;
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
    if (d === "run") { await showJob(key); return runPrepare(j); }
    if (d === "sent") { await act(key, "sent"); toast("제출로 옮겼어요"); return render(); }
    if (d === "back") { await act(key, "back"); toast("한 단계 되돌렸어요"); return render(); }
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
// 문서함: two tabs, 이력서 and 포트폴리오. 이력서 has fixed 국문·영문 slots; a 포트폴리오 piece picks its
// 넣을 곳 (공통·직무) when it is added. Prototype: added files live only in this tab, nothing is uploaded.
const X_SM = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
const fmtSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
// one quiet line under the title: "전략기획 · 9.1MB · 올리기 전"
const docRow = (title, bits, action) => `<div class="list-row doc-row"><div class="main"><div class="title">${esc(title)}</div>${bits.filter(Boolean).length ? `<div class="meta">${bits.filter(Boolean).map(esc).join(" · ")}</div>` : ""}</div>${action}</div>`;
const piecesOf = (role) => {
  const saved = S.lib.portfolio.map((p) => ({ id: String(p.id), title: p.title, common: !!p.common, pos: p.pos || "front", roles: p.roles || [], file: p.file }));
  const pend = (S.pending || []).filter((x) => x.kind === "portfolio").map((x) => ({ id: x.id, title: x.name, common: x.common, pos: x.pos, roles: x.roles, blob: x.blob, pending: true }));
  const all = [...saved, ...pend];
  // 공통 맨 앞 → 직무 조각 → 공통 맨 뒤
  return [...all.filter((p) => p.common && p.pos !== "back"), ...all.filter((p) => !p.common && p.roles.includes(role)), ...all.filter((p) => p.common && p.pos === "back")];
};

async function viewLibrary() {
  const lib = S.lib = await api("/api/library");
  const P = S.pending ||= [];
  S.libTab ||= "resume";
  const open = (file) => `<a class="btn btn-grey btn-sm" href="/api/files/${esc(file)}" target="_blank">열기</a>`;
  const drop = (id) => `<button class="icon-btn" data-unpend="${id}" aria-label="빼기">${X_SM}</button>`;

  let body;
  if (S.libTab === "resume") {
    const slot = (lang, label) => {
      const saved = lib.resumes.filter((r) => (r.lang === "en" ? "en" : "ko") === lang);
      const pend = P.filter((x) => x.kind === "resume" && x.lang === lang);
      const rows = saved.map((r) => docRow(r.name, [label], open(r.file))).join("")
        + pend.map((x) => docRow(x.name, [x.size, "올리기 전"], drop(x.id))).join("");
      const has = saved.length + pend.length;
      return `<section class="card"><div class="sec-head row"><div><h2 class="t-heading">${label} 이력서</h2><p class="t-weak">${label} 이력서를 받는 공고에 붙어요</p></div><span class="spacer"></span>
          <button class="btn ${has ? "btn-grey" : "btn-weak"} btn-sm" data-add="resume" data-lang="${lang}">${has ? "바꾸기" : "올리기"}</button></div>
        <div class="lib-list">${rows || `<div class="empty"><b>아직 없어요</b>비어 있는 동안 ${label} 이력서가 필수인 공고는 확인 필요로 남아요</div>`}</div></section>`;
    };
    body = slot("ko", "국문") + slot("en", "영문");
  } else {
    const where = (p) => (p.common ? `공통 · ${p.pos === "back" ? "맨 뒤" : "맨 앞"}` : (p.roles || []).join("·"));
    const built = lib.roles.map((r) => {
      const ps = piecesOf(r);
      return docRow(`${r} 포트폴리오`, [],
        `<button class="btn btn-grey btn-sm" data-merge="${r}" ${ps.length ? "" : "disabled"}>보기</button>`);
    }).join("");
    const saved = lib.portfolio.map((p) => docRow(p.title, [where(p)], open(p.file))).join("");
    const pend = P.filter((x) => x.kind === "portfolio").map((x) => docRow(x.name, [where(x), x.size, "올리기 전"], drop(x.id))).join("");
    body = `<section class="card"><div class="sec-head"><h2 class="t-heading">직무별 포트폴리오</h2><p class="t-weak">공통 조각 다음에 직무 조각이 붙어 PDF 하나가 돼요</p></div>
        <div class="lib-list">${built}</div></section>
      <section class="card"><div class="sec-head"><h2 class="t-heading">조각</h2><p class="t-weak">조각마다 넣을 곳(공통·직무)을 정해요</p></div>
        <div class="lib-list">${saved + pend || `<div class="empty"><b>아직 올린 조각이 없어요</b>표지·자기소개는 공통으로, 프로젝트는 직무를 골라 올려주세요</div>`}</div></section>`;
  }
  const plus = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
  const addBtn = S.libTab === "resume" ? "" : `<button class="btn btn-primary" data-add="portfolio">${plus} 조각 추가</button>`;
  $("#view").innerHTML = hero("지원 메일에 붙는 파일", "문서함")
    + `<div class="row lib-bar"><div class="tabs lib-tabs" role="tablist"><button class="tab" role="tab" data-lt="resume" aria-selected="${S.libTab === "resume"}">이력서</button><button class="tab" role="tab" data-lt="portfolio" aria-selected="${S.libTab === "portfolio"}">포트폴리오</button></div><span class="spacer"></span>${addBtn}</div>`
    + body + `<p class="t-weak" style="margin:var(--s-3) 0 0">프로토타입이라 '올리기 전' 파일은 저장하지 않아요. 새로고침하면 사라져요.</p>`;
  $$("[data-lt]").forEach((b) => (b.onclick = () => { S.libTab = b.dataset.lt; viewLibrary(); }));
  $$("[data-add]").forEach((b) => (b.onclick = () => openAdd(b.dataset.add, b.dataset.lang)));
  $$("[data-merge]").forEach((b) => (b.onclick = () => openMerged(b.dataset.merge)));   // not data-view: the GNB uses that
  $$("[data-unpend]").forEach((b) => (b.onclick = () => { S.pending = P.filter((x) => x.id !== b.dataset.unpend); viewLibrary(); toast("뺐어요"); }));
}

// 합친 포트폴리오: merges 공통 → 직무 pieces in the browser (pdf-lib) and shows the PDF in the sheet.
function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve();
  return (S.pdfLibLoading ||= new Promise((ok, fail) => {
    const s = document.createElement("script"); s.src = "vendor/pdf-lib.min.js"; s.onload = ok; s.onerror = () => fail(new Error("PDF 도구를 불러오지 못했어요")); document.head.append(s);
  }));
}
// 직무별 포트폴리오 보기: step 1 순서 정하기 (↑↓, starts from 공통 앞 → 직무 → 공통 뒤),
// step 2 합친 PDF (pdf-lib, in the browser). The order is kept per 직무 for this tab only.
const GRIP = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>`;
const UP = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>`;
const DOWN = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
function orderedPieces(role) {
  const ps = piecesOf(role), saved = (S.order ||= {})[role] || [];
  const rank = (p) => { const i = saved.indexOf(p.id); return i < 0 ? 1e6 : i; };
  return ps.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
}
// Notion-style drag: grab a row, it follows the pointer, the others slide; numbers update live.
function dragSort(list, done) {
  list.onpointerdown = (e) => {
    const row = e.target.closest(".order-row");
    if (!row || e.button > 0) return;
    e.preventDefault();
    const rows = [...list.children], h = row.getBoundingClientRect().height + 8, from = rows.indexOf(row), y0 = e.clientY;
    let to = from;
    row.classList.add("dragging"); list.classList.add("sorting"); row.setPointerCapture(e.pointerId);
    const renum = () => {
      const order = rows.filter((r) => r !== row); order.splice(to, 0, row);
      order.forEach((r, i) => ($(".order-n", r).textContent = i + 1));
    };
    row.onpointermove = (ev) => {
      const dy = ev.clientY - y0;
      row.style.transform = `translateY(${dy}px)`;
      to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / h)));
      rows.forEach((r, i) => {
        if (r === row) return;
        const shift = from < to && i > from && i <= to ? -h : from > to && i < from && i >= to ? h : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : "";
      });
      renum();
    };
    row.onpointerup = row.onpointercancel = () => {
      row.onpointermove = row.onpointerup = row.onpointercancel = null;
      list.classList.remove("sorting");
      const ids = rows.map((r) => r.dataset.id); ids.splice(to, 0, ids.splice(from, 1)[0]);
      done(ids);
    };
  };
}
function openMerged(role) {
  const sheet = $("#sheet");
  sheet.dataset.key = "";
  sheet.classList.remove("sheet-wide");
  const draw = () => {
    const ps = orderedPieces(role);
    const tag = (p) => (p.common ? "공통" : role);
    sheet.innerHTML = `<div class="sheet-head"><div style="flex:1"><h2 class="t-title">${role} 포트폴리오 순서</h2><p class="t-weak" style="margin:4px 0 0">줄을 끌어서 옮겨요. 위에서부터 이 순서로 합쳐져요</p></div><button class="icon-btn" type="button" data-close aria-label="닫기">${X_SM}</button></div>
      <div class="sheet-body"><div class="lib-list order-list">${ps.map((p, i) => `<div class="list-row doc-row order-row" data-id="${esc(p.id)}"><span class="grip" aria-label="끌어서 순서 바꾸기">${GRIP}</span><span class="order-n">${i + 1}</span><div class="main"><div class="title">${esc(p.title)}</div><div class="meta">${tag(p)}</div></div></div>`).join("")}</div></div>
      <div class="sheet-foot" id="foot"><button class="btn btn-grey" type="button" data-close>닫기</button><button class="btn btn-primary" type="button" id="merge-go">합쳐서 보기</button></div>`;
    $("#merge-go").onclick = () => showMerged(role);
    dragSort($(".order-list", sheet), (ids) => { S.order[role] = ids; draw(); });
  };
  sheet.onclick = (e) => {
    if (e.target.closest("[data-close]")) return closeSheet();
    if (e.target.closest("#merge-back")) { sheet.classList.remove("sheet-wide"); return draw(); }
  };
  draw();
  sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
}
async function showMerged(role) {
  const ps = orderedPieces(role), sheet = $("#sheet");
  sheet.innerHTML = `<div class="sheet-head"><div style="flex:1"><h2 class="t-title">${role} 포트폴리오</h2><p class="t-weak" style="margin:4px 0 0">${ps.map((p) => esc(p.title)).join(" → ")}</p></div><button class="icon-btn" type="button" data-close aria-label="닫기">${X_SM}</button></div>
    <div class="sheet-body merged-body"><div class="merged-frame" id="merged"><p class="t-weak">합치는 중…</p></div></div>
    <div class="sheet-foot" id="foot"><button class="btn btn-grey" type="button" id="merge-back">순서 바꾸기</button><a class="btn btn-primary" id="merged-dl" aria-disabled="true">PDF 받기</a></div>`;
  sheet.classList.add("sheet-wide");
  try {
    await loadPdfLib();
    const out = await PDFLib.PDFDocument.create();
    for (const p of ps) {
      const bytes = p.blob ? await p.blob.arrayBuffer() : await (await fetch(`/api/files/${enc(p.file)}`)).arrayBuffer();
      const src = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
      (await out.copyPages(src, src.getPageIndices())).forEach((pg) => out.addPage(pg));
    }
    const url = URL.createObjectURL(new Blob([await out.save()], { type: "application/pdf" }));
    if (S.mergedUrl) URL.revokeObjectURL(S.mergedUrl);
    S.mergedUrl = url;
    $("#merged").innerHTML = `<iframe src="${url}" title="${role} 포트폴리오"></iframe>`;
    const dl = $("#merged-dl"); dl.href = url; dl.download = `portfolio_${role}.pdf`; dl.removeAttribute("aria-disabled");
  } catch (err) {
    $("#merged").innerHTML = `<p class="t-weak">합치지 못했어요: ${esc(err.message)}</p>`;
  }
}

// 추가 시트: 이력서 slot → 이름·파일 only (language comes from the slot). 조각 → 넣을 곳·이름·파일.
const DROP_TEXT = "PDF를 끌어다 놓거나 눌러서 고르세요";
function openAdd(kind, lang = "ko") {
  const isRes = kind === "resume", label = lang === "en" ? "영문" : "국문";
  const sheet = $("#sheet");
  sheet.dataset.key = "";
  sheet.classList.remove("sheet-wide");
  sheet.innerHTML = `<div class="sheet-head"><div style="flex:1"><h2 class="t-title">${isRes ? `${label} 이력서 올리기` : "포트폴리오 조각 추가"}</h2></div><button class="icon-btn" type="button" data-close aria-label="닫기">${X_SM}</button></div>
    <form class="sheet-body add-form" id="add-form">
      ${isRes ? "" : `<div class="field"><span>넣을 곳</span><div class="chips" id="add-roles"><button type="button" class="chip" data-common aria-pressed="false">공통</button>${S.lib.roles.map((r) => `<button type="button" class="chip" data-role="${r}" aria-pressed="false">${r}</button>`).join("")}</div>
        <p class="t-weak hint">공통은 모든 직무 포트폴리오에, 직무를 고르면 그 직무에만 들어가요. 여러 개 골라도 돼요.</p></div>
      <div class="field" id="add-pos-field" hidden><span>공통 조각 위치</span><div class="chips" id="add-pos"><button type="button" class="chip" data-pos="front" aria-pressed="true">맨 앞</button><button type="button" class="chip" data-pos="back" aria-pressed="false">맨 뒤</button></div>
        <p class="t-weak hint">맨 앞은 표지·자기소개처럼 직무 조각보다 먼저, 맨 뒤는 연락처·부록처럼 마지막에 붙어요.</p></div>`}
      <label class="field"><span>이름</span><input class="input" id="add-name" placeholder="${isRes ? `예: ${label} 이력서 v2` : "예: 롯데마트 3040 파일럿 전략"}"></label>
      <div class="field"><span>파일</span>
        <label class="drop" data-drop><span id="drop-label">${DROP_TEXT}</span><input type="file" accept="application/pdf" hidden></label></div>
      <div class="callout callout-grey">프로토타입이라 파일은 올리지 않고 목록에 '올리기 전'으로만 보여 줘요.</div>
    </form>
    <div class="sheet-foot" id="foot"><button class="btn btn-grey" type="button" data-close>닫기</button><button class="btn btn-primary" type="submit" form="add-form">올리기</button></div>`;
  sheet.onclick = (e) => {
    if (!$("#add-form")) return;   // the job sheet reuses #sheet; its buttons have their own handlers
    if (e.target.closest("[data-close]")) return closeSheet();
    const pos = e.target.closest("#add-pos [data-pos]");
    if (pos) { $$("#add-pos [data-pos]").forEach((c) => c.setAttribute("aria-pressed", c === pos)); return; }
    const chip = e.target.closest("#add-roles .chip"); if (chip) chip.setAttribute("aria-pressed", chip.getAttribute("aria-pressed") !== "true");
    if (chip?.hasAttribute("data-common")) $("#add-pos-field").hidden = chip.getAttribute("aria-pressed") !== "true";
  };
  const drop = $("[data-drop]", sheet), fileIn = $("input[type=file]", drop);
  const show = () => {
    const f = fileIn.files[0];
    $("#drop-label").textContent = f ? `✓ ${f.name}` : DROP_TEXT; drop.classList.toggle("has", !!f);
    if (f && !$("#add-name").value) $("#add-name").value = f.name.replace(/\.pdf$/i, "");
  };
  fileIn.onchange = show;
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); fileIn.files = e.dataTransfer.files; show(); };
  $("#add-form").onsubmit = (e) => {
    e.preventDefault();
    const file = fileIn.files[0], name = $("#add-name").value.trim();
    if (!name) return toast("이름을 적어주세요");
    if (!file) return toast("PDF 파일을 골라주세요");
    if (!/\.pdf$/i.test(file.name)) return toast("PDF만 올릴 수 있어요");
    // the File stays in memory so 보기 can merge it; nothing leaves the browser
    const item = { id: String(Date.now()), kind, lang, name, file: file.name, size: fmtSize(file.size), blob: file, roles: [], common: false };
    if (isRes) S.pending = (S.pending || []).filter((x) => !(x.kind === "resume" && x.lang === lang));   // one per slot
    else {
      item.roles = $$("#add-roles .chip[data-role]").filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.role);
      item.common = $("#add-roles .chip[data-common]").getAttribute("aria-pressed") === "true";
      item.pos = $("#add-pos [aria-pressed=true]")?.dataset.pos || "front";
      if (!item.roles.length && !item.common) return toast("넣을 곳을 하나 이상 골라주세요");
    }
    (S.pending ||= []).push(item);
    closeSheet(); viewLibrary(); toast("목록에 넣었어요. 프로토타입이라 저장은 안 해요");
  };
  sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
  setTimeout(() => $("#add-name").focus(), 250);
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
// 공고 시트의 직무·제출물 칩: 누르면 화면에서만 바뀌고, 시트를 닫거나 다른 동작을 할 때 한 번에 저장해요.
S.draft = null;
async function flushDraft(beacon = false) {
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
async function showJob(key) {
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
      ${oneClick(j) && [null, "rec", "prep"].includes(j.status) ? `<div class="row">${oneClickBadge(j)}</div>` : ""}
      <div class="track-pick"><span class="t-sub">판정 이력 · 공통 +</span><div class="chips">${S.meta.roles.map((r) => `<button type="button" class="chip sm" data-track="${r}" aria-pressed="${r === j.track}">${r}</button>`).join("")}</div></div>
      ${(j.reasons || []).length ? `<div class="callout callout-grey"><b>잘 맞는 이유</b><ul>${list(j.reasons)}</ul></div>` : ""}
      ${(j.blockers || []).length ? `<div class="callout callout-yellow"><b>걸리는 점</b><ul>${list(j.blockers)}</ul></div>` : ""}
      ${!j.judged ? `<p class="t-weak">아직 모델이 공고 본문을 읽지 않았어요. 다음 수집 때 판정돼요.</p>` : ""}
      <dl class="kv">
        <dt>공고 원문</dt><dd><a class="link" href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.url.replace(/^https?:\/\//, ""))} ↗</a></dd>
        <dt>적합도</dt><dd>${j.fit ?? "-"}${j.fit != null ? " / 100" : ""}</dd>
        <dt>마감</dt><dd>${esc(j.deadline || "채용시 마감")}</dd>
        <dt>근무 기간</dt><dd>${j.work_period ? esc(j.work_period) : no}</dd>
      </dl>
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

function foot(j) {
  const f = $("#foot"), st = j.status;
  const refresh = async (msg) => { if (msg) toast(msg); await showJob(j.key); render(); };
  const b = (label, cls, fn) => { const x = document.createElement("button"); x.className = "btn " + cls; x.innerHTML = label; x.onclick = fn; f.appendChild(x); return x; };
  if (st === "pass") b("되살리기", "btn-grey", async () => { await act(j.key, "unpass"); refresh("되살렸어요"); });
  else if (st !== "expired") b("패스", "btn-grey", async () => { await act(j.key, "pass"); refresh("패스했어요. 목록 아래에서 되살릴 수 있어요"); });
  const BACK = { prep: ["지원 취소", "추천으로 되돌렸어요"], draft: ["초안 취소", "지원 중으로 되돌렸어요"], sent: ["제출 취소", "초안 저장됨으로 되돌렸어요"], result: ["결과 취소", "제출로 되돌렸어요"] };
  if (BACK[st]) b(BACK[st][0], "btn-grey", async () => { await act(j.key, "back"); refresh(BACK[st][1]); });
  if ([null, "rec"].includes(st)) b("지원하기", "btn-primary", async () => { await act(j.key, "apply", { note: "지원하기" }); refresh("지원 중으로 옮겼어요"); });
  if (st === "prep") {
    if (j.prep_mode === "자동") b("자동 준비 실행", "btn-primary", () => runPrepare(j));
    else b("제출했어요", "btn-primary", async () => { await act(j.key, "sent"); refresh("제출로 옮겼어요"); });
  }
  if (st === "draft") b("제출했어요", "btn-primary", async () => { await act(j.key, "sent"); refresh("제출로 옮겼어요"); });
}

async function runPrepare(j) {
  // prototype: shows the five steps of 준비 실행 without writing a mail or touching Gmail
  if (j.status !== "prep") j = await act(j.key, "apply", { note: "지원하기" });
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
function closeSheet() {
  const s = $("#sheet"); s.classList.remove("open", "sheet-wide"); s.setAttribute("aria-hidden", "true"); $("#scrim").classList.remove("open");
  flushDraft().then((saved) => { if (saved) { toast("저장했어요"); render(); } });
}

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
