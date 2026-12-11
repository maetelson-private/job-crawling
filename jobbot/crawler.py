"""Fetch postings. Main source: the insightbay (아이컨 하이포) position list, which every cafe post
mirrors and which also has positions the cafe never posts. The Naver cafe board is kept as a fallback
(source.kind: cafe) via the cafe web app's JSON APIs.

One list call per run, plus one detail call per new posting. Optional NAVER_COOKIE
(env) is sent if set, in case post bodies require a logged-in member.
"""
from __future__ import annotations

import datetime as dt
import html
import os
import re
import time
from urllib.parse import urljoin
from dataclasses import dataclass, field

import requests

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
LIST_URL = ("https://apis.naver.com/cafe-web/cafe-boardlist-api/v1/cafes/{cafe}/menus/{menu}/articles"
            "?page=1&pageSize={size}&sortBy=TIME&viewType=L")
DETAIL_URLS = [
    "https://apis.naver.com/cafe-web/cafe-articleapi/v2.1/cafes/{cafe}/articles/{aid}"
    "?query=&menuId={menu}&boardType=L&useCafeId=true&requestFrom=A",
    "https://apis.naver.com/cafe-web/cafe-articleapi/v3/cafes/{cafe}/articles/{aid}?useCafeId=true",
]
KST = dt.timezone(dt.timedelta(hours=9))
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


@dataclass
class Posting:
    article_id: str            # cafe article id, or 'ib<n>' for an insightbay position
    subject: str
    written_at: dt.datetime
    summary: str
    url: str
    body: str = ""            # full text if the detail fetch worked
    links: list[str] = field(default_factory=list)
    emails: list[str] = field(default_factory=list)
    body_ok: bool = False
    # insightbay (아이컨 하이포) position page: holds the real apply guide
    guide_url: str = ""
    guide: str = ""
    apply_emails: list[str] = field(default_factory=list)  # from the 지원하기 button
    deadline: str = ""         # insightbay list: YYYY-MM-DD
    company: str = ""          # insightbay list: registered company name
    logo: str = ""             # insightbay list: company logo URL

    @property
    def text(self) -> str:
        parts = [self.body if self.body_ok else self.summary]
        if self.guide:
            parts.append("=== 아이컨 하이포 공고 원문 (지원 방법은 여기가 기준) ===\n" + self.guide)
        if self.apply_emails:
            parts.append("=== '지원하기' 버튼 이메일 ===\n" + ", ".join(self.apply_emails))
        return "\n\n".join(parts)


def _session() -> requests.Session:
    s = requests.Session()
    s.headers.update({"User-Agent": UA, "Referer": "https://cafe.naver.com/", "Accept": "application/json"})
    if os.environ.get("NAVER_COOKIE"):
        s.headers["Cookie"] = os.environ["NAVER_COOKIE"]
    return s


def fetch_list(cafe_id: int, menu_id: int, page_size: int = 50) -> list[Posting]:
    r = _session().get(LIST_URL.format(cafe=cafe_id, menu=menu_id, size=page_size), timeout=20)
    r.raise_for_status()
    out = []
    for a in r.json()["result"]["articleList"]:
        if a.get("type") != "ARTICLE":
            continue
        it = a["item"]
        out.append(Posting(
            article_id=str(it["articleId"]),
            subject=it["subject"],
            written_at=dt.datetime.fromtimestamp(it["writeDateTimestamp"] / 1000, KST),
            summary=it.get("summary", ""),
            url=f"https://cafe.naver.com/f-e/cafes/{cafe_id}/articles/{it['articleId']}?menuid={menu_id}",
        ))
    return out


def html_to_text(content_html: str) -> tuple[str, list[str]]:
    links = re.findall(r'href="(https?://[^"]+)"', content_html)
    t = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</li>|</tr>", "\n", content_html)
    t = re.sub(r"<[^>]+>", " ", t)
    t = html.unescape(t)
    t = re.sub(r"[ \t ]+", " ", t)
    t = re.sub(r"\n\s*\n+", "\n", t).strip()
    return t, sorted(set(links))


IB_BASE = "https://www.insightbay.co.kr"
IB_CARD_RE = re.compile(r'<a href="/v2/positions/view/(\d+)[^"]*" class="job-group">(.*?)</a>', re.S)


