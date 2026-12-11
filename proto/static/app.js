"use strict";
// 공고함 프로토타입: 추천 · 지원 · 내 자료 (+ 전체 공고, 설정). Vanilla JS, one file.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const S = { view: "rec", meta: null, open: null, mineFile: "공통", allQ: "", allStatus: "", allTrack: "" };
const NEED_LABEL = { need_portfolio: "포트폴리오", need_resume_ko: "국문 이력서", need_resume_en: "영문 이력서", need_essay: "지원서·자소서" };
const NEED_SHORT = { need_portfolio: "포", need_resume_ko: "국", need_resume_en: "영", need_essay: "지" };

async function api(path, opt = {}) {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opt, body: opt.body ? JSON.stringify(opt.body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || r.statusText);
  return d;
}

let toastTimer;
function toast(msg, undo) {
  const t = $("#toast");
  t.innerHTML = `<span>${esc(msg)}</span>` + (undo ? `<button>되돌리기</button>` : "");
  t.hidden = false;
  if (undo) $("button", t).onclick = async () => { t.hidden = true; await undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

async function act(key, action, extra = {}) {
  try { return await api(`/api/jobs/${encodeURIComponent(key)}/act`, { method: "POST", body: { action, ...extra } }); }
  catch (e) { toast(e.message); throw e; }
}

// ---------- pieces ----------
function logo(j) {
  return j.logo ? `<div class="logo" style="background-image:url('${esc(j.logo)}')"></div>` : `<div class="logo">${esc((j.company || "?").slice(0, 1))}</div>`;
}
function dday(j) {
  if (j.days_left == null) return `<span class="chip">상시</span>`;
  if (j.days_left < 0) return `<span class="chip">마감</span>`;
  const cls = j.days_left <= 3 ? "chip soon" : "chip";
  return `<span class="${cls}">D-${j.days_left === 0 ? "day" : j.days_left}</span>`;
}
function needs(j) {
  return `<div class="needs" title="필수 제출물">` + Object.keys(NEED_SHORT).map((k) =>
    `<span class="${j[k] === "필수" ? "nreq" : j[k] === "모름" ? "unk" : ""}" title="${NEED_LABEL[k]}: ${esc(j[k])}">${NEED_SHORT[k]}</span>`).join("") + `</div>`;
}
function row(j, opts = {}) {
  const why = (j.reasons || [])[0] || (j.verdict === "미판정" ? "아직 판정 전이에요" : "");
  return `<div class="row" data-key="${esc(j.key)}">
    ${logo(j)}
    <div class="who"><div class="co">${esc(j.company)} · ${esc(j.track)}${j.is_new && opts.showNew ? ` <span class="chip new">새로</span>` : ""}</div>
      <div class="ti">${esc(j.title)}</div><div class="why">${esc(why)}</div></div>
    <div class="meta">${opts.showStatus ? `<span class="chip ${j.status === "rec" ? "blue" : ""}">${esc(j.status_label)}</span>` : ""}${needs(j)}${dday(j)}<span class="fit ${j.fit >= 70 ? "hi" : ""}">${j.fit ?? "–"}</span></div>
    <div class="acts">${opts.actions ? `
      <button class="icon heart ${j.status === "saved" ? "on" : ""}" data-act="heart" title="관심">♥</button>
      <button class="icon" data-act="pass" title="패스">✕</button>` : ""}</div>
  </div>`;
}
function bindRows(root, reload) {
  root.querySelectorAll(".row, .card").forEach((el) => {
    el.addEventListener("click", async (ev) => {
      const b = ev.target.closest("[data-act]");
      const key = el.dataset.key;
      if (!b) return openDetail(key);
      ev.stopPropagation();
      const a = b.dataset.act;
      if (a === "heart") {
        await act(key, "heart");
        toast("관심에 담았어요. 지원 메뉴에서 볼 수 있어요.", async () => { await act(key, "unheart"); reload(); });
      } else if (a === "pass") {
        await act(key, "pass");
        toast("패스했어요. 전체 공고에서 되살릴 수 있어요.", async () => { await act(key, "unpass"); reload(); });
      }
      reload();
    });
  });
}

// ---------- views ----------
async function viewRec() {
  const jobs = await api("/api/jobs?view=rec");
  const meta = S.meta;
  const ok = jobs.filter((j) => j.verdict === "지원 가능"), chk = jobs.filter((j) => j.verdict !== "지원 가능");
  const v = $("#view");
  if (!jobs.length) {
    v.innerHTML = `<h1>추천</h1><div class="empty">지금 맞는 공고가 없어요.<br><small>마지막 수집 ${esc(meta.ingested || "-")}</small><br><br><button class="btn ghost" data-go="all">전체 공고 보기</button></div>`;
    $("[data-go]", v).onclick = () => go("all");
    return;
  }
  v.innerHTML = `<h1>추천</h1><p class="lead">핏이 높은 순서예요. 매일 08:00 수집 때 갱신돼요 · 피드 ${esc(meta.feed_date || "-")}</p>
    <h2>지원 가능 <span class="n">${ok.length}</span></h2><div class="list">${ok.map((j) => row(j, { actions: true, showNew: true })).join("") || `<div class="empty">없어요</div>`}</div>
    <h2>확인 필요 <span class="n">${chk.length}</span></h2><div class="list">${chk.map((j) => row(j, { actions: true, showNew: true })).join("") || `<div class="empty">없어요</div>`}</div>`;
  bindRows(v, render);
}

async function viewApply() {
  const jobs = await api("/api/jobs?view=apply");
  const by = (f) => jobs.filter(f);
  const card = (j) => `<div class="card" data-key="${esc(j.key)}"><div class="co">${esc(j.company)}</div><div class="ti">${esc(j.title)}</div>
    <div class="foot">${dday(j)}${j.status === "result" ? `<span class="chip dark">${esc(j.result)}</span>` : ""}${j.status === "draft" ? `<span class="chip blue">초안 저장됨</span>` : ""}${needs(j)}</div></div>`;
  const list = (arr) => arr.map(card).join("") || `<div class="none">없어요</div>`;
  const prep = by((j) => j.status === "prep" || j.status === "draft");
  const v = $("#view");
  v.innerHTML = `<h1>지원</h1><p class="lead">공고마다 상태는 하나예요. 지금 손댈 건 준비 중 칸에 있어요.</p>
    <div class="board">
      <div class="col"><h3>관심 <span class="n">${by((j) => j.status === "saved").length}</span></h3>${list(by((j) => j.status === "saved"))}</div>
      <div class="col"><h3>준비 중 <span class="n">${prep.length}</span></h3>
        <h4>자동 준비 완료</h4>${list(prep.filter((j) => j.status === "draft"))}
        <h4>직접 써야 함</h4>${list(prep.filter((j) => j.status === "prep" && j.prep_mode === "직접"))}
        <h4>확인 필요</h4>${list(prep.filter((j) => j.status === "prep" && j.prep_mode !== "직접"))}</div>
      <div class="col"><h3>제출 <span class="n">${by((j) => j.status === "sent").length}</span></h3>${list(by((j) => j.status === "sent"))}</div>
      <div class="col"><h3>결과 <span class="n">${by((j) => j.status === "result").length}</span></h3>${list(by((j) => j.status === "result"))}</div>
    </div>`;
  bindRows(v, render);
}

async function viewAll() {
  const jobs = await api("/api/jobs?view=all");
  const labels = S.meta.labels;
  const q = S.allQ.trim().toLowerCase();
  const shown = jobs.filter((j) => (!q || (j.company + " " + j.title).toLowerCase().includes(q))
    && (!S.allStatus || (j.status || "none") === S.allStatus) && (!S.allTrack || j.track === S.allTrack));
  const v = $("#view");
  v.innerHTML = `<h1>전체 공고</h1><p class="lead">추천에 오르지 않은 공고까지 모두예요. 패스한 공고도 여기서 되살려요.</p>
    <div class="filters"><input id="q" placeholder="회사나 직무 이름" value="${esc(S.allQ)}">
      <select id="fs"><option value="">모든 상태</option>${Object.entries(labels).map(([k, l]) => `<option value="${k}" ${S.allStatus === k ? "selected" : ""}>${esc(l)} (${S.meta.counts[k] || 0})</option>`).join("")}</select>
      <select id="ft"><option value="">모든 직무</option>${S.meta.roles.map((r) => `<option ${S.allTrack === r ? "selected" : ""}>${r}</option>`).join("")}</select></div>
    <div class="list">${shown.map((j) => row(j, { showStatus: true })).join("") || `<div class="empty">조건에 맞는 공고가 없어요</div>`}</div>`;
  $("#q").oninput = (e) => { S.allQ = e.target.value; clearTimeout(S.qt); S.qt = setTimeout(async () => { await viewAll(); const i = $("#q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); };
  $("#fs").onchange = (e) => { S.allStatus = e.target.value; viewAll(); };
  $("#ft").onchange = (e) => { S.allTrack = e.target.value; viewAll(); };
  bindRows(v, render);
}

async function viewMine() {
  const lib = await api("/api/library");
  const v = $("#view");
  const careerBtns = lib.career.map((c) => `<button data-file="${esc(c.role)}" class="${S.mineFile === c.role ? "on" : ""}">${esc(c.role)} <small>${c.chars ? c.chars.toLocaleString() + "자" : "비어 있음"}</small></button>`).join("");
  const res = (lang) => lib.resumes.filter((r) => (r.lang || "ko") === lang);
  v.innerHTML = `<h1>내 자료</h1><p class="lead">공통 원본 + 직무 = 직무별 결과. 이력은 판정에, 이력서와 포트폴리오는 준비에 쓰여요.</p>
    <div class="mine-grid">
      <div>
        <div class="panel files"><h3>이력</h3>${careerBtns}</div>
        <div class="panel" style="margin-top:12px"><h3>이력서</h3>
          <div>국문 ${res("ko").length ? res("ko").map((r) => `<a href="/api/files/${r.file}" target="_blank">${esc(r.name)}</a>`).join(", ") : `<span class="note">아직 없어요</span>`}</div>
          <div>영문 ${res("en").length ? res("en").map((r) => `<a href="/api/files/${r.file}" target="_blank">${esc(r.name)}</a>`).join(", ") : `<span class="note">아직 없어요</span>`}</div>
          <p class="note">비어 있는 동안 이력서가 필수인 공고는 '확인 필요'로 남아요.</p></div>
      </div>
      <div>
        <div class="panel"><h3 style="display:flex;justify-content:space-between">${esc(S.mineFile)} 이력 <span class="save-state" id="ss"></span></h3>
          <textarea class="editor" id="ed" spellcheck="false" placeholder="마크다운으로 써요"></textarea></div>
        <div class="panel" style="margin-top:12px"><h3>포트폴리오: 조각 → 직무별 완성본</h3>
          ${lib.portfolio.length ? `<table class="matrix"><tr><th>조각 (순서대로)</th>${lib.roles.map((r) => `<th>${r}</th>`).join("")}</tr>
            ${lib.portfolio.map((p) => `<tr><td><a href="/api/files/${p.file}" target="_blank">${esc(p.title)}</a></td>${lib.roles.map((r) => `<td>${p.common ? `<span class="dot c" title="공통"></span>` : (p.roles || []).includes(r) ? `<span class="dot"></span>` : ""}</td>`).join("")}</tr>`).join("")}
            <tr><td><b>완성본 장수</b></td>${lib.roles.map((r) => `<td><b>${lib.built[r].length}</b></td>`).join("")}</tr></table>
            <p class="note"><span class="dot c"></span> 공통 조각은 모든 완성본에, <span class="dot"></span> 직무 조각은 그 직무 완성본에만 들어가요.</p>`
            : `<p class="note">아직 올린 조각이 없어요.</p>`}
        </div>
      </div>
    </div>`;
  v.querySelectorAll("[data-file]").forEach((b) => (b.onclick = () => { S.mineFile = b.dataset.file; viewMine(); }));
  const c = await api(`/api/career/${encodeURIComponent(S.mineFile)}`);
  const ed = $("#ed"), ss = $("#ss");
  ed.value = c.text;
  ss.textContent = c.updated ? `저장됨 ${c.updated}` : "";
  let t;
  ed.oninput = () => {
    ss.textContent = "입력 중…";
    clearTimeout(t);
    t = setTimeout(async () => {
      try { const r = await api(`/api/career/${encodeURIComponent(S.mineFile)}`, { method: "PUT", body: { text: ed.value } }); ss.textContent = `저장됨 ${r.updated}`; }
      catch (e) { ss.textContent = "저장 실패: " + e.message; }
    }, 800);
  };
}

async function viewSettings() {
  const m = S.meta;
  $("#view").innerHTML = `<h1>설정</h1><p class="lead">혼자 쓰는 사이트라 계정·로그인은 없어요. 배포하면 Cloudflare Access가 내 이메일 하나만 들여보내요.</p>
    <div class="panel"><h3>수집</h3>
      <div class="req"><span class="k">피드 날짜</span><span>${esc(m.feed_date || "-")}</span><span class="k">가져온 시각</span><span>${esc(m.ingested || "-")}</span></div>
      <p class="note">프로토타입은 PC에 있는 피드(feed/active.enc.json)를 SQLite로 옮겨 써요. 매일 수집이 새 피드를 올리면 git pull 뒤 아래 버튼을 눌러요.</p>
      <button class="btn ghost" id="ing">피드 다시 가져오기</button> <span class="note" id="ingr"></span></div>
    <div class="panel" style="margin-top:12px"><h3>직무 트랙</h3><div>${m.roles.map((r) => `<span class="chip">${r}</span>`).join(" ")}</div><p class="note">켜고 끄기는 다음 단계(P2)예요.</p></div>`;
  $("#ing").onclick = async () => {
    const r = await api("/api/ingest", { method: "POST" });
    $("#ingr").textContent = r.feed_locked ? "피드가 잠겨 있어요 (.env의 DASHBOARD_PASSWORD 확인)" : `새 공고 ${r.added}개, 갱신 ${r.updated}개`;
    S.meta = await api("/api/meta");
  };
}

// ---------- detail ----------
async function openDetail(key) {
  S.open = key;
  const [j, ev] = await Promise.all([api(`/api/jobs/${encodeURIComponent(key)}`), api(`/api/jobs/${encodeURIComponent(key)}/events`)]);
  const reqLine = (label, val) => `<span class="k">${label}</span><span>${val}</span>`;
  const blockers = j.blockers || [];
  const fmt = (v) => (v ? esc(v) : `<span class="no">공고에 없음</span>`);
  const need = (k) => `<div class="need ${j[k] === "필수" ? "req-v" : ""}"><div class="k">${NEED_LABEL[k]}</div>
      <select data-need="${k}">${S.meta.need_values.map((v) => `<option ${j[k] === v ? "selected" : ""}>${v}</option>`).join("")}</select>
      ${(j.need_user || []).includes(k) ? `<div class="mine">내가 정함</div>` : ""}</div>`;
  $("#detail").innerHTML = `
    <div class="d-head">${logo(j)}<div><div class="co">${esc(j.company)} · ${esc(j.track)}</div><h1>${esc(j.title)}</h1></div>
      <button class="icon close" id="x" title="닫기">✕</button></div>
    <div class="d-sum"><span class="chip ${["rec", "saved"].includes(j.status) ? "blue" : "dark"}">${esc(j.status_label)}${j.result ? " · " + esc(j.result) : ""}</span>${dday(j)}
      ${j.deadline ? `<span class="chip">마감 ${esc(j.deadline)}</span>` : ""}<a class="chip" href="${esc(j.url)}" target="_blank" rel="noopener">원문 열기 ↗</a></div>

    <div class="sec"><h3>판정과 근거</h3>
      ${j.judged ? `<div class="verdict"><span class="big">${j.fit}</span><b>${esc(j.verdict)}</b></div>
        <ul class="reasons">${(j.reasons || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : `<p class="note">아직 판정 전이에요. 매일 수집 때 판정돼요.</p>`}</div>

    <div class="sec"><h3>요건 체크</h3>
      <div class="req">${reqLine("근무 기간", j.work_period ? esc(j.work_period) : `<span class="no">공고에 없음</span>`)}${reqLine("경력 조건", esc(j.career || "-"))}</div>
      ${blockers.length ? `<ul class="reasons blockers">${blockers.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : j.judged ? `<p class="note">걸리는 요건이 없어요.</p>` : ""}</div>

    <div class="sec"><h3>판정에 쓴 이력 <select class="inline" id="trk">${S.meta.roles.map((r) => `<option ${j.track === r ? "selected" : ""}>${r}</option>`).join("")}</select></h3>
      <p style="margin:0">공통 + ${esc(j.track)} <button class="btn text sm" id="tocareer">내 자료에서 보기 →</button></p></div>

    <div class="sec"><h3>제출물</h3>
      <div class="need-grid">${Object.keys(NEED_LABEL).map(need).join("")}</div>
      <div class="mode">준비 방식 <b>${esc(j.prep_mode)}</b> <span class="note">· 지원서 필수나 사이트 지원이면 직접, 모름이 있으면 확인 필요, 나머지는 자동</span></div></div>

    <div class="sec"><h3>제출 형식</h3>
      <div class="fmt">${reqLine("지원 방법", j.apply_mode === "email" ? "메일" : j.apply_mode === "site" ? "사이트" : `<span class="no">모름</span>`)}
        ${reqLine("받는 주소", (j.apply_to || []).length ? esc(j.apply_to.join(", ")) : `<span class="no">공고에 없음</span>`)}
        ${reqLine("메일 제목", fmt(j.subject_format))}${reqLine("파일명", fmt(j.filename_format))}${reqLine("안내", fmt(j.how_to_apply))}</div></div>

    <div class="sec"><h3>다음 행동</h3><div class="next" id="next"></div><div id="run"></div></div>

    <div class="sec"><h3>상태 기록</h3><ul class="events">${ev.map((e) => `<li>${esc(e.at)} · ${esc(e.from_label ?? "")} → <b>${esc(e.to_label)}</b>${e.note ? " · " + esc(e.note) : ""}</li>`).join("")}</ul></div>`;
  renderNext(j);
  $("#x").onclick = closeDetail;
  $("#tocareer").onclick = () => { S.mineFile = j.track; closeDetail(); go("mine"); };
  $("#trk").onchange = async (e) => { await api(`/api/jobs/${encodeURIComponent(key)}/track`, { method: "POST", body: { track: e.target.value } }); openDetail(key); };
  $("#detail").querySelectorAll("[data-need]").forEach((s) => (s.onchange = async () => {
    await api(`/api/jobs/${encodeURIComponent(key)}/need`, { method: "POST", body: { field: s.dataset.need, value: s.value } });
    openDetail(key); render();
  }));
  $("#drawer").hidden = false;
  $("#scrim").hidden = false;
}

function renderNext(j) {
  const n = $("#next");
  const refresh = async () => { await openDetail(j.key); render(); };
  const btn = (label, cls, fn) => { const b = document.createElement("button"); b.className = "btn " + cls; b.textContent = label; b.onclick = fn; n.appendChild(b); };
  const st = j.status;
  if (["rec", "saved", null, "expired"].includes(st) && st !== "expired") {
    if (j.prep_mode === "자동") btn("준비하기", "", () => runPrepare(j));
    else if (j.prep_mode === "직접") btn("사이트에서 지원", "", async () => { window.open(j.url, "_blank", "noopener"); if (st) { await act(j.key, "prepare", { note: "사이트에서 지원" }); } refresh(); });
    else btn("원문 열고 제출물 확인", "", () => window.open(j.url, "_blank", "noopener"));
    if (st === "rec") btn("♥ 관심", "ghost", async () => { await act(j.key, "heart"); refresh(); });
    if (st === "saved") btn("관심 해제", "ghost", async () => { await act(j.key, "unheart"); refresh(); });
  }
  if (st === "prep") {
    if (j.prep_mode === "자동") btn("자동 준비 실행", "", () => runPrepare(j));
    btn("제출했어요", j.prep_mode === "자동" ? "ghost" : "", async () => { await act(j.key, "sent"); toast("제출로 옮겼어요"); refresh(); });
  }
  if (st === "draft") btn("제출했어요", "", async () => { await act(j.key, "sent"); toast("제출로 옮겼어요"); refresh(); });
  if (st === "sent" || st === "result") {
    const s = document.createElement("select"); s.className = "inline";
    s.innerHTML = `<option value="">결과 선택</option>` + S.meta.results.map((r) => `<option ${j.result === r ? "selected" : ""}>${r}</option>`).join("");
    s.onchange = async () => { if (s.value) { await act(j.key, "result", { result: s.value }); refresh(); } };
    n.appendChild(s);
    if (st === "sent") btn("제출 취소", "text", async () => { await act(j.key, "unsent"); refresh(); });
  }
  if (st === "pass") btn("되살리기", "", async () => { await act(j.key, "unpass"); refresh(); });
  if (st === "expired") n.insertAdjacentHTML("beforeend", `<span class="note">마감된 공고예요.</span>`);
  if (st && !["pass", "expired"].includes(st)) btn("패스", "text", async () => { await act(j.key, "pass"); toast("패스했어요", async () => { await act(j.key, "unpass"); refresh(); }); refresh(); });
}

async function runPrepare(j) {
  // prototype: shows the five steps of 준비 실행 (F4-2) without writing a mail or touching Gmail
  if (j.status !== "prep") j = await act(j.key, "prepare", { note: "준비하기" });
  const steps = ["자격 요건 다시 확인", "메일 본문 작성 (Sonnet)", "이력서 붙이기 (" + [j.need_resume_ko !== "불필요" && "국문", j.need_resume_en !== "불필요" && "영문"].filter(Boolean).join("·") + ")",
    j.need_portfolio === "불필요" ? "포트폴리오 필요 없음" : `${j.track} 포트폴리오 완성본 붙이기`, "Gmail 임시보관함에 저장 (보내지 않음)"];
  const run = $("#run");
  run.innerHTML = `<ul class="steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p class="note">프로토타입이라 흐름만 보여 줘요. 실제 메일과 초안은 만들지 않아요.</p>`;
  const lis = run.querySelectorAll("li");
  for (const li of lis) { await new Promise((r) => setTimeout(r, 350)); li.classList.add("done"); }
  await act(j.key, "drafted", { note: "자동 준비 (프로토타입)" });
  toast("초안 저장됨으로 옮겼어요");
  render();
  const keep = run.innerHTML;
  await openDetail(j.key);
  $("#run").innerHTML = keep;
}

function closeDetail() { S.open = null; $("#drawer").hidden = true; $("#scrim").hidden = true; }

// ---------- routing ----------
async function render() {
  S.meta = await api("/api/meta");
  document.querySelectorAll(".top nav button").forEach((b) => b.classList.toggle("on", b.dataset.view === S.view));
  const fn = { rec: viewRec, apply: viewApply, mine: viewMine, all: viewAll, settings: viewSettings }[S.view];
  if (S.view === "mine" && $("#ed") && document.activeElement === $("#ed")) return; // don't wipe the editor while typing
  await fn();
}
function go(view) { S.view = view; location.hash = view; window.scrollTo(0, 0); render(); }

document.querySelectorAll(".top nav button").forEach((b) => (b.onclick = () => go(b.dataset.view)));
$("#scrim").onclick = closeDetail;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDetail(); });
S.view = (location.hash || "#rec").slice(1);
if (!["rec", "apply", "mine", "all", "settings"].includes(S.view)) S.view = "rec";
render().catch((e) => ($("#view").innerHTML = `<div class="empty">불러오지 못했어요: ${esc(e.message)}</div>`));
