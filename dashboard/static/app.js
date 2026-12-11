"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, opts = {}) {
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
const S = { data: null, lib: null, filter: "all", track: "전체", q: "" };
const FILTERS = [
  ["all", "전체"], ["new", "새 공고"], ["yes", "지원 가능"], ["mail", "메일 지원"],
  ["soon", "마감 임박"], ["saved", "관심"], ["applied", "지원함"],
];
const today = () => S.data?.date || new Date().toISOString().slice(0, 10);
const dday = (d) => {
  if (!d) return null;
  const ms = new Date(d + "T00:00:00+09:00") - new Date(today() + "T00:00:00+09:00");
  return Math.round(ms / 86400000);
};
const judge = (j) => (j.llm && j.llm.judge) || {};
const cls = (j) => (j.llm && j.llm.classify) || {};
const isMail = (j) => !!judge(j).apply_by_email && (judge(j).apply_to || []).length > 0;
const deadline = (j) => j.deadline || "";

function match(j, f) {
  const st = j.status || {};
  if (f !== "hidden" && st.hidden) return false;
  switch (f) {
    case "new": return j.first_seen === today();
    case "yes": return judge(j).eligible === "yes";
    case "mail": return isMail(j);
    case "soon": { const d = dday(deadline(j)); return d !== null && d >= 0 && d <= 3; }
    case "saved": return !!st.saved;
    case "applied": return !!st.applied;
    default: return true;
  }
}
function visible() {
  const q = S.q.trim().toLowerCase();
  return S.data.jobs.filter((j) => match(j, S.filter)
    && (S.track === "전체" || j.track === S.track)
    && (!q || (j.company + " " + j.title).toLowerCase().includes(q)));
}

/* ---------------- jobs view ---------------- */
const AV = [["--blue-50", "--blue-600"], ["--green-50", "--green-700"], ["--orange-50", "--orange-700"], ["--grey-100", "--grey-700"], ["--red-50", "--red-700"]];
function avatar(name) {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [bg, fg] = AV[h % AV.length];
  return `<div class="avatar" style="background:var(${bg});color:var(${fg})">${esc((name || "?").replace(/^\(주\)|^㈜/, "").trim().charAt(0))}</div>`;
}
function verdictBadge(j) {
  const e = judge(j).eligible;
  if (e === "yes") return `<span class="badge badge-green">지원 가능</span>`;
  if (e === "unclear") return `<span class="badge badge-orange">확인 필요</span>`;
  if (e === "no") return `<span class="badge badge-red">요건 미달</span>`;
  return "";
}
function ddayBadge(j) {
  const d = dday(deadline(j));
  if (d === null) return `<span>상시·채용시</span>`;
  if (d < 0) return `<span>마감</span>`;
  return d <= 3 ? `<span class="badge badge-red">D-${d === 0 ? "DAY" : d}</span>` : `<span>D-${d}</span>`;
}
const SRC = { jasoseol: "자소설", catch: "캐치", linkareer: "링커리어", insightbay: "인사이트베이" };

function renderStats() {
  const all = S.data.jobs.filter((j) => !(j.status || {}).hidden);
  const n = (f) => all.filter((j) => match(j, f)).length;
  $("#stats").innerHTML = [
    ["진행 중 공고", all.length], ["지원 가능", n("yes")], ["메일로 지원", n("mail")], ["3일 안에 마감", n("soon")],
  ].map(([k, v]) => `<div class="stat"><span class="t-sub">${k}</span><b>${v}</b></div>`).join("");
  $("#chips").innerHTML = FILTERS.map(([k, label]) =>
    `<button class="chip" aria-pressed="${S.filter === k}" data-f="${k}">${label}<span class="n">${n(k)}</span></button>`).join("");
  $("#tracks").innerHTML = ["전체", ...S.data.roles].map((t) =>
    `<button class="tab" aria-selected="${S.track === t}" data-t="${t}">${t}</button>`).join("");
}

