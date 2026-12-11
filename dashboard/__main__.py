"""python -m dashboard  ->  http://127.0.0.1:8765"""
import os
import webbrowser

import uvicorn

if __name__ == "__main__":
    port = int(os.environ.get("DASHBOARD_PORT", "8765"))
    if not os.environ.get("NO_BROWSER"):
        webbrowser.open(f"http://127.0.0.1:{port}")
    uvicorn.run("dashboard.app:app", host="127.0.0.1", port=port)
