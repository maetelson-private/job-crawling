"""Encrypt private/ into private.enc (committed) so GitHub Actions can use it.

  python scripts/private_bundle.py pack     # private/ -> private.enc (creates .private_key on first use)
  python scripts/private_bundle.py unpack   # private.enc -> private/  (key from PRIVATE_KEY env or .private_key)

Put the contents of .private_key into the repo secret PRIVATE_KEY.
"""
import io
import os
import sys
import zipfile
from pathlib import Path

from cryptography.fernet import Fernet

ROOT = Path(__file__).resolve().parent.parent
PRIVATE, ENC, KEYFILE = ROOT / "private", ROOT / "private.enc", ROOT / ".private_key"


def key() -> bytes:
    if os.environ.get("PRIVATE_KEY"):
        return os.environ["PRIVATE_KEY"].strip().encode()
    if not KEYFILE.exists():
        KEYFILE.write_bytes(Fernet.generate_key())
        print(f"new key written to {KEYFILE} — add it as the GitHub secret PRIVATE_KEY")
    return KEYFILE.read_bytes().strip()


def pack() -> None:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(PRIVATE.rglob("*")):
            if f.is_file():
                z.write(f, f.relative_to(PRIVATE).as_posix())
    ENC.write_bytes(Fernet(key()).encrypt(buf.getvalue()))
    print(f"wrote {ENC} ({ENC.stat().st_size} bytes)")


def unpack() -> None:
    data = Fernet(key()).decrypt(ENC.read_bytes())
    PRIVATE.mkdir(exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        z.extractall(PRIVATE)
    print(f"restored {PRIVATE}")


if __name__ == "__main__":
    {"pack": pack, "unpack": unpack}[sys.argv[1]]()
