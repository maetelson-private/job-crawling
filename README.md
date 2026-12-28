# job-bot

Every day at 09:00 KST, the bot reads the newest positions on insightbay (아이컨 하이포, https://www.insightbay.co.kr/v2/positions), which carries every post on the Naver cafe board (menu 143) plus some the cafe never posts, and checks each one against your profile. The cafe board is still available as `source.kind: cafe`. For postings you can apply to, it tailors your resume (EN or KR, one page, consulting format), writes the email the posting asks for, and either saves it as a Gmail draft or sends it. You get a digest email with every result.

## Pipeline

```
cafe list API ─► post body ─► insightbay page (recipient, subject format, required items)
     └─► Claude: evaluate (score, blockers, exact instructions)
           └─► Claude: tailor resume + email ─► guardrail (no new facts or numbers)
                 └─► PDF (Playwright) ─► Gmail draft  |  send (auto mode)  ─► digest
```

## Files

| Path | What it holds |
|---|---|
| `config.yaml` | Thresholds, send mode, model |
| `private/profile.yaml` | Facts the matcher checks against, and `preferences.firms_only`: the only firms to apply to (MBB + Big 4 regexes). Postings for other firms are skipped (gitignored) |
| `private/resume_master.yaml` | All resume content in EN and KR. Tailoring may only reorder, cut or reword it (gitignored) |
| `private/photo.jpg` | Photo used in the resume header |
| `templates/resume.html.j2` | Resume layout |
| `private/applications.json` | Posts already processed (personal, gitignored; never committed to this public repo) |
| `out/<article_id>/` | Per-posting `evaluation.json`, `email.txt`, `resume.pdf` |

## Local use

```bash
pip install -r requirements.txt && python -m playwright install chromium
python -m jobbot.resume                          # render master resumes to out/
python -m jobbot.main run --dry-run              # API mode, full run, no mail
python -m jobbot.main run --dry-run --article 70720

# agent mode (no API key): a Claude Code session writes the JSON in between
python -m jobbot.main collect                    # -> out/<id>/posting.txt
python -m jobbot.main prompts                    # rules + schemas for the agent
python -m jobbot.main finish 70720 70721         # render, guardrail, draft/send, state
```

Environment variables: `ANTHROPIC_API_KEY`, `MAIL_ADDRESS`, `MAIL_APP_PASSWORD` (a Google app password; needs 2-step verification), optional `DIGEST_TO` and `NAVER_COOKIE`.

## GitHub Actions setup

1. Run `python scripts/private_bundle.py pack` to write `private.enc`, and the first time, `.private_key`. Commit `private.enc`.
2. In the repo settings, add these secrets: `PRIVATE_KEY` (the contents of `.private_key`), `ANTHROPIC_API_KEY`, `MAIL_ADDRESS`, `MAIL_APP_PASSWORD`.
3. Under Actions, open daily-job-bot and run it manually with dry run checked, to confirm it works.
4. Re-run `pack` and commit again whenever you edit anything in `private/`.

## Safety

- `sending.mode: draft` is the default. Only strong fits (score ≥ `draft_min_score`, 80) land in Gmail drafts, starred, with the attachment; you press send. Weaker matches stay in `out/<id>/` and are listed in the digest.
- In `auto` mode, a posting is only sent automatically when all of these hold:
  - score ≥ `auto_send_score`
  - nothing is missing from your profile
  - no `[확인 필요]` placeholder in the email
  - the guardrail passed
  - the daily cap isn't reached
- Every number in a tailored resume must already exist in the master. If one doesn't, the bot uses the master resume and forces a draft.

## Daily job feed (`jobfeed/`)

A second, broader pipeline: every day at 08:00 KST it lists new 대기업·공공기관·외국계·컨설팅 postings
(신입, 인턴, RA) from 자소설닷컴, 캐치, 링커리어 and insightbay, judges each against your profile, and
mails one digest. It applies to nothing; `jobbot/` still handles the consulting RA email applications.

| Stage | What | Who |
|---|---|---|
| 1. Collect | Source list APIs / server-rendered pages, robots.txt-allowed paths only | code |
| 2. Filter | Company tier, 경력-only, expired, excluded words, cross-source duplicates (`jobfeed.yaml`) | code |
| 3. Classify | Role family, entry-level?, relevance 1-5 from list metadata | `claude-haiku-5-5` |
| 4. Judge | Reads the posting page: eligible yes/no/unclear, blockers, fit 0-100, how to apply | `claude-sonnet-5-5` |
| 5. Digest | `feed/<date>.md`, `feed/latest.json` (local only), `feed/active.enc.json` (committed, encrypted), email | code |

```bash
python -m jobfeed.main --dry-run --no-llm              # collect + filter only
python -m jobfeed.main --dry-run --sources catch       # one source
```

Stage 4 reads 공통 + the file for the track Haiku chose (전략기획·VC·PM·개발·디자인), so every
judgment is made against the right role's notes. Each judgment records which files it used (`profile_used`).

Secrets (all optional; each stage is skipped without its own): `ANTHROPIC_API_KEY` (stages 3-4),
`FEED_CAREER` (stage 4: JSON of 공통 + per-role career notes; the dashboard's 이력 tab pushes it with
`gh secret set` about 20s after you stop typing, so you never set it by hand), `FEED_PROFILE` (older
single-profile fallback; or `private/feed_profile.md`),
`MAIL_ADDRESS` + `MAIL_APP_PASSWORD` (digest email). Workflow: `.github/workflows/daily-feed.yml`.

## Dashboard (dashboard/)

A local, Toss-style dashboard for the daily feed. It runs on your PC only (127.0.0.1).

```
git pull
pip install -r dashboard/requirements.txt
python -m dashboard          # opens http://127.0.0.1:8765
```

- **공고**: every posting in `feed/active.enc.json` (decrypted with `DASHBOARD_PASSWORD` from `.env`) with the model's verdict, filters (new, eligible, email apply, closing soon), per-role tabs, and saved/applied/hidden status (`private/dashboard/status.json`). "최신 공고 받기" runs `git pull`.
- **메일 초안 만들기**: for postings that take email applications. Sonnet writes the draft from the posting (template if no key), you edit it, and it is saved to Gmail **Drafts** (starred) with the resume and role portfolio attached. Nothing is ever sent.
- **문서함**: upload resumes (국문/영문) and portfolio pieces. Tag each piece 공통 and/or 전략기획 · VC · PM · 개발 · 디자인; a role portfolio is the 공통 pieces then that role's pieces, by order, merged into one PDF.
- **디자인 시스템**: `dashboard/static/design.html` (tokens in `tokens.css`, components in `components.css`). Toss-inspired; no Toss fonts, logos or icons. Font is Pretendard (OFL).

`.env` in the repo root (never committed):

```
ANTHROPIC_API_KEY=...        # draft writing; optional
MAIL_ADDRESS=you@gmail.com   # Gmail used for drafts
MAIL_APP_PASSWORD=...        # Gmail app password (2-step verification required)
DRAFT_MODEL=claude-sonnet-5-5  # optional
```

Uploaded files live in `private/dashboard/` (gitignored).

## Public repo: what is and isn't committed

This repository is public, so:

- The feed and the seen-list are committed only as `feed/active.enc.json` and `state/feed_seen.enc.json`
  (AES-256-GCM, key from `DASHBOARD_PASSWORD` via PBKDF2-SHA256 600k; `jobfeed/vault.py`). Without a
  16+ character `DASHBOARD_PASSWORD` the workflow commits nothing, and its commit step refuses any
  file that isn't `*.enc.json`.
- Application records live in `private/applications.json` (gitignored).
- Your name, school and major are not in the code: set `APPLICANT_NAME` and `APPLICANT_TAG`
  (e.g. `이름_학교_전공`, used in default resume filenames) in `.env`.
- To rotate `DASHBOARD_PASSWORD`, put the old value in the `DASHBOARD_PASSWORD_OLD` secret for one
  feed run, then delete it.
- The Pages site serves only the encrypted feed, with a CSP (`script-src 'self'`), no-referrer, and
  noindex/robots.txt. "Remember on this device" keeps a non-extractable key in IndexedDB, never the password.

## 공고함 (backend/ + frontend/)

내 PC에서만 도는 공고함. 클라우드는 GitHub Actions의 매일 수집·판정(`jobfeed/`)뿐이고, 나머지는 전부 이 PC 안에 있음.

```
python -m backend    # http://127.0.0.1:8766  (예전 명령 python -m proto 도 같은 앱을 띄움)
```

PC 앱처럼 쓰기 (Windows):

```
powershell -ExecutionPolicy Bypass -File tools\make_shortcut.ps1   # 한 번만: pywebview 설치 + 바탕화면 '공고함' 아이콘
```

- 아이콘(또는 `start.cmd`)을 더블클릭하면 `app.pyw`가 서버를 켜고 공고함 창을 띄움. 이미 켜져 있으면 창만 띄움.
- 창을 닫으면 서버도 꺼짐. pywebview가 없으면 기본 브라우저로 열리고, 설정 › 서버 끄기로 끔. 로그는 `private/app.log`.

- `backend/`: FastAPI. `rules.py`에 상태 전환(되돌리기 포함)·준비 방식·제출물 값이 한 곳에 있음. 공고마다 지금 할 수 있는 동작(`actions`)을 같이 내려줌.
- `frontend/`: 빌드 없는 화면. `js/main.js`(메뉴 이동) · `js/pages/`(추천·지원·이력·문서함·설정) · `js/components/`(공고 줄·시트) · `js/lib/`(api·PDF). 디자인 파일은 아직 `dashboard/static`을 `/ds`로 씀.
- 데이터는 `private/proto.db`(SQLite). 처음 켤 때 지금 피드(`feed/active.enc.json`, `.env`의 DASHBOARD_PASSWORD)와 대시보드의 관심·지원 표시를 가져옴. 설정의 '피드 다시 가져오기'로 다시 읽음.
- 추천: 아직 정하지 않은 공고만 보임. O를 누르면 지원 탭으로 감. 자판은 ↑↓ 이동, O 지원, X 패스, Enter 자세히. 새 공고는 NEW 칩, 3일 안 마감은 빨간 D-N.
- 지원: 카드에는 공고 이름, 회사, 마감(또는 다음 일정)만 있고, 단추는 카드에 올리면 나옴. 카드는 끌어서 옮길 수 있음.
- 공고 시트: 지원 중부터 제출 준비 체크, 다음 일정, 메모, 지나온 기록이 생김. 지원 중인 공고는 마감이 지나도 지워지지 않음.
- 이력·이력서·포트폴리오 파일은 기존 대시보드와 같은 `private/career/`, `private/dashboard/`를 씀.
- 원클릭 지원 팝업은 아직 화면만 있고 Gmail 초안은 만들지 않음.
