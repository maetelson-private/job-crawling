"""새로 고침 applies code updates too: git pull brings code with the feed; when files other than the feed
changed since this server started, the server restarts itself on the new code and the page reloads."""
from __future__ import annotations

import os
import subprocess
import sys
import threading

from dashboard import store

DATA = ("feed/", "state/")   # the daily run's commits: no restart needed


def _git(*args: str) -> str:
    try:
        r = subprocess.run(["git", "-C", str(store.ROOT), *args], capture_output=True, text=True, timeout=20)
        return r.stdout.strip() if r.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        return ""


BOOT = _git("rev-parse", "HEAD")
BOOT_ID = f"{BOOT[:7]}-{os.getpid()}"   # the page polls this to see the new server


def code_changed() -> list[str]:
    """Files other than feed data that differ between the code this server runs and the checkout now."""
    if not BOOT:
        return []
    head = _git("rev-parse", "HEAD")
    if not head or head == BOOT:
        return []
    files = _git("diff", "--name-only", BOOT, head).splitlines()
    return [f for f in files if f and not f.startswith(DATA)]


def _command() -> list[str]:
    """How this server was started, so the new one starts the same way."""
    a0 = os.path.abspath(sys.argv[0]) if sys.argv and sys.argv[0] else ""
    if a0.endswith(".pyw") or a0.endswith("app.py"):
        return [sys.executable, a0, *sys.argv[1:]]   # the desktop app: its window reopens
    return [sys.executable, "-m", "backend"]


WAITER = r"""
import socket, subprocess, sys, time, json
port, cwd, cmd = int(sys.argv[1]), sys.argv[2], json.loads(sys.argv[3])
for _ in range(100):   # wait up to ~10 s for the old server to let go of the port
    s = socket.socket()
    try:
        s.connect(("127.0.0.1", port)); s.close(); time.sleep(0.1)
    except OSError:
        break
kw = {}
if sys.platform == "win32":
    kw["creationflags"] = 0x00000008 | 0x00000200   # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
else:
    kw["start_new_session"] = True
subprocess.Popen(cmd, cwd=cwd, **kw)
"""


def restart(port: int) -> None:
    """Start a small helper that launches the server again once this one is gone, then exit."""
    import json
    exe = sys.executable   # pythonw under the desktop app, so the helper has no console window either
    kw = {"creationflags": 0x00000008 | 0x00000200} if sys.platform == "win32" else {"start_new_session": True}
    subprocess.Popen([exe, "-c", WAITER, str(port), str(store.ROOT), json.dumps(_command())],
                     cwd=str(store.ROOT), **kw)
    threading.Timer(0.6, lambda: os._exit(0)).start()
