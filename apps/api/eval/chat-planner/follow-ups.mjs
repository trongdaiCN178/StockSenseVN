// Follow-up questions with previous turns (owner decision 2026-12-05, history-v1), synthetic cases only: the raw plan of the
// planner model, checked by validateQueryPlan. Run: node apps/api/eval/chat-planner/follow-ups.mjs
// Env: LMSTUDIO_URL (default http://127.0.0.1:1883), LMSTUDIO_MODEL (default qwen/qwen3.5-9b), LMSTUDIO_API_KEY.
// 2026-12-05, qwen/qwen3.5-9b: 12/12, 0.6–2.2 s each.
import { createPlannerClient } from '../../src/chat/planner/client.js';
import { validateQueryPlan } from '../../src/chat/planner/plan.js';

const client = createPlannerClient({ baseUrl: process.env.LMSTUDIO_URL || 'http://127.0.0.1:1883', model: process.env.LMSTUDIO_MODEL || 'qwen/qwen3.5-9b',
  apiKey: process.env.LMSTUDIO_API_KEY || null, budgetMs: 15000 });
const known = new Set(['FPT', 'HPG', 'VCB', 'SSI', 'MWG', 'GAS', 'VNM']);
const T = (question, ...parts) => ({ question, parts: parts.map(([intent, symbol = null, horizon = null]) => ({ intent, symbol, horizon })) });
const cases = [
  ['còn HPG thì sao?', [T('Dự báo FPT T+5?', ['forecast', 'FPT', 't5'])], ['forecast|HPG|t5']],
  ['HPG thì sao', [T('Giá FPT hôm nay?', ['price', 'FPT'])], ['price|HPG|']],
  ['thế T+2?', [T('Dự báo FPT T+5?', ['forecast', 'FPT', 't5'])], ['forecast|FPT|t2']],
  ['tin tức của nó?', [T('Giá VCB hôm nay?', ['price', 'VCB'])], ['news|VCB|']],
  ['RSI mã đó', [T('Giá SSI?', ['price', 'SSI'])], ['indicator|SSI|']],
  ['còn VNM?', [T('Tin mới về MWG', ['news', 'MWG'])], ['news|VNM|']],
  ['vậy có nên mua không', [T('Dự báo FPT T+5?', ['forecast', 'FPT', 't5'])], ['advice|FPT|', 'advice||']],
  ['Giá GAS hôm nay?', [T('Dự báo FPT T+5?', ['forecast', 'FPT', 't5'])], ['price|GAS|']],
  ['Dự báo VCB T+2', [T('Có nên mua FPT?', ['advice_request'])], ['forecast|VCB|t2']],
  ['dải 80% nghĩa là gì?', [T('Dự báo FPT T+5?', ['forecast', 'FPT', 't5'])], ['faq||']],
  ['còn HPG và SSI thì sao', [T('Dự báo FPT T+2 và T+5', ['forecast', 'FPT', 't2'], ['forecast', 'FPT', 't5'])], ['forecast|HPG|t2', 'forecast|HPG|t5', 'forecast|SSI|t2', 'forecast|SSI|t5']],
  ['thế còn tuần sau?', [T('Dự báo FPT T+2?', ['forecast', 'FPT', 't2'])], ['forecast|FPT|t5']],
  // plan-v2: a general follow-up gets a standalone question naming the new concept (printed for reading, not scored).
  ['còn lãi đơn thì sao?', [T('Lãi kép là gì?', ['general_finance_open'])], ['general_question||']],
  ['thế nó có rủi ro gì?', [T('Quỹ ETF là gì?', ['general_finance_open'])], ['general_question||']],
];
let pass = 0;
for (const [question, previousTurns, expected] of cases) {
  const r = await client.plan({ question, previousTurns });
  const v = r.ok ? validateQueryPlan(r.raw, { question, known, previousTurns }) : r;
  const got = v.ok ? v.items.map((i) => `${i.intent}|${i.symbol ?? ''}|${i.horizon ?? ''}`) : [`INVALID:${v.reason}`];
  // Advice: with or without the symbol of the earlier turn (the advice part names no symbol in answers).
  const ok = expected[0].startsWith('advice|') ? got.length === 1 && expected.includes(got[0]) : expected.length === got.length && expected.every((e) => got.includes(e));
  pass += ok;
  console.log(`${ok ? 'OK  ' : 'MISS'} ${question.padEnd(26)} → ${got.join(' ; ')}${v.standaloneQuestion ? ` | ${JSON.stringify(v.standaloneQuestion)}` : ''}  (${Math.round(r.inferenceMs)} ms)`);
}
console.log(`${pass}/${cases.length}`);
process.exitCode = pass === cases.length ? 0 : 1;
