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
| `state/applications.json` | Posts already processed (committed by the workflow) |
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
