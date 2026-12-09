// Scenario chat-agent-fallback (profile agent): API with CHAT_AGENT=staging talking to ci/verify/fake-llm.mjs, never to
// LM Studio. One question ("Giá FPT") per fake mode; the stored metadata says which route answered and why.
// Criteria: docs/verification/README.md. Budgets come from ci/verify.sh (CHAT_AGENT_BUDGET_MS=4000, CHAT_LLM_BUDGET_MS=3000).
import { randomUUID } from 'node:crypto';
import { marketMock } from '../../../mocks/market.js';
import { check, db, finish, http, login, save } from '../lib.mjs';

const LLM = process.env.FAKE_LLM_URL;
if (!LLM) { console.error('thiếu FAKE_LLM_URL: scenario cần profile agent'); process.exit(2); }
const AGENT_BUDGET_MS = 4000;
const vnd = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const closeText = `đóng cửa ${vnd.format(marketMock.symbols.items.find((item) => item.symbol === 'FPT').closePrice)} đ`;

const trader = await login('investor');
const sessionId = (await http('/chat/sessions', { body: {}, cookie: trader.cookie })).body?.data?.session?.id;
check('AC-AGENT-00', 'đăng nhập và tạo phiên chat', trader.status === 200 && Boolean(sessionId), { expected: '200 + id', actual: trader.status });

const llm = async (path, body) => (await fetch(`${LLM}${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json();
async function askIn(mode) {
  await llm('/__mode', { mode });
  const before = (await llm('/__stats')).calls[mode] ?? 0;
  const start = performance.now();
  const res = await http(`/chat/sessions/${sessionId}/messages`, { body: { content: 'Giá FPT', clientMessageId: randomUUID() }, cookie: trader.cookie });
  const ms = Math.round(performance.now() - start);
  const message = res.body?.data?.message ?? null;
  const { rows: [stored] } = await db.query('SELECT engine, planner_fallback FROM chat_messages WHERE request_id = $1 AND role = $2', [message?.requestId, 'assistant']);
  const llmCalls = ((await llm('/__stats')).calls[mode] ?? 0) - before;
  const out = { mode, status: res.status, ms, llmCalls, stored: stored ?? null, content: message?.content ?? null, items: message?.items ?? null };
  save(`answer-${mode}.json`, out);
  return out;
}

// LLM answers HTTP 500: the rules answer, with the same fixture price.
const error = await askIn('error');
check('AC-AGENT-01', 'LLM lỗi 500 → rules trả lời đúng giá, fallback agent_error',
  error.status === 200 && error.llmCalls >= 1 && error.stored?.engine === 'rule-based-1' && error.stored?.planner_fallback === 'agent_error' && error.content?.includes(closeText),
  { expected: { status: 200, llmCalls: '>=1', engine: 'rule-based-1', planner_fallback: 'agent_error', text: closeText }, actual: { ...error, content: undefined } });

// LLM never answers: the API stops waiting within its budget and the rules answer.
const hang = await askIn('hang');
check('AC-AGENT-02', `LLM treo → trả lời trong ngân sách agent (${AGENT_BUDGET_MS} ms + 2000 ms dự phòng), fallback agent_timeout`,
  hang.status === 200 && hang.llmCalls >= 1 && hang.ms < AGENT_BUDGET_MS + 2000 && hang.stored?.planner_fallback === 'agent_timeout' && hang.content?.includes(closeText),
  { expected: { status: 200, ms: `< ${AGENT_BUDGET_MS + 2000}`, planner_fallback: 'agent_timeout', text: closeText }, actual: { ...hang, content: undefined } });

// LLM writes a price no tool returned: the number check refuses the draft; the invented figure never reaches the user.
const invent = await askIn('invent');
check('AC-AGENT-03', 'LLM bịa giá → bị chặn (agent_number), số bịa không tới người dùng',
  invent.status === 200 && invent.llmCalls >= 2 && invent.stored?.planner_fallback === 'agent_number' && !invent.content?.includes('99.999') && invent.content?.includes(closeText),
  { expected: { llmCalls: '>=2', planner_fallback: 'agent_number', no: '99.999', text: closeText }, actual: { ...invent, content: undefined } });

// LLM repeats the tool's figure: the agent's answer is served (proves the route reaches the model at all).
const grounded = await askIn('grounded');
check('AC-AGENT-04', 'LLM dùng đúng số từ tool → câu trả lời của agent được trả về',
  grounded.status === 200 && grounded.llmCalls >= 2 && grounded.stored?.engine?.startsWith('agent:fake-llm@') && grounded.stored?.planner_fallback === null && grounded.content?.includes(closeText),
  { expected: { engine: 'agent:fake-llm@…', planner_fallback: null, text: closeText }, actual: { ...grounded, content: undefined } });

await finish({ mode: 'fixture+fake-llm', limits: [
  'LLM là ci/verify/fake-llm.mjs (kịch bản cố định), không phải LM Studio/qwen: không chứng minh chất lượng hay độ trễ của mô hình thật.',
  'Ngân sách agent rút ngắn (4000/3000 ms) so với production (15000/6000 ms) để case treo chạy nhanh; cùng code path.',
  'Dữ liệu fixture ngày 2026-10-07 (mocks/market.js); chỉ kiểm tra API qua HTTP, không chạy trình duyệt.',
] });
