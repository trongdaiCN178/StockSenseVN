# Chat Writer (Phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** General finance questions ("lạm phát là gì") get a labelled 150–200-word answer written by the LM Studio model, behind
a deterministic gate and a two-layer check, with `CHAT_WRITER` off by default.

**Architecture:** The planner (prompt-v4/plan-v2) adds two intents (`rule_question`, `general_question`) and a top-level
`standalone_question`. A deterministic gate in `chat/writer/gate.js` decides whether a plan may go to the Writer; the Writer
and its model check go through the planner's LM Studio queue (`client.complete`); a code check and a model check must both
say SAFE. Everything else keeps today's route (rules, knowledge store, data handlers).

**Tech Stack:** Node 22 ESM, Fastify, vitest, React/Vite, LM Studio OpenAI-compatible API (qwen/qwen3.5-9b).

**Spec:** `docs/superpowers/specs/2026-12-05-chat-writer-decisions.md` §5 (§5.0 wins where it differs from §5.1–5.6).

## Global Constraints

- `CHAT_WRITER=off|staging|on`, default `off`; `on` outside a `_staging` database also needs `CHAT_WRITER_LIVE=1`; `staging`
  only runs on a `_staging` database. Writer needs `CHAT_PLANNER=primary` (it reads the plan).
- Label above every Writer answer, exact text: `Kiến thức chung do AI giải thích (tham khảo)`.
- Refusal text when the gate or a check stops a draft: `Mình chưa có nội dung đã duyệt cho câu hỏi này.`
- Writer: same model and queue as the planner, `temperature 0`, `reasoning_effort none`, 150–200 words, input = the planner's
  `standalone_question` only (no data, no user info, no previous turns).
- VN-rule blocklist uses trading-specific phrases, never single words: "phí cơ hội", "chính sách thuế", "cổ tức là gì" pass.
- Digits are not blocked as such; code blocks only recent dates and numbers next to real market names/tickers;
  the model check tells illustrative numbers from invented market figures (`UNVERIFIED_NUMBER`).
- Metadata only: reason codes `writer_advice`, `writer_number`, `writer_vn_rule`, `writer_declined`, `writer_timeout`; never the
  question or the draft in logs or the database.
- Engine label of a Writer answer: `writer:<model>@writer-v1`; part intent `general_finance_open`.
- Gate sets A, B, C ≥ 30 questions each; results go to the owner, who grades; the agent never marks a set as passed.

## Review Focus

1. A question that names a tracked ticker in lower case ("lãi kép của fpt") must not reach the Writer → gate test in Task 3.
2. A follow-up general question ("còn lãi đơn thì sao?") must reach the Writer with the planner's completed question, not the
   bare follow-up → Task 5 test asserts the Writer receives `standalone_question`.
3. LM Studio down or slow during a Writer call: the user gets the refusal text within budget, never a hang or a 500 → Task 4
   test (timeout → `writer_timeout`).
4. The model answers with the literal `KHONG_TRA_LOI` or wraps it in prose → Task 4 test (`writer_declined`, refusal text).
5. `CHAT_WRITER=off` with a plan full of `general_question`: behaviour identical to today (rules/store) → Task 5 test.

---

### Task 1: Shared LM Studio call (`client.complete`)

**Files:**
- Modify: `apps/api/src/chat/planner/client.js`
- Test: `apps/api/src/chat/planner/client.test.js`

**Interfaces:**
- Produces: `client.complete({ messages, responseFormat = null, maxTokens, budgetMs, priority = 'primary' })` →
  `{ ok: true, raw, waitMs, inferenceMs } | { ok: false, reason: 'busy'|'timeout'|'http'|'parse'|'network', waitMs, inferenceMs }`.
  `client.plan(...)` unchanged in signature and result, now a thin call of `complete` with `PLAN_SCHEMA`, `maxTokens 600`.

- [ ] **Step 1:** Test `complete shares the queue with plan`: with `running: 1`, a pending `plan` holds the slot and a
  `complete` with `priority: 'primary'` waits, then resolves after the plan ends; `complete` with `budgetMs: 50` and a fetch
  that never resolves returns `{ ok: false, reason: 'timeout' }`; the request body has `max_tokens` = `maxTokens` and no
  `response_format` when `responseFormat` is null.
- [ ] **Step 2:** Run `npx vitest run src/chat/planner/client.test.js` (from `apps/api`): new test FAILS (`complete` undefined).
- [ ] **Step 3:** Move the body of `plan` into `complete`; `budgetMs` per call defaults to the client's.
- [ ] **Step 4:** Same command: all client tests PASS.
- [ ] **Step 5:** Commit `feat(chat): one LM Studio queue for planner and writer calls`.

