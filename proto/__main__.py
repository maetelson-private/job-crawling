import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run("proto.app:app", host="127.0.0.1", port=int(os.environ.get("PROTO_PORT", "8766")), reload=False)
