import { empty } from "./components/common.js";
import { closeSheet } from "./components/sheet.js";
import { $, $$, S, api, esc, toast } from "./lib/core.js";
import { viewApply } from "./pages/apply.js";
import { viewCareer } from "./pages/career.js";
import { viewLibrary } from "./pages/library.js";
import { viewRec } from "./pages/rec.js";
import { viewSettings } from "./pages/settings.js";
import { viewSites } from "./pages/sites.js";

// ---------- routing ----------
export function stickFilters() {
  document.documentElement.style.setProperty("--topbar-h", $("#topbar").offsetHeight + "px");
  const f = $("#filters"); if (!f) return;
  const top = $("#topbar").offsetHeight;
  const on = () => f.classList.toggle("stuck", f.getBoundingClientRect().top <= top + 0.5);
  window.onscroll = on; on();
}
export const VIEWS = { rec: viewRec, apply: viewApply, career: viewCareer, library: viewLibrary, sites: viewSites, settings: viewSettings };
export async function render() {
  S.meta = await api("/api/meta");
  $$(".gnb .tab").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.view === S.view)));
  if (S.view === "career" && document.activeElement === $("#ed")) return;
  window.onscroll = null;
  await VIEWS[S.view]();
}
export function go(v) { if (v !== S.view) { S.filter = "all"; S.q = ""; S.track = "전체"; } S.view = v; location.hash = v; window.scrollTo(0, 0); render(); }
$$("[data-view]").forEach((b) => (b.onclick = () => go(b.dataset.view)));
$("#scrim").onclick = closeSheet;
// 새로 고침: pull the latest daily feed and ingest it, then redraw the current view
$("#refresh").onclick = async () => {
  const b = $("#refresh"); if (b.disabled) return;
  b.disabled = true; b.classList.add("spinning");
  try {
    const r = await api("/api/ingest", { method: "POST" });
    await render();
    toast(r.feed_locked ? "피드가 잠겨 있어요 (.env의 DASHBOARD_PASSWORD)" : r.added ? `새 공고 ${r.added}개를 받았어요` : "새 공고는 없어요");
  } catch (e) { toast(e.message); }
  b.disabled = false; b.classList.remove("spinning");
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
S.view = (location.hash || "#rec").slice(1);
if (!VIEWS[S.view]) S.view = "rec";
render().catch((e) => ($("#view").innerHTML = empty("불러오지 못했어요", esc(e.message))));
