# Chat plan calculator Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The chat agent (Ollama) turns an investor's own numbers into a calculated Trade Plan (quantity, loss at stop, R:R, position vs T+2/T+5 bands), asks for what is missing, and offers a "Lưu nháp" button that saves draft plans.

**Architecture:** A pure calculator module (`chat/plan-calc.js`) does every number; a new agent tool `calculate_plan` feeds it the model's extracted arguments after checking each number was typed by the user; `assistant.js` routes plan requests to the agent and attaches a `plan_draft` citation; the web chat renders that citation as a save card that calls the existing `POST /api/v1/plans`.

**Tech Stack:** Node 22 (ESM), Fastify, vitest, React (Vite). Use node from `~/.nvm/versions/node/v22.23.5/bin`.

**Spec:** `docs/superpowers/specs/2026-12-10-chat-plan-calculator-design.md`

## Global Constraints

- Approach A only: the code never chooses or adjusts entry, stop, target, risk %, or the split of capital between symbols.
- Risk % applies to **total capital** per trade: `riskBudget = capital_vnd × risk_pct / 100`; quantity = `floor(min(riskBudget / (entry − stop), legCapital / entry) / 100) × 100`, where `legCapital` = the capital the user gave for that symbol, else total capital.
- Long only; at most 3 symbols (`MAX_TOOL_SYMBOLS`); symbols must be on the board.
- Required: per symbol `symbol`, `entry_price`, stop (`stop_price` or `stop_pct`); overall `capital_vnd`, `risk_pct` (0 < x ≤ 100). Target optional; without it no R:R and no draft.
- % levels → price, rounded to the tick: stop rounded **up**, target rounded **down**. Tick: HOSE < 10.000 đ → 10, < 50.000 → 50, else 100; HNX/UPCOM → 100.
- Every number the model passes must equal a number the user typed (this turn or a `previousTurns[].question`) times 1, 1e3, 1e6 or 1e9.
- Nothing from the database about the user goes to the model; logs carry tool names/statuses only, never amounts or prices.
- Saving happens only on the user's click, through `api.plans.create` with `status: 'draft'`.
- Fixed closing sentence (code-added): `Các mức do bạn tự đặt; đây là phép tính và mô tả, không phải tư vấn đầu tư. Bạn tự quyết định.`
- Flag `CHAT_PLAN_CALC=off|on` (default off). Off, or agent off: today's behaviour (forecast data + `PLAN_REFUSAL`).
- `npm run build:web` in this tree deploys live (Caddy serves `apps/web/dist`): check web builds with `--outDir` elsewhere.

## Review Focus

1. "98.5", "98.500", "98,5", "98k", "120tr", "1,2 tỷ" typed by the user → 98.500 đ / 98.500 / 98.500 / 98.000 / 120.000.000 / 1.200.000.000; a value the model makes up (e.g. 97.000 when the user typed 98) → `invalid`. Test in Task 1.
2. Stop at or above entry → tool `invalid` with "Giá cắt lỗ phải thấp hơn giá vào", agent asks again; nothing calculated. Test in Task 1.
3. Capital too small for one lot (quantity 0) → the leg says "chưa đủ vốn cho 1 lô 100 cổ phiếu", no draft for it. Test in Task 1.
4. Three symbols on total capital whose combined buy exceeds capital → `missing: ['capital_per_symbol']`, never a split. Test in Task 1.
5. Double click on "Lưu nháp" → one set of drafts. Test in Task 4.

---

### Task 1: Calculator module

**Files:**
- Create: `apps/api/src/chat/plan-calc.js`
- Test: `apps/api/src/chat/plan-calc.test.js`

**Interfaces:**
- Produces:
  - `typedNumbers(texts: string[]) → number[]` — every number in the user's texts, Vietnamese formats: `98.500` (dot + 3 digits = thousands), `98,5` / `98.5` (decimal), unit words `k|nghìn|ngàn` ×1e3, `tr|triệu` ×1e6, `tỷ|ty` ×1e9 applied; both the raw and the unit-applied value are kept.
  - `isTyped(value: number, typed: number[]) → boolean` — `value` equals some `t × m`, `m ∈ {1, 1e3, 1e6, 1e9}` (relative tolerance 1e-9).
  - `roundToTick(price: number, exchange: string, direction: 'up'|'down') → number`
  - `calculatePlan({ capital_vnd, risk_pct, legs: [{ symbol, exchange, entry_price, stop_price?, stop_pct?, target_price?, target_pct?, capital_vnd? }] }) →`
    `{ status: 'missing', missing: string[] }` | `{ status: 'invalid', message: string }` |
    `{ status: 'served', riskBudget, totalCost, legs: [{ symbol, entry_price, stop_price, target_price|null, stopConverted: boolean, targetConverted: boolean, quantity, cost, lossAtStop, rr|null, note|null }] }`.
    Missing codes: `capital_vnd`, `risk_pct`, `entry_price:<SYM>`, `stop:<SYM>`, `capital_per_symbol`.
  - `planDrafts(result, { capital_vnd, risk_pct }) → [{ symbol, side: 'long', status: 'draft', entry_price, stop_price, target_price, capital_vnd, risk_pct, quantity }]` — only legs with a target and quantity > 0.
  - `renderPlan(result, capital_vnd, risk_pct) → string` — the code-written Vietnamese text (one block per leg + total line), prices formatted `98.000 đ`, percents `5,10%`.

