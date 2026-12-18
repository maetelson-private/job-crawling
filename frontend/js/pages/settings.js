import { hero, row } from "../components/common.js";
import { $, S, api, esc } from "../lib/core.js";

// ---------- 설정 ----------
export async function viewSettings() {
  const m = S.meta;
  $("#view").innerHTML = hero("혼자 쓰는 사이트라 계정·로그인은 없어요", "설정")
    + `<section class="card"><div class="sec-head"><h2 class="t-heading">수집</h2><p class="t-weak">매일 아침 수집한 피드를 GitHub에서 받아 와요. 켤 때와 한 시간마다 자동으로 하고, 열었을 때 오늘 06시 이후 수집이 없으면 바로 수집을 시작해요</p></div>
      <dl class="kv"><dt>피드 날짜</dt><dd>${esc(m.feed_date || "-")}</dd><dt>가져온 시각</dt><dd>${esc(m.synced || m.ingested || "-")}</dd>${m.sync_note ? `<dt>메모</dt><dd>${esc(m.sync_note)}</dd>` : ""}${m.collect_note ? `<dt>오늘 수집</dt><dd>${esc(m.collect_note)}</dd>` : ""}${m.local_note ? `<dt>캐치 수집</dt><dd>${esc(m.local_note)}</dd>` : ""}</dl>
      <div class="row sec-foot"><button class="btn btn-grey btn-sm" id="ing">피드 다시 가져오기</button><span class="t-weak" id="ingr"></span></div></section>
    <section class="card"><div class="sec-head"><h2 class="t-heading">직무 트랙</h2><p class="t-weak">판정에 쓰는 직무 목록이에요. 켜고 끄기는 다음 단계예요</p></div>
      <div class="chips">${m.roles.map((r) => `<span class="chip" aria-pressed="false" style="display:inline-flex;align-items:center">${r}</span>`).join("")}</div></section>
    <section class="card"><div class="sec-head"><h2 class="t-heading">접근 보호</h2><p class="t-weak">이 PC(127.0.0.1)에서만 열려요. 다른 기기에서는 들어올 수 없어요</p></div></section>
    <section class="card"><div class="sec-head"><h2 class="t-heading">서버</h2><p class="t-weak">바탕화면의 공고함 아이콘으로 켜요. 앱 창을 닫으면 같이 꺼지고, 브라우저로 열었다면 여기서 꺼요</p></div>
      <div class="row sec-foot"><button class="btn btn-grey btn-sm" id="stop">서버 끄기</button><span class="t-weak" id="stopr"></span></div></section>`;
  $("#stop").onclick = async () => {
    await api("/api/shutdown", { method: "POST" });
    $("#stopr").textContent = "서버를 껐어요. 다시 쓰려면 공고함 아이콘을 눌러요";
  };
  $("#ing").onclick = async () => {
    const r = await api("/api/ingest", { method: "POST" });
    $("#ingr").textContent = r.feed_locked ? "피드가 잠겨 있어요 (.env의 DASHBOARD_PASSWORD)" : `새 공고 ${r.added}개, 갱신 ${r.updated}개${r.pull ? ` · ${r.pull}` : ""}`;
    S.meta = await api("/api/meta");
  };
}
