"""Fetch a posting page and reduce it to text for the judge stage."""
from __future__ import annotations

import html
import json
import re

from .sources.http import pause, session

MAX_CHARS = 12000


def _strip(s: str) -> str:
    s = re.sub(r"(?is)<(script|style|noscript|svg)[^>]*>.*?</\1>", " ", s)
    s = re.sub(r"(?i)<br\s*/?>|</(p|div|li|tr|h\d)>", "\n", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    s = re.sub(r"[ \t ]+", " ", s)
    return re.sub(r"\s*\n\s*", "\n", s).strip()


def fetch_text(url: str) -> str:
    pause()
    r = session().get(url, timeout=30)
    r.raise_for_status()
    t = r.text
    parts = []
    # Next.js pages keep the body in __NEXT_DATA__; pull long strings out of it
    m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', t, re.S)
    if m:
        try:
            data = json.loads(m.group(1))
            strings: list[str] = []

            def walk(o):
                if isinstance(o, dict):
                    for v in o.values():
                        walk(v)
                elif isinstance(o, list):
                    for v in o:
                        walk(v)
                elif isinstance(o, str) and len(o) > 40:
                    strings.append(_strip(o))
            walk(data)
            parts.append("\n".join(strings))
        except ValueError:
            pass
    meta = re.findall(r'<meta[^>]+(?:name|property)="(?:description|og:description|og:title)"[^>]+content="([^"]*)"', t)
    parts.append("\n".join(html.unescape(x) for x in meta))
    parts.append(_strip(t))
    text = "\n\n".join(p for p in parts if p)
    return text[:MAX_CHARS]