function renderList() {
  const rows = visible();
  if (!rows.length) {
    $("#list").innerHTML = `<div class="empty"><b>조건에 맞는 공고가 없어요</b>필터를 바꾸거나 최신 공고를 받아보세요</div>`;
    return;
  }
  $("#list").innerHTML = rows.map((j) => {
    const jd = judge(j), c = cls(j);
    const score = jd.fit_score ?? (c.relevance ? c.relevance * 20 : "");
    const isNew = j.first_seen === today();
    return `<div class="list-row" data-key="${esc(j.key)}" tabindex="0">
      ${avatar(j.company)}
      <div class="main">
        <div class="title">${esc(j.title)}</div>
        <div class="meta">${esc(j.company)}<i class="dot"></i>${ddayBadge(j)}<i class="dot"></i>${SRC[j.source] || j.source}
          ${verdictBadge(j)} ${isMail(j) ? '<span class="badge badge-blue">메일 지원</span>' : ""}
          ${isNew ? '<span class="badge badge-grey">NEW</span>' : ""}
          ${(j.status || {}).applied ? '<span class="badge badge-grey">지원함</span>' : ""}
          ${(j.status || {}).drafted ? '<span class="badge badge-blue">초안 있음</span>' : ""}</div>
      </div>
      <div class="score">${score === "" ? "" : esc(score)}</div>
    </div>`;
  }).join("");
}

function renderJobs() {
  const d = S.data;
  $("#feed-date").textContent = `${d.date || "아직 수집 전"} 기준 · ${d.llm_ready ? "모델 판단 켜짐" : "모델 판단 꺼짐(.env에 ANTHROPIC_API_KEY)"}`;
  const nNew = d.jobs.filter((j) => j.first_seen === today()).length;
  $("#hero-title").textContent = nNew ? `오늘 새 공고 ${nNew}건이 있어요` : "새로 올라온 공고는 없어요";
  renderStats(); renderList();
}