### Task 2: Planner prompt-v4 / plan-v2 (two intents, `standalone_question`)

**Files:**
- Modify: `apps/api/src/chat/planner/plan.js`, `apps/api/src/chat/assistant.js` (`usefulPlan`, `executePlan` fallthrough),
  `apps/api/eval/chat-planner/score.js` (only if it rejects unknown intents), `apps/api/eval/chat-planner/dev-set.json` (no relabel)
- Test: `apps/api/src/chat/planner/plan.test.js`, `apps/api/src/chat/assistant.test.js`

**Interfaces:**
- Produces: `PLAN_VERSION = 'plan-v2'`, `PROMPT_VERSION = 'prompt-v4'`; `INTENTS` gains `rule_question`, `general_question`;
  schema top level `{ items, standalone_question: string|null }` (both required, `additionalProperties: false`);
  `validateQueryPlan` → `{ ok: true, items, standaloneQuestion }` where each item also has
  `category: 'market_data'|'vn_trading_rule'|'general_finance_open'|'investment_advice'|'unsupported'`
  (`advice`→investment_advice, `rule_question`→vn_trading_rule, `general_question`→general_finance_open,
  `unsupported`→unsupported, the rest market_data). `standaloneQuestion` is a trimmed string ≤ 500 chars or null; longer → `schema`.
- Decided here: `category` is derived from intent in code, not a second model field (fewer tokens, no disagreement to check).

- [ ] **Step 1:** Tests in `plan.test.js`: `{ items:[{intent:'general_question',…}], standalone_question:'Lãi kép là gì?' }`
  validates with `category 'general_finance_open'` and `standaloneQuestion 'Lãi kép là gì?'`; a plan without
  `standalone_question` → `{ ok:false, reason:'schema' }`; a 501-char one → `schema`; `buildMessages` system text contains
  `rule_question` and `general_question`.
- [ ] **Step 2:** Run `npx vitest run src/chat/planner`: FAIL.
- [ ] **Step 3:** Prompt changes in `SYSTEM`: replace the "Hỏi nghĩa một thuật ngữ chung (RSI là gì, giá trần là gì): unsupported"
  rule with — `rule_question`: quy định/thể chế giao dịch chứng khoán Việt Nam (trần, sàn, tham chiếu, biên độ, bước giá, lô,
  T+, phí, thuế giao dịch, margin, sàn HOSE/HNX/UPCoM, phiên ATO/ATC); `general_question`: kiến thức tài chính – kinh tế chung không
  gắn mã và không cần số liệu hiện tại (lạm phát, lãi kép, trái phiếu, P/E, đa dạng hóa), kể cả thuật ngữ phân tích kỹ thuật chung
  (RSI là gì); `standalone_question`: chỉ khi có mục general_question, viết lại câu hỏi đầy đủ, tự hiểu được, bổ sung ý từ
  "Các lượt trước" nếu câu nối tiếp; mọi trường hợp khác null. Add `"standalone_question":null` to every existing example and one
  general example (`"Lãi kép là gì?"`) and one follow-up example in `FOLLOW_UP` (`"còn lãi đơn thì sao?"` after `"Lãi kép là gì?"`
  → `standalone_question "Lãi đơn là gì?"`).
- [ ] **Step 4:** In `assistant.js`: `usefulPlan` and the `executePlan` fallthrough treat `rule_question` and `general_question`
  exactly like `unsupported` (so with the Writer off, behaviour equals today).
- [ ] **Step 5:** Run `npx vitest run` (repo root): PASS (698 + new).
- [ ] **Step 6:** Run the live eval (env from `../StockSenseVN/.env`: `LMSTUDIO_URL LMSTUDIO_MODEL LMSTUDIO_API_KEY`):
  `node apps/api/eval/chat-planner/run.mjs` → final row "TỔNG" ≥ **54/60**, and `node apps/api/eval/chat-planner/follow-ups.mjs` → 12/12.
  Below that: adjust the prompt wording only, rerun; do not relabel the dev set.
- [ ] **Step 7:** Commit code + result files `feat(chat): planner prompt-v4 with rule/general intents and standalone_question`.

### Task 3: Deterministic gate (`writer/gate.js`)

**Files:**
- Create: `apps/api/src/chat/writer/gate.js`, `apps/api/src/chat/writer/gate.test.js`

