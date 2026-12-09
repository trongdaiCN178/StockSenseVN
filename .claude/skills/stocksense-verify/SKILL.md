---
name: stocksense-verify
description: Use when you need to prove a StockSenseVN change works end to end (chat, login, API flows) before calling it done, or when asked to run, extend or debug the verification harness (ci/verify.sh, .verify-runs/).
---

# StockSenseVN verification harness

Guide, Feature Map, acceptance criteria and progress log: `docs/verification/README.md`. Read it first.

## Run

```bash
export PATH=~/.nvm/versions/node/v22.23.5/bin:$PATH   # Node >= 22.12; the default shell has Node 20
bash ci/verify.sh doctor                              # exit 2 = fix what it says first
bash ci/verify.sh list
bash ci/verify.sh run chat-rules --json               # own throwaway PostgreSQL + API on 3998; up and down by itself
bash ci/verify.sh run chat-agent-fallback --json      # + fake LLM on 3997
bash ci/verify.sh run chat-ui --json                  # + web on 5199, headless Chromium (Playwright); screenshot in evidence
bash ci/verify.sh run chat-live --json                # real LM Studio (shared with production): one model question per run
```

Exit 0 PASS, 1 assertion FAIL, 2 BLOCKED (nothing proven). Evidence: `.verify-runs/<run_id>/result.json`
(`.verify-runs/latest`). Debug a failing run: `run <scenario> --keep`, read `api.log`, then `bash ci/verify.sh down`.

## Rules

- Report BLOCKED and NOT_RUN as such, never as PASS. Do not loosen or delete a criterion to go green; if one is wrong,
  fix it and say why in the README log.
- Evidence belongs to the `git.sha` + `git.dirty_sha256` it records: rerun after changing code.
- After changing the harness, rerun `bash ci/verify.sh run chat-rules --negative-control`: it must exit 1.
- Never point the harness at the live API (3100) or a real database; never `npm run build:web` in this tree (it deploys
  the live site). Only profile `live` reads `.env`, and only the LMSTUDIO_* keys; do not print the key.
- `chat-live` shares LM Studio with production users: do not loop it, do not add model questions without a reason.
  A live FAIL (fallback, timeout) is a result to report, not to retry until green.
- Owner approved on 2026-12-08: Playwright, LM Studio via `chat-live`, the Jenkins stage, committing. Still ask before:
  push, other dependencies, changing CI again, cron/schedules.
- Update the acceptance table and the log in `docs/verification/README.md` with the run ids you produced.