async function loadJobs() {
  S.data = await api("/api/jobs");
  renderJobs();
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
      ${avatar(j.company)}
      <div class="main" style="flex:1;min-width:0"><p class="t-sub" style="margin:0">${esc(j.company)}</p><h2 class="t-title">${esc(j.title)}</h2></div>
      <button class="icon-btn" data-close aria-label="닫기"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </div>
    <div class="sheet-body stack">
      <div class="row" style="flex-wrap:wrap">${verdictBadge(j)} ${isMail(j) ? '<span class="badge badge-blue">메일 지원</span>' : ""} <span class="badge badge-grey">${esc(j.track)}</span> ${c.role_family ? `<span class="badge badge-grey">${esc(c.role_family)}</span>` : ""}</div>
      ${jd.fit_reasons?.length ? `<div class="callout callout-blue"><b>잘 맞는 이유</b><ul>${list(jd.fit_reasons)}</ul></div>` : ""}
      ${jd.blockers?.length ? `<div class="callout callout-red"><b>걸리는 점</b><ul>${list(jd.blockers)}</ul></div>` : ""}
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
      <button class="btn btn-grey" data-act="applied">${st.applied ? "지원 취소" : "지원함"}</button>
      <button class="btn btn-grey" data-act="hidden">${st.hidden ? "다시 보기" : "숨기기"}</button>
      <span class="spacer"></span>
      <a class="btn btn-weak" href="${esc(j.url)}" target="_blank" rel="noopener">공고 열기</a>
      <button class="btn btn-primary" data-act="draft">메일 초안 만들기</button>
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
  toast({ saved: val ? "관심 공고에 담았어요" : "관심에서 뺐어요", applied: val ? "지원함으로 표시했어요" : "지원 표시를 지웠어요", hidden: val ? "목록에서 숨겼어요" : "다시 보이게 했어요" }[act]);
});
$("#sheet").addEventListener("change", async (e) => {
  if (!e.target.matches("[data-track]")) return;
  const key = $("#sheet").dataset.key;
  const j = S.data.jobs.find((x) => x.key === key);
  j.status = await api(`/api/jobs/${enc(key)}/status`, { json: { track: e.target.value } });
  j.track = e.target.value; renderJobs(); toast(`${j.track} 포트폴리오를 쓸게요`);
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
function roleChips(selected, sm = false, common = false) {
  return `<button type="button" class="chip ${sm ? "sm" : ""}" data-common aria-pressed="${common}">공통</button>` +
    S.lib.roles.map((r) => `<button type="button" class="chip ${sm ? "sm" : ""}" data-role="${r}" aria-pressed="${selected.includes(r)}">${r}</button>`).join("");
}
function renderLibrary() {
  const L = S.lib;
  $("#resumes").innerHTML = L.resumes.length ? L.resumes.map((r) => `
    <div class="list-row"><div class="pdf-ic">PDF</div><div class="main"><div class="title">${esc(r.name)}</div>
      <div class="meta"><span class="badge badge-grey">${r.lang === "en" ? "영문" : "국문"}</span></div></div>
      <a class="btn btn-grey btn-sm" href="/api/files/${r.file}" target="_blank">보기</a>
      <button class="btn btn-danger btn-sm" data-del="resume/${r.id}">삭제</button></div>`).join("")
    : `<div class="empty"><b>올린 이력서가 없어요</b>국문, 영문 버전을 하나씩 올려두면 공고 언어에 맞춰 골라요</div>`;
  const pieces = [...L.portfolio].sort((a, b) => (a.order || 0) - (b.order || 0));
  $("#pieces").innerHTML = pieces.length ? pieces.map((p) => `
    <div class="list-row" data-piece="${p.id}"><div class="pdf-ic">PDF</div><div class="main"><div class="title">${esc(p.title)}</div>
      <div class="role-chips">${roleChips(p.roles || [], true, !!p.common)}</div></div>
      <input class="input order-in" type="number" value="${p.order || 0}" style="width:72px" title="순서">
      <a class="btn btn-grey btn-sm" href="/api/files/${p.file}" target="_blank">보기</a>
      <button class="btn btn-danger btn-sm" data-del="portfolio/${p.id}">삭제</button></div>`).join("")
    : `<div class="empty"><b>포트폴리오 조각이 없어요</b>표지·소개는 공통으로, 프로젝트는 직무 태그를 달아 올려주세요</div>`;
  $("#piece-roles").innerHTML = roleChips([], false, false);
  $("#builds").innerHTML = L.roles.map((r) => {
    const items = L.portfolio.filter((p) => p.common || (p.roles || []).includes(r))
      .sort((a, b) => (a.common ? 0 : 1) - (b.common ? 0 : 1) || (a.order || 0) - (b.order || 0));
    return `<div class="build"><b class="t-heading">${r}</b>
      <ol>${items.map((p) => `<li>${esc(p.title)}</li>`).join("") || "<span class='t-weak'>조각 없음</span>"}</ol>
      <button class="btn btn-weak btn-sm" data-build="${r}" ${items.length ? "" : "disabled"}>PDF 만들기</button></div>`;
  }).join("");
}
async function loadLibrary() { S.lib = await api("/api/library"); renderLibrary(); }

$("#view-library").addEventListener("click", async (e) => {
  const del = e.target.closest("[data-del]")?.dataset.del;
  if (del) {
    if (!confirm("이 파일을 문서함에서 지울까요?")) return;
    await api(`/api/library/${del}`, { method: "DELETE" }); await loadLibrary(); return toast("지웠어요");
  }
  const b = e.target.closest("[data-build]")?.dataset.build;
  if (b) {
    try { const r = await api(`/api/portfolio/${encodeURIComponent(b)}`, { method: "POST" }); window.open(r.url, "_blank"); toast(`${b} 포트폴리오 ${r.pieces.length}개 조각을 합쳤어요`); }
    catch (err) { toast(err.message); }
    return;
  }
  const chip = e.target.closest(".chip[data-role], .chip[data-common]");
  if (chip) {
    chip.setAttribute("aria-pressed", chip.getAttribute("aria-pressed") !== "true");
    const row = chip.closest("[data-piece]");
    if (row) {
      const roles = $$(".chip[data-role]", row).filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.role);
      const common = $(".chip[data-common]", row).getAttribute("aria-pressed") === "true";
      await api(`/api/library/portfolio/${row.dataset.piece}`, { method: "PATCH", json: { roles, common } });
      await loadLibrary();
    }
  }
});
$("#view-library").addEventListener("change", async (e) => {
  if (!e.target.matches(".order-in")) return;
  const row = e.target.closest("[data-piece]");
  await api(`/api/library/portfolio/${row.dataset.piece}`, { method: "PATCH", json: { order: Number(e.target.value) } });
  await loadLibrary();
});

function wireDrop(form) {
  const drop = $("[data-drop]", form), input = $("input[type=file]", drop);
  const label = drop.firstChild.textContent;
  const show = () => { drop.firstChild.textContent = input.files[0] ? `✓ ${input.files[0].name}` : label; };
  input.addEventListener("change", show);
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); input.files = e.dataTransfer.files; show(); });
}
async function upload(form, path, extra = {}) {
  const fd = new FormData(form);
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  if (!fd.get("file")?.size) return toast("PDF 파일을 골라주세요");
  await api(path, { method: "POST", body: fd });
  form.reset(); $("[data-drop]", form).firstChild.textContent = $("[data-drop]", form).firstChild.textContent.replace(/^✓.*/, "PDF를 골라주세요");
  await loadLibrary(); toast("올렸어요");
}
$("#resume-form").addEventListener("submit", (e) => { e.preventDefault(); upload(e.target, "/api/library/resume").catch((err) => toast(err.message)); });
$("#piece-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const roles = $$("#piece-roles .chip[data-role]").filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.role);
  const common = $("#piece-roles .chip[data-common]").getAttribute("aria-pressed") === "true";
  if (!roles.length && !common) return toast("공통이나 직무를 하나 이상 골라주세요");
  upload(e.target, "/api/library/portfolio", { roles: roles.join(","), common }).catch((err) => toast(err.message));
});
wireDrop($("#resume-form")); wireDrop($("#piece-form"));