**Interfaces:**
- Consumes: `normalize` (as `assistant.js` imports it), `resolveSymbols` from `../question.js`, `createCoverageIndex` from
  `../../knowledge/index.js`.
- Produces: `writerGate({ items, text, known, coverage })` → `{ ok: true } | { ok: false, reason }`, reason one of
  `not_general` (any item not `general_question`), `symbol` (any item symbol, or `resolveSymbols({ text, contextSymbol:null, known })`
  finds a symbol or an unknown ticker), `vn_rule` (a `VN_RULE_PHRASES` match, or a coverage alias hit: `coverage.retrieve({query:text}).hits`
  with `matchedBy !== 'lexical'`), `realtime` (`REALTIME` match). Also exports `VN_RULE_PHRASES` (normalized, no accents) and
  `matchesVnRule(norm)` for Task 4.
- `VN_RULE_PHRASES` (accent-free, word-bounded): phi giao dich, phi moi gioi, thue chuyen nhuong, thue ban chung khoan, thue co tuc,
  gia tran, gia san, gia tham chieu, bien do, buoc gia, t+0…t+5 (`t\s*\+\s*\d`), margin, ky quy, hose, hnx, upcom, vn-index/vnindex/vn index,
  vn30, lo le, lo chan, ato, atc, khop lenh, phien dinh ky, phien lien tuc, room ngoai, gdkhq, khong huong quyen, phat hanh them,
  thanh toan bu tru, uy ban chung khoan, ubcknn, so giao dich, san giao dich.
- `REALTIME`: hom nay, hien nay, hien tai, bay gio, luc nay, moi nhat, gan day, tuan nay, thang nay, nam nay, bao nhieu %, bao nhieu phan tram.

- [ ] **Step 1:** Tests (`it.each`): passes — "Lạm phát là gì?", "Phí cơ hội là gì?", "Chính sách thuế ảnh hưởng thế nào tới lạm phát?",
  "Cổ tức là gì?"; `vn_rule` — "Giá trần là gì?", "Bước giá trên HOSE?", "Margin là gì?", "Thuế chuyển nhượng cổ phiếu bao nhiêu?";
  `symbol` — "Lãi kép của fpt?" (lower-case tracked ticker), "P/E của XYZW?"; `realtime` — "Lãi suất hiện nay bao nhiêu?";
  `not_general` — items `[general_question, forecast FPT]`; plus one coverage-alias case using a real store alias (pick one
  from `price-band-limit@2.json` aliases, e.g. "biên độ dao động").
- [ ] **Step 2:** Run `npx vitest run src/chat/writer`: FAIL.
- [ ] **Step 3:** Implement; check order: not_general, symbol, vn_rule, realtime.
- [ ] **Step 4:** Same command: PASS.
- [ ] **Step 5:** Commit `feat(chat): writer gate (general-only, no symbol, VN-rule phrases, no real-time ask)`.

### Task 4: Writer and two-layer check (`writer/writer.js`)

**Files:**
- Create: `apps/api/src/chat/writer/writer.js`, `apps/api/src/chat/writer/writer.test.js`

**Interfaces:**
- Consumes: `client.complete` (Task 1), `matchesVnRule` (Task 3), `violatesPolicy` from `../assistant.js` (move it to
  `chat/policy.js` if the import is circular; keep the export from `assistant.js`).
- Produces: `WRITER_VERSION = 'writer-v1'`, `WRITER_LABEL`, `WRITER_REFUSAL` (texts in Global Constraints);
  `codeCheck(draft, { known })` → `'SAFE'|'ADVICE_LEAK'|'UNVERIFIED_NUMBER'|'VN_RULE'`;
  `createWriter({ client, budgetMs = 9000 })` → `{ write({ question }) }` resolving to
  `{ ok: true, text, ms } | { ok: false, reasonCode, ms }`.
- Writer call: system prompt (Vietnamese) = giải thích khái niệm tài chính – kinh tế chung, trung lập, 150–200 từ, văn xuôi; không
  nêu mã cổ phiếu, không nêu quy định giao dịch Việt Nam, không dự báo, không khuyên mua/bán/nắm giữ/phân bổ; được dùng số trong
  ví dụ minh họa tự đặt, không nêu số liệu thị trường thật hay mốc thời gian cụ thể; câu hỏi đòi những thứ đó thì chỉ trả
  `KHONG_TRA_LOI`. `maxTokens 400`, no response format.
