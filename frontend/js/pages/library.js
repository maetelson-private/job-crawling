import { empty, hero, row } from "../components/common.js";
import { closeSheet, foot } from "../components/sheet.js";
import { $, $$, S, api, enc, esc, toast } from "../lib/core.js";
import { loadPdfLib } from "../lib/pdf.js";

// ---------- 문서함 (메일에 붙는 파일) ----------
// 문서함: two tabs, 이력서 and 포트폴리오. 이력서 has fixed 국문·영문 slots; a 포트폴리오 piece picks its
// 넣을 곳 (공통·직무) when it is added. Prototype: added files live only in this tab, nothing is uploaded.
export const X_SM = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
export const fmtSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
// one quiet line under the title: "전략기획 · 9.1MB · 올리기 전"
export const docRow = (title, bits, action) => `<div class="list-row doc-row"><div class="main"><div class="title">${esc(title)}</div>${bits.filter(Boolean).length ? `<div class="meta">${bits.filter(Boolean).map(esc).join(" · ")}</div>` : ""}</div>${action}</div>`;
export const piecesOf = (role) => {
  const saved = S.lib.portfolio.map((p) => ({ id: String(p.id), title: p.title, common: !!p.common, pos: p.pos || "front", roles: p.roles || [], file: p.file }));
  const pend = (S.pending || []).filter((x) => x.kind === "portfolio").map((x) => ({ id: x.id, title: x.name, common: x.common, pos: x.pos, roles: x.roles, blob: x.blob, pending: true }));
  const all = [...saved, ...pend];
  // 공통 맨 앞 → 직무 조각 → 공통 맨 뒤
  return [...all.filter((p) => p.common && p.pos !== "back"), ...all.filter((p) => !p.common && p.roles.includes(role)), ...all.filter((p) => p.common && p.pos === "back")];
};

export async function viewLibrary() {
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

// 직무별 포트폴리오 보기: step 1 순서 정하기 (↑↓, starts from 공통 앞 → 직무 → 공통 뒤),
// step 2 합친 PDF (pdf-lib, in the browser). The order is kept per 직무 for this tab only.
export const GRIP = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>`;
export const UP = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>`;
export const DOWN = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
export function orderedPieces(role) {
  const ps = piecesOf(role), saved = (S.order ||= {})[role] || [];
  const rank = (p) => { const i = saved.indexOf(p.id); return i < 0 ? 1e6 : i; };
  return ps.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
}
// Notion-style drag: grab a row, it follows the pointer, the others slide; numbers update live.
export function dragSort(list, done) {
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
export function openMerged(role) {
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
export async function showMerged(role) {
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
export const DROP_TEXT = "PDF를 끌어다 놓거나 눌러서 고르세요";
export function openAdd(kind, lang = "ko") {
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