/* ---------------- shell ---------------- */
$$(".topbar .tab").forEach((t) => t.addEventListener("click", () => {
  $$(".topbar .tab").forEach((x) => x.setAttribute("aria-selected", x === t));
  $("#view-jobs").hidden = t.dataset.view !== "jobs";
  $("#view-library").hidden = t.dataset.view !== "library";
  if (t.dataset.view === "library") loadLibrary();
}));
$("#chips").addEventListener("click", (e) => { const f = e.target.closest("[data-f]")?.dataset.f; if (f) { S.filter = f; renderStats(); renderList(); } });
$("#tracks").addEventListener("click", (e) => { const t = e.target.closest("[data-t]")?.dataset.t; if (t) { S.track = t; renderStats(); renderList(); } });
$("#q").addEventListener("input", (e) => { S.q = e.target.value; renderList(); });
$("#list").addEventListener("click", (e) => { const r = e.target.closest("[data-key]"); if (r) showJob(r.dataset.key); });
$("#list").addEventListener("keydown", (e) => { if (e.key === "Enter") { const r = e.target.closest("[data-key]"); if (r) showJob(r.dataset.key); } });
$("#scrim").addEventListener("click", closeSheets);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheets(); });
$("#sync").addEventListener("click", async (e) => {
  const b = e.currentTarget; b.disabled = true; b.textContent = "받는 중";
  try { const r = await api("/api/sync", { method: "POST" }); await loadJobs(); toast(r.ok ? "최신 공고를 받았어요" : "git pull 실패: " + r.output); }
  catch (err) { toast(err.message); }
  b.disabled = false; b.textContent = "최신 공고 받기";
});

loadJobs().catch((e) => { $("#hero-title").textContent = "공고를 불러오지 못했어요"; toast(e.message); });