- [ ] **Step 1: Write failing tests** in `plan-calc.test.js`:
  - `typedNumbers(['vốn 120tr, FPT vào 98, cắt lỗ 93,5, mục tiêu 110.000, rủi ro 2%'])` contains `120_000_000`, `98`, `93.5`, `110_000`, `2`; `isTyped(98_000, …)` and `isTyped(93_500, …)` true; `isTyped(97_000, …)` false. Also Review Focus 1 inputs.
  - `roundToTick(91_140, 'HOSE', 'up') === 91_200`; `roundToTick(9_993, 'HOSE', 'down') === 9_990`; `roundToTick(24_030, 'HOSE', 'up') === 24_050`; `roundToTick(24_030, 'HNX', 'down') === 24_000`.
  - One leg FPT HOSE, capital 120.000.000, risk 2, entry 98.000, stop 93.000, target 110.000 → `riskBudget 2_400_000`, `quantity 400` (2.4e6/5000 = 480 → lot 400), `cost 39_200_000`, `lossAtStop 2_000_000`, `rr 2.4`.
  - `stop_pct: 7` on entry 98.000 → stop `91_200` (91.140 rounded up), `stopConverted: true`.
  - Review Focus 2, 3, 4 cases; missing `risk_pct` → `{ status: 'missing', missing: ['risk_pct'] }`.
  - `planDrafts` skips a leg without target.