def fetch_insightbay_list(pages: int = 3) -> list[Posting]:
    """Newest positions from insightbay's list pages (10 per page). Closed ones are dropped."""
    out, seen = [], set()
    now = dt.datetime.now(KST)
    for page in range(1, pages + 1):
        if page > 1:
            time.sleep(1)
        r = requests.get(f"{IB_BASE}/v2/positions/index/{page}", headers={"User-Agent": UA}, timeout=20)
        r.raise_for_status()
        for pid, card in IB_CARD_RE.findall(r.text):
            if pid in seen:
                continue
            seen.add(pid)
            title = re.search(r"<b>(.*?)</b>", card, re.S)
            cat = re.search(r"<span>(.*?)</span>", card, re.S)
            items = [html.unescape(re.sub(r"<[^>]+>", "", x)).strip() for x in re.findall(r"<li>(.*?)</li>", card, re.S)]
            company = re.search(r'alt="([^"]*)"', card)
            logo = re.search(r'<img[^>]*src="([^"]+)"', card)
            status = re.search(r"<p>(.*?)</p>", card, re.S)
            status = re.sub(r"\s+", " ", status.group(1)).strip() if status else ""
            deadline = next((x for x in items if re.fullmatch(r"\d{4}-\d{2}-\d{2}", x)), "")
            location = items[0] if items else ""
            if "마감" in status:
                continue
            subject = html.unescape(title.group(1)).strip() if title else f"insightbay #{pid}"
            url = f"{IB_BASE}/v2/positions/view/{pid}"
            out.append(Posting(
                article_id=f"ib{pid}", subject=f"{subject} (#{pid})", written_at=now,
                summary=f"회사: {html.unescape(company.group(1)).strip() if company else ''} / 분류: {html.unescape(cat.group(1)).strip() if cat else ''} / 근무지: {location} / 마감: {deadline}",
                url=url, links=[url], deadline=deadline,
                company=html.unescape(company.group(1)).strip() if company else "",
                logo=urljoin(IB_BASE + "/", html.unescape(logo.group(1))) if logo else "",
            ))
    return out


def fetch_detail(p: Posting, cafe_id: int = 0, menu_id: int = 0) -> Posting:
    if p.article_id.startswith("ib"):
        fetch_insightbay(p)
        p.emails = sorted(set(EMAIL_RE.findall(p.text)))
        return p
    s = _session()
    s.headers["Referer"] = p.url
    for tmpl in DETAIL_URLS:
        try:
            r = s.get(tmpl.format(cafe=cafe_id, menu=menu_id, aid=p.article_id), timeout=20)
            data = r.json()
        except (requests.RequestException, ValueError):
            continue
        art = (data.get("result") or {}).get("article") or {}
        content = art.get("contentHtml")
        if content:
            p.body, p.links = html_to_text(content)
            p.body_ok = True
            break
        time.sleep(1)
    fetch_insightbay(p)
    p.emails = sorted(set(EMAIL_RE.findall(p.text)))
    return p


IB_RE = re.compile(r"https?://(?:www\.)?insightbay\.co\.kr/v2/positions/view/(\d+)/?$")


def fetch_insightbay(p: Posting) -> Posting:
    url = next((l for l in p.links if IB_RE.match(l)), None)
    if not url:
        return p
    time.sleep(1)
    try:
        r = requests.get(url, headers={"User-Agent": UA}, timeout=20)
        r.raise_for_status()
    except requests.RequestException:
        return p
    s = r.text
    p.guide_url = url
    p.apply_emails = sorted(set(re.findall(r'data-email="([^"]+)"[^>]*data-kind="지원"', s)))
    t = re.sub(r"(?s)<script.*?</script>|<style.*?</style>", " ", s)
    t, _ = html_to_text(t)
    t = re.sub(r"\s*\n\s*", "\n", t)
    # keep from the title down to the company info block; drop nav and footer
    title = p.subject.split("(#")[0].strip()[:20]
    first = t.find(title)
    second = t.find(title, first + 1) if first >= 0 else -1  # first hit is the <title>
    start = second if second >= 0 else max(first, 0)
    t = t[start:]
    for marker in ("\n설립일\n", "\n실패하지 않는\n", "\n이전 공고\n"):
        i = t.find(marker)
        if i > 0:
            t = t[:i]
            break
    p.guide = t.strip()
    return p


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    items = fetch_list(18633550, 143, 10)
    for it in items:
        print(it.article_id, it.written_at.strftime("%m-%d %H:%M"), it.subject)
    d = fetch_detail(items[0], 18633550, 143)
    print("\nbody_ok:", d.body_ok, "| emails:", d.emails, "| links:", d.links[:5])
    print(d.text[:1500])
