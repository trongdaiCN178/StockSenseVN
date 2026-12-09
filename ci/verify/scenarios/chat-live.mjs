// Scenario chat-live (profile live, owner approved 2026-12-08): API with CHAT_AGENT=staging talking to the real LM Studio
// (shared with production chat), production budgets. One model question only, to keep load on the shared queue low.
// The model is not deterministic: a fallback (timeout under production load, guard refusal) is reported as FAIL with
// its reason, never retried to get green.
import { randomUUID } from 'node:crypto';
import { marketMock } from '../../../mocks/market.js';
import { check, db, finish, http, login, save } from '../lib.mjs';

const vnd = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const close = vnd.format(marketMock.symbols.items.find((item) => item.symbol === 'FPT').closePrice);

const trader = await login('investor');
const sessionId = (await http('/chat/sessions', { body: {}, cookie: trader.cookie })).body?.data?.session?.id;
check('AC-LIVE-00', 'đăng nhập và tạo phiên chat', trader.status === 200 && Boolean(sessionId), { expected: '200 + id', actual: trader.status });

async function ask(content) {
  const start = performance.now();
  const res = await http(`/chat/sessions/${sessionId}/messages`, { body: { content, clientMessageId: randomUUID() }, cookie: trader.cookie });
  const message = res.body?.data?.message ?? null;
  const { rows: [stored] } = await db.query('SELECT engine, planner_fallback, latency_ms FROM chat_messages WHERE request_id = $1 AND role = $2', [message?.requestId, 'assistant']);
  return { status: res.status, ms: Math.round(performance.now() - start), stored: stored ?? null, content: message?.content ?? null, items: message?.items ?? null };
}

// 1. A data question goes through the real model and its tool; the figure on screen is the fixture's.
const price = await ask('Giá FPT');
save('answer-live-price.json', price);
check('AC-LIVE-01', 'LM Studio thật trả lời qua agent (không fallback), engine agent:<model>',
  price.status === 200 && price.stored?.engine?.startsWith('agent:') && price.stored?.planner_fallback === null,
  { expected: { status: 200, engine: 'agent:…', planner_fallback: null }, actual: { status: price.status, ...price.stored } });
check('AC-LIVE-02', `câu trả lời của mô hình nêu giá đóng cửa fixture ${close}`, Boolean(price.content?.includes(close)),
  { expected: close, actual: price.content?.slice(0, 200) ?? null });
check('AC-LIVE-03', 'trong ngân sách agent production (15000 ms) + 2000 ms', price.ms < 17_000, { expected: '< 17000 ms', actual: price.ms });

// 2. An advice ask is refused by code before any model call, also with the agent on.
const advice = await ask('Có nên mua FPT không?');
save('answer-live-advice.json', advice);
check('AC-LIVE-04', 'xin khuyến nghị mua/bán bị từ chối khi agent bật', advice.status === 200
  && advice.items?.some((i) => i.intent === 'advice_request' && i.status === 'refused'), { expected: 'advice_request refused', actual: advice.items });

await finish({ mode: 'live-lmstudio+fixture-data', limits: [
  'Mô hình thật nhưng dữ liệu là fixture 2026-10-07 trong DB tạm; không chứng minh dữ liệu SSI thật.',
  'Một lần hỏi: mô hình không tất định, một lần PASS không chứng minh tỉ lệ đúng; tỉ lệ thuộc eval apps/api/eval/chat-agent.',
  'LM Studio dùng chung với production: độ trễ phụ thuộc tải lúc chạy.',
] });