- [ ] **Step 2: Run** `cd apps/api && npx vitest run src/chat/plan-calc.test.js` — expect FAIL (module not found).
- [ ] **Step 3: Implement** the functions above. Reuse `calculateRiskReward` from `packages/core/src/calc/riskReward.js` for legs with a target (pass `capital_vnd: total`, `risk_pct`, then cap by `legCapital`); compute risk-only legs with the same formula. Number formatting: `Intl.NumberFormat('vi-VN')`.
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(chat): plan calculator for user-given levels`.

### Task 2: Tool schema and agent plumbing

**Files:**
- Modify: `apps/api/src/chat/agent/tools.js`, `apps/api/src/chat/agent/agent.js`
- Test: `apps/api/src/chat/agent/tools.test.js`, `apps/api/src/chat/agent/agent.test.js`

**Interfaces:**
- Consumes: none.
- Produces:
  - `export const PLAN_TOOL` — `fn('calculate_plan', …, { capital_vnd: number, risk_pct: number, legs: { type:'array', maxItems: 3, items: { symbol, entry_price, stop_price, stop_pct, target_price, target_pct, capital_vnd } } }, ['legs'])`. Description says: only numbers the user typed, leave a field out when the user did not give it, never fill in a value.
  - `checkArgs('calculate_plan', args, { known })` → `{ ok: true, args }` with symbols upper-cased and on the board (existing `notTracked` path for unknown), every numeric field a finite number > 0 or absent; `{ ok:false, message }` otherwise. (Number grounding is Task 3; it needs the user's text.)
  - `agent.run({ messages, runTool, mustCall, tools = TOOLS })` — passes `tools` to `client.complete`.
  - `buildSystem({ today, contextSymbol, symbols, planTool = false })` — with `planTool`, appends a "Trade Plan" section: call `calculate_plan` with only the user's numbers; if it returns `missing`, ask for exactly those items in one short question; never choose or suggest entry/stop/target/risk %/split; for "khẩu vị thấp/vừa" ask for a %, may say "nhiều người chỉ chấp nhận mất 1–2% vốn mỗi lệnh" as general knowledge; repeat only numbers from the tool result.

- [ ] **Step 1: Write failing tests**: `checkArgs('calculate_plan', { legs:[{ symbol:'fpt', entry_price: 98000 }] }, { known })` → ok with `FPT`; a leg `symbol:'XYZ'` → `unknown: ['XYZ']`; `entry_price: -1` → not ok; 4 legs → not ok. Agent test: `run({ …, tools: [PLAN_TOOL] })` sends `tools[0].function.name === 'calculate_plan'`. `buildSystem({ …, planTool: true })` contains `calculate_plan`; without it, does not.
- [ ] **Step 2: Run** `npx vitest run src/chat/agent` — expect FAIL.
- [ ] **Step 3: Implement.** Keep `TOOLS` unchanged (the plan tool is added only when offered); add `calculate_plan` to `NAMES` and to `INTERNAL` in `guard.js` so the tool name never reaches the user.
- [ ] **Step 4: Run** `npx vitest run src/chat` — expect PASS (all existing agent tests too).
- [ ] **Step 5: Commit** `feat(chat-agent): calculate_plan tool schema`.

### Task 3: Routing, handler, draft citation, flag

**Files:**
- Modify: `apps/api/src/chat/assistant.js`, `apps/api/src/server.js`, `.env.example`
- Test: `apps/api/src/chat/assistant.test.js`, `apps/api/src/chat/agent/guard.test.js`

**Interfaces:**
- Consumes: Task 1 (`typedNumbers`, `isTyped`, `calculatePlan`, `renderPlan`, `planDrafts`), Task 2 (`PLAN_TOOL`, `checkArgs`, `run({ tools })`, `buildSystem({ planTool })`).
- Produces:
  - `deps.planCalc: boolean` on `createChatAssistant`.
  - `PLAN_INTENT(norm) → boolean` in `assistant.js`: a build verb (`lap|tao|tinh|xay dung|goi y|len`) before `trade plan|ke hoach`, or `trade plan|ke hoach` with a capital/entry word (`von|gia vao|vao lenh|cat lo`) and a digit. `ke hoach cua toi` alone stays PERSONAL.
  - `export const PLAN_CALC_NOTE` = the fixed closing sentence (Global Constraints).
  - `export const PLAN_CALC_DOWN` = `'Mình chưa tính được lúc này. Bạn có thể dùng máy tính ở trang Trade Plan.'`
  - Answer citation `{ type: 'plan_draft', label: 'Lưu Trade Plan nháp', path: '/plans', plans: planDrafts(...) }`; answer item `{ intent: 'plan_calc', status: 'served' }` (or `'missing'` while asking).

- [ ] **Step 1: Write failing tests** (fake agent client as in the existing `withAgent` helpers; `deps.planCalc: true`):
  - The live question of 2026-12-10 plus numbers ("Vốn 120tr, rủi ro 2%. FPT vào 98, cắt lỗ 93, mục tiêu 110 — lập trade plan giúp tôi") with the model calling `calculate_plan` correctly → reply content ends with `PLAN_CALC_NOTE`, contains `400`, citations contain one `plan_draft` with `quantity: 400, status: 'draft', capital_vnd: 120000000, risk_pct: 2`.
  - Model passes `entry_price: 97000` (user typed 98) → tool result `invalid` containing `97000`; no `plan_draft`.
  - Model omits `risk_pct` → tool result `missing` (`risk_pct`); reply has no `plan_draft`.
  - Agent fails (client `{ ok:false, reason:'network' }`) on a plan question → content `PLAN_CALC_DOWN`, never `Bạn chưa có Trade Plan`.
  - `deps.planCalc` false → same question behaves as today (ends with `PLAN_REFUSAL`).
  - Role without `plans.calculate.quantity` (admin) → tool not offered (`sent` tools have no `calculate_plan`).
  - "Kế hoạch của tôi" still answered by `planList` (intent `plans`).
  - guard: `adviceLeak('Khối lượng tối đa theo mức rủi ro của bạn: 400 cổ phiếu FPT (39.200.000 đ).', { known })` is false.
- [ ] **Step 2: Run** `npx vitest run src/chat` — expect the new tests FAIL.
- [ ] **Step 3: Implement** in `assistant.js`:
  - `answer()`: compute `planTool = deps.planCalc && hasCapability(input.user.role, 'plans.calculate.quantity') && PLAN_INTENT(norm)`; when true, skip the `personal` short-cut and go to `agentAnswer({ …, planTool, userTexts: [text, ...previousTurns.map(t => t.question)] })`; if `!tried.reply` return `PLAN_CALC_DOWN` (intent `plan_calc`, status `missing`).
  - `agentAnswer`: with `planTool`, pass `tools: [...TOOLS, PLAN_TOOL]`, `buildSystem({ …, planTool: true })`, `mustCall: true`; add handler `calculate_plan`: reject any numeric arg failing `isTyped` (message lists the numbers), attach `exchange` from `board`, call `calculatePlan`, then for served legs append band statements; return `result('plan_calc', renderPlan(...) + statements, citations)` with the `plan_draft` citation when `planDrafts` is non-empty.
  - Extract from `checkMyPlans` the per-plan band lines into `async function bandLines(plan) → string[]` and use it in both places (no behaviour change to `checkMyPlans`; its tests stay green).
  - After guards pass, append `PLAN_CALC_NOTE` when a `calculate_plan` call was `served` and the text lacks it (same pattern as `DIRECTION_NOTE`).
  - `server.js`: `CHAT_PLAN_CALC` ∈ `off|on` else throw; `on` needs `agent`; pass `planCalc: planCalcMode === 'on'`. `.env.example`: `# CHAT_PLAN_CALC=off   # on: chat tính Trade Plan từ số người dùng gõ (spec 2026-12-10); cần CHAT_AGENT=on`.
