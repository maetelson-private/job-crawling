import { empty } from "./components/common.js";
import { closeSheet, openAddJob } from "./components/sheet.js";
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
  const n = $("#todo-n"); n.textContent = S.meta.todo || ""; n.hidden = !S.meta.todo;
  if (S.view === "career" && document.activeElement === $("#ed")) return;
  window.onscroll = null;
  await VIEWS[S.view]();
}
export function go(v) { if (v !== S.view) { S.filter = "all"; S.q = ""; S.track = "전체"; } S.view = v; location.hash = v; window.scrollTo(0, 0); render(); }
$$("[data-view]").forEach((b) => (b.onclick = () => go(b.dataset.view)));
$("#scrim").onclick = closeSheet;
$("#add-job").onclick = openAddJob;
// 새로 고침: pull the latest daily feed and ingest it, then redraw the current view
$("#refresh").onclick = async () => {
  const b = $("#refresh"); if (b.disabled) return;
  b.disabled = true; b.classList.add("spinning");
  try {
    const boot = S.meta?.boot;
    const r = await api("/api/ingest", { method: "POST" });
    if (r.restart) {   // the pull brought a new version of the app: wait for the restarted server, then reload
      toast("앱을 새 버전으로 바꾸는 중이에요");
      for (let i = 0; i < 60; i++) {
        await new Promise((ok) => setTimeout(ok, 500));
        try { const m = await api("/api/meta"); if (m.boot !== boot) { sessionStorage.setItem("updated", "1"); return location.reload(); } } catch {}
      }
      b.disabled = false; b.classList.remove("spinning");
      return toast("다시 켜지지 않았어요. 앱을 다시 열어 주세요");
    }
    await render();
    toast(r.feed_locked ? "피드가 잠겨 있어요 (.env의 DASHBOARD_PASSWORD)" : r.added ? `새 공고 ${r.added}개를 받았어요` : "새 공고는 없어요");
  } catch (e) { toast(e.message); }
  b.disabled = false; b.classList.remove("spinning");
};
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
S.view = (location.hash || "#rec").slice(1);
if (!VIEWS[S.view]) S.view = "rec";
if (sessionStorage.getItem("updated")) { sessionStorage.removeItem("updated"); setTimeout(() => toast("앱을 새 버전으로 바꿨어요"), 300); }
render().catch((e) => ($("#view").innerHTML = empty("불러오지 못했어요", esc(e.message))));
// 열 때마다: 피드를 받아 오고, 오늘(06시 이후) 수집한 적이 없으면 수집을 시작해요 (backend/collect.py)
api("/api/open", { method: "POST" }).then(async (r) => {
  if (r.added) { await render(); toast(`새 공고 ${r.added}개를 받았어요`); }
  else if (r.collect?.state === "started") toast(r.collect.note);
}).catch(() => {});
