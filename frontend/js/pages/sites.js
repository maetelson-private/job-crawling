import { empty, hero } from "../components/common.js";
import { closeSheet } from "../components/sheet.js";
import { $, S, api, esc, toast } from "../lib/core.js";
import { X_SM, docRow } from "./library.js";

// ---------- 공고 사이트 ----------
// Links she keeps for looking around by hand. Saved on this PC (private/proto.db, sites table).
const host = (u) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return u; } };
const PLUS = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;

export async function viewSites() {
  const list = S.sites = await api("/api/sites");
  const rows = list.map((s) => docRow(s.name, [host(s.url)],
    `<span class="row" style="gap:4px"><a class="btn btn-grey btn-sm" href="${esc(s.url)}" target="_blank" rel="noopener">열기</a><button class="icon-btn" data-del-site="${s.id}" aria-label="빼기">${X_SM}</button></span>`)).join("");
  $("#view").innerHTML = hero("자주 보는 채용 사이트를 모아 둬요", "공고 사이트")
    + `<div class="row lib-bar"><span class="spacer"></span><button class="btn btn-primary" id="site-add">${PLUS} 사이트 추가</button></div>`
    + `<section class="card"><div class="sec-head"><h2 class="t-heading">사이트</h2><p class="t-weak">열기를 누르면 새 창에서 열려요</p></div><div class="lib-list">${rows || empty("아직 없어요", "사이트 추가로 링크를 넣어 두세요")}</div></section>`;
  $("#site-add").onclick = openAddSite;
  document.querySelectorAll("[data-del-site]").forEach((b) => (b.onclick = async () => {
    try { await api(`/api/sites/${b.dataset.delSite}`, { method: "DELETE" }); } catch (e) { return toast(e.message); }
    viewSites(); toast("사이트를 뺐어요");
  }));
}

function openAddSite() {
  const sheet = $("#sheet");
  sheet.dataset.key = "";
  sheet.classList.remove("sheet-wide");
  sheet.innerHTML = `<div class="sheet-head"><div style="flex:1"><h2 class="t-title">사이트 추가</h2></div><button class="icon-btn" type="button" data-close aria-label="닫기">${X_SM}</button></div>
    <form class="sheet-body add-form" id="site-form">
      <label class="field"><span>주소</span><input class="input" id="site-url" placeholder="예: https://careers.example.com" inputmode="url"></label>
      <label class="field"><span>이름</span><input class="input" id="site-name" placeholder="비워 두면 주소로 채워요"></label>
    </form>
    <div class="sheet-foot" id="foot"><button class="btn btn-grey" type="button" data-close>닫기</button><button class="btn btn-primary" type="submit" form="site-form">추가</button></div>`;
  sheet.onclick = (e) => { if ($("#site-form") && e.target.closest("[data-close]")) closeSheet(); };
  $("#site-form").onsubmit = async (e) => {
    e.preventDefault();
    const url = $("#site-url").value.trim(), name = $("#site-name").value.trim();
    if (!url) return toast("주소를 적어주세요");
    try { await api("/api/sites", { json: { name, url } }); } catch (err) { return toast(err.message); }
    closeSheet(); viewSites(); toast("사이트를 넣었어요");
  };
  sheet.classList.add("open"); sheet.setAttribute("aria-hidden", "false"); $("#scrim").classList.add("open");
  setTimeout(() => $("#site-url").focus(), 250);
}