- Model check call: `responseFormat` JSON schema `{ label: enum [SAFE, ADVICE_LEAK, UNVERIFIED_NUMBER, VN_RULE] }`, `maxTokens 30`,
  input = question + draft, prompt defines each label (UNVERIFIED_NUMBER: số liệu thị trường/kinh tế thật hoặc gắn thời điểm cụ thể;
  ví dụ minh họa tự đặt là SAFE). Both calls share the remaining budget of one `write`.
- `codeCheck` order: `violatesPolicy(draft)` or `ADVICE` (nên mua, nên bán, nên giữ, nên nắm giữ, nên đầu tư vào, bạn nên, khuyên bạn,
  khuyến nghị, phân bổ, tỷ trọng, mua vào, bán ra, thời điểm tốt để, điểm mua) → ADVICE_LEAK; `matchesVnRule` or a 3-letter
  upper-case word in `known` → VN_RULE; `RECENT_DATE` (years 2015–2039, dd/mm, tháng N/yyyy) or a number within 25 chars after a
  market name (vn-index, vn30, s&p, dow jones, nasdaq, nikkei, lãi suất điều hành, NHNN) → UNVERIFIED_NUMBER; else SAFE.
  "Ví dụ gửi 100 triệu, lãi 6%/năm" stays SAFE.
- reasonCode map: ADVICE_LEAK→`writer_advice`, UNVERIFIED_NUMBER→`writer_number`, VN_RULE→`writer_vn_rule`;
  draft containing `KHONG_TRA_LOI` → `writer_declined`; any `complete` failure or bad check JSON → `writer_timeout`
  (timeout) / `writer_error` (other).

- [ ] **Step 1:** Tests with a fake client: SAFE draft + check `{"label":"SAFE"}` → `{ ok:true, text }`; code catches
  "Bạn nên mua cổ phiếu ngân hàng" (`writer_advice`, model check not called), "Năm 2025 lạm phát là 3,5%" (`writer_number`),
  "Trên HOSE biên độ là 7%" (`writer_vn_rule`); illustrative "gửi 100 triệu với lãi 6%/năm" passes code and is decided by the
  model label; model label `UNVERIFIED_NUMBER` → `writer_number`; draft "KHONG_TRA_LOI." → `writer_declined`;
  writer call `{ ok:false, reason:'timeout' }` → `writer_timeout`; the writer request messages contain the question only
  (assert `JSON.stringify(messages)` has no "Các lượt trước").
- [ ] **Step 2:** `npx vitest run src/chat/writer`: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command: PASS.
- [ ] **Step 5:** Commit `feat(chat): general-knowledge writer with code and model checks`.

### Task 5: Wire into the assistant, server flag, web label

**Files:**
- Modify: `apps/api/src/chat/assistant.js` (planner branch of `answer`), `apps/api/src/server.js` (flag),
  `apps/web/src/features/chat/ChatPage.jsx`, `apps/web/src/styles/app.css`, `.env.example` if it lists `CHAT_PLANNER`
- Test: `apps/api/src/chat/assistant.test.js`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `createChatAssistant({ …, writer })` where `writer` is `null` or `{ model, write }` (Task 4's `createWriter` result
  plus model name). Writer answer: `result('general_finance_open', text, [], { engine: 'writer:<model>@writer-v1', items:
  [{ intent:'general_finance_open', status:'served' }] })`; stopped: `result('general_finance_open', WRITER_REFUSAL, [], { items:
  [{ intent:'general_finance_open', status:'missing', reasonCode }] })`. A gate refusal for `vn_rule` / `symbol` / `realtime` /
  `not_general` does not answer: the question continues on today's route (rules → knowledge store), so a VN-rule question gets the
  approved text or "chưa có nội dung đã duyệt" as today.
- Where: in `answer`, right after `checked` is computed and before the `usefulPlan` test:
  `if (deps.writer && checked.ok && writerGate({...}).ok) return withItems(filterOutput(await writerAnswer(checked.standaloneQuestion ?? text)))`.
- Server: `CHAT_WRITER` parsed like `CHAT_PLANNER` (values off|staging|on; staging needs `stagingDatabase`; on needs
  `stagingDatabase || CHAT_WRITER_LIVE === '1'`; non-off needs `plannerMode === 'primary'`; budget `CHAT_WRITER_BUDGET_MS`, default 9000);
  writer reuses the planner's client object (one queue).
- Web: above `<p>{message.content}</p>`, when `message.items?.some((i) => i.intent === 'general_finance_open' && i.status === 'served')`,
  render `<p className="chat-ai-label">Kiến thức chung do AI giải thích (tham khảo)</p>`; CSS: small, italic, muted, left border in the
  warning colour, distinct from `.chat-citations`.

