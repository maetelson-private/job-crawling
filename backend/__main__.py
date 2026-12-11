import os

import uvicorn

if __name__ == "__main__":
    port = int(os.environ.get("APP_PORT") or os.environ.get("PROTO_PORT") or "8766")
    uvicorn.run("backend.app:app", host="127.0.0.1", port=port, reload=False)