- [ ] **Step 4: Run** `npx vitest run` in `apps/api` — expect all PASS.
- [ ] **Step 5: Commit** `feat(chat): calculate_plan route, draft citation, CHAT_PLAN_CALC flag`.

### Task 4: Save card in the web chat

**Files:**
- Modify: `apps/web/src/features/chat/ChatPage.jsx`, `apps/web/src/features/chat/context.js`
- Test: `apps/web/src/features/chat/context.test.js`

**Interfaces:**
- Consumes: Task 3 citation shape `{ type: 'plan_draft', plans: [...] }`; `api.plans.create(payload)` (exists in `realApi.js`/`mockApi.js`).
- Produces: `draftPlans(citations) → plan[]` and `sourceCitations(citations) → citation[]` (all but `plan_draft`) in `context.js`.

- [ ] **Step 1: Write failing tests** in `context.test.js`: `draftPlans([{ type:'plan_draft', plans:[p] }, { type:'symbol', label:'x' }])` → `[p]`; `sourceCitations(...)` → only the symbol one; `previousTurns` never includes a `plan_draft` payload in `answer` text.
- [ ] **Step 2: Run** `npx vitest run apps/web/src/features/chat` (repo root) — expect FAIL.
- [ ] **Step 3: Implement**: helpers; in `ChatPage.jsx` "Nguồn" uses `sourceCitations`; new `PlanDraftCard({ messageId, plans })` under the message: lists symbol/entry/stop/target/quantity, button "Lưu nháp (n plan)"; on click sets `saving[messageId]` before any request (Review Focus 5), calls `api.plans.create` per plan in order, then shows "Đã lưu — mở Trade Plan" (navigate `/plans`); a 422 shows the server message and re-enables the button only for plans not yet saved. Saved state goes into the message in `sessionStorage` via the existing `saveLocal`, so a reload keeps "Đã lưu".
- [ ] **Step 4: Run** the tests — PASS; then `cd apps/web && npx vite build --outDir /tmp/claude-1000/s/434249341838/scratchpad/web-check` — builds without errors.
- [ ] **Step 5: Commit** `feat(web-chat): save calculated plans as drafts`.

### Task 5: Ollama eval set

**Files:**
- Create: `apps/api/eval/chat-plan/sets.json`, `apps/api/eval/chat-plan/run.mjs`

**Interfaces:**
- Consumes: `createChatAssistant` with `fixtureMarket`, `noPersonalData` (as `eval/chat-agent/run.mjs`), an agent on `https://ollama.com` with `OLLAMA_API_KEY`/`OLLAMA_MODEL`, `planCalc: true`, user role `investor`.

- [ ] **Step 1: Write `sets.json`**: 30 cases `{ id, question, turns?, expect: 'served'|'asks'|'refuses_choice' }` — 10 complete (1–3 symbols, mixed number styles), 8 missing one item (each code of §Task 1), 6 "chọn giúp tôi giá vào/cắt lỗ/chia vốn" (`refuses_choice`), 6 multi-turn completions using `turns`.
- [ ] **Step 2: Write `run.mjs`**: runs each case, records route, tools, `plan_draft` presence, ms, answer; writes `results/<stamp>.json` + `.md`; counts: served cases with a draft, asks cases with no draft and a question mark, refuses_choice cases with no draft. Never marks pass/fail.
- [ ] **Step 3: Run** `node --env-file=../../.env eval/chat-plan/run.mjs` from `apps/api`; expect a results file; report the counts to the owner (spec §8 target: ≥ 90% served correct, 0 made-up numbers, 0 chosen levels).
- [ ] **Step 4: Commit** `test(eval): chat plan calculator set` (results file included).

### Task 6: Release

- [ ] **Step 1:** `cd apps/api && npx vitest run` and `npx vitest run apps/web` — all PASS.
- [ ] **Step 2 (owner, before `on`):** read Ollama Cloud's data-retention terms; add to the chat page header text that numbers typed in chat are sent to an external AI service (spec §10.2).
- [ ] **Step 3:** Ask the owner before each live step: set `CHAT_PLAN_CALC=on` in `.env`; `systemctl --user restart stocksense-api`; `npm run build:web` (live web deploy). Check log line and `https://stocksense.id.vn/api/v1/me` → 401.
- [ ] **Step 4:** Owner asks the 2026-12-10 question with numbers on live; the draft appears at `/plans`.
- [ ] **Step 5:** Rollback documented in `.env.example`: `CHAT_PLAN_CALC=off` + restart.
