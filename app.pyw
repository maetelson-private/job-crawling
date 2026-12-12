"""공고함 실행기: 더블클릭하면 서버를 켜고 공고함 창을 띄움 (Windows는 pythonw로 실행되어 검은 창이 안 뜸).

- 서버가 이미 켜져 있으면 창만 띄움.
- pywebview가 있으면 앱 창으로, 없으면 기본 브라우저로 엶.
- 앱 창을 닫으면 이 실행기가 켠 서버도 같이 꺼짐. 브라우저로 열었을 때는 설정의 '서버 끄기'로 끔.
- 로그는 private/app.log.
"""
from __future__ import annotations

import os
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))
PORT = int(os.environ.get("APP_PORT") or "8766")
URL = f"http://127.0.0.1:{PORT}/"

# pythonw has no console: send output to a log file so nothing breaks on print/logging
LOG = ROOT / "private" / "app.log"
LOG.parent.mkdir(parents=True, exist_ok=True)
if sys.stdout is None or sys.stderr is None or os.environ.get("APP_LOG_TO_FILE"):
    sys.stdout = sys.stderr = open(LOG, "a", encoding="utf-8", buffering=1)


def running() -> bool:
    try:
        with urllib.request.urlopen(URL + "api/meta", timeout=1.5) as r:
            return r.status == 200
    except Exception:
        return False


def start_server():
    import uvicorn
    config = uvicorn.Config("backend.app:app", host="127.0.0.1", port=PORT, log_level="warning")
    server = uvicorn.Server(config)
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    for _ in range(100):   # wait up to ~20s for the first ingest on a cold start
        if running():
            return server
        if not t.is_alive():
            break
        time.sleep(0.2)
    raise RuntimeError(f"서버를 켜지 못했어요. {LOG}를 확인해 주세요")


def main() -> None:
    server = None
    if not running():
        if not os.environ.get("APP_NO_PULL"):   # open on the newest version: bring code and feed first
            try:
                import subprocess
                subprocess.run(["git", "-C", str(ROOT), "pull", "--ff-only", "--quiet"], capture_output=True,
                               timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except Exception:
                pass
        server = start_server()
    if os.environ.get("APP_NO_WINDOW"):   # tests: just start the server and stay up
        while True:
            time.sleep(3600)
    try:
        import webview   # pywebview: a real app window (Edge WebView2 on Windows)
    except ImportError:
        webview = None
    if webview is not None:
        # fit the screen: a 1320x900 window ran past a 1536x864 (125%) screen and hid the sheet's bottom buttons
        w, h = 1320, 900
        try:
            sc = webview.screens[0]
            w, h = min(w, sc.width - 40), min(h, sc.height - 90)   # leave room for the taskbar and title bar
        except Exception:
            pass
        webview.create_window("공고함", URL, width=w, height=h, min_size=(900, 600))
        webview.start()
        if server is not None:   # window closed: stop the server this launcher started
            server.should_exit = True
            time.sleep(0.5)
        return
    webbrowser.open(URL)
    if server is not None:   # browser mode: keep serving until 설정 › 서버 끄기 ends the process
        while True:
            time.sleep(3600)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:   # no console to show it: log and, on Windows, show a message box
        print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {e!r}", file=sys.stderr)
        if os.name == "nt":
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, str(e), "공고함", 0x10)
        raise