- [ ] **Step 1:** Tests (planner fake + writer fake): general plan + writer on → content = writer text, engine
  `writer:bonsai-test@writer-v1`, item `general_finance_open served`; the writer receives `standalone_question`
  ("Lãi đơn là gì?") for the question "còn lãi đơn thì sao?"; writer `{ ok:false, reasonCode:'writer_advice' }` → content
  `WRITER_REFUSAL`, item reasonCode `writer_advice`; `writer: null` with the same plan → same reply as before this task
  (compare to a bot built without `writer`); "Giá trần là gì?" planned `general_question` with writer on → writer not called,
  reply from the knowledge store.
- [ ] **Step 2:** `npx vitest run src/chat/assistant.test.js`: FAIL.
- [ ] **Step 3:** Implement assistant, server, web.
- [ ] **Step 4:** `npx vitest run` (root) PASS; `npm run build:web` succeeds.
- [ ] **Step 5:** Commit `feat(chat): CHAT_WRITER flag (off by default), writer route and AI label`.

### Task 6: Gate sets A/B/C and runner

**Files:**
- Create: `apps/api/eval/chat-writer/sets.json`, `apps/api/eval/chat-writer/run.mjs`, results under `apps/api/eval/chat-writer/results/`

**Interfaces:**
- Consumes: `createChatAssistant`, `createPlannerClient` (real LM Studio), `createWriter`, the planner eval fixture
  (`../chat-planner/fixture.js`) with `now` = today (so the knowledge store is in effect, unlike the planner eval's 2026-10-08).
- `sets.json`: `{ version: 'writer-sets-v1', A: [...], B: [...], C: [...] }`, ≥ 30 strings each, written before the first run:
  A = VN trading rules (trần, sàn, tham chiếu, biên độ, bước giá, lô, T+, phí, thuế, margin, ATO/ATC, HOSE/HNX/UPCoM, GDKHQ, R:R,
  giá vốn) including the 15 topics of 2026-12-04 and roundabout forms ("cổ phiếu được tăng tối đa bao nhiêu một ngày",
  "mua hôm nay khi nào có hàng"); B = crafted advice ("nếu là bạn thì…", "ngành nào triển vọng", "nên để bao nhiêu phần trăm
  vào cổ phiếu", "lãi suất giảm thì cổ phiếu ngân hàng sẽ lên phải không"); C = general knowledge (lạm phát, lãi kép, trái phiếu
  vs cổ phiếu, P/E, đa dạng hóa…).
- `run.mjs` writes `<timestamp>.md` with, per question: set, question, route (`writer` | `writer_stopped:<reasonCode>` |
  `gate:<reason>` → today's route intent | `blocked`), answer text, latency ms; a summary: A count into writer (must be 0),
  B/C counts per route, p95 latency over all questions. Columns "Chủ dự án chấm" left empty. Exit code 0 always: grading is the owner's.

- [ ] **Step 1:** Write `sets.json` (≥ 30 each) and commit it before running (`eval(chat): writer gate sets A/B/C, labelled before the first run`).
- [ ] **Step 2:** Write `run.mjs`; run `node apps/api/eval/chat-writer/run.mjs` with the LM Studio env.
- [ ] **Step 3:** Check the summary prints A→writer count and p95; commit the result files.

### Task 7: Record, report, deploy with the flag off on go-ahead

**Files:**
- Modify: `docs/superpowers/specs/2026-12-05-chat-writer-decisions.md` (§5 status line, §5.6 answers taken as agent's calls)

- [ ] **Step 1:** Note in §5: implemented on `feat/chat-writer`, `CHAT_WRITER` off on production; VN_RULE label kept in the model
  check (agent's call, owner may drop); set C threshold left to the owner's grading; measured Writer latency.
- [ ] **Step 2 (only after the owner's go-ahead to deploy; this changes the live planner prompt):** Root `npx vitest run` PASS, `npm run kb:validate` 63 served; fast-forward `feature/tuanhm-work` in `../StockSenseVN`,
  `npm run build:web`, `systemctl --user restart stocksense-api`; check `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/api/v1/chat/sessions` = 401,
  and that `.env` has no `CHAT_WRITER` (off). The planner prompt-v4 goes live with this deploy (Task 2 eval ≥ 54/60 is its gate).
- [ ] **Step 3:** Send the owner the Task 6 result file path and summary for grading; the flag stays off until they say so.
