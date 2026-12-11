import { hero, row } from "../components/common.js";
import { $, $$, S, api, enc, esc } from "../lib/core.js";

// ---------- 이력 (판정에 쓰는 메모) ----------
export async function viewCareer() {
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
