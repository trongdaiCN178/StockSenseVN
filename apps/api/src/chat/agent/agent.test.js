import { describe, it, expect } from 'vitest';
import { buildSystem, CALL_TOKENS, createAgent, cutToSentence, historyMessages, MAX_CALLS, MAX_TOKENS } from './agent.js';

// A fake LM Studio queue: answers in order; records what it was sent (messages copied, the agent reuses its array).
const fakeClient = (...answers) => {
  const calls = [];
  return { calls, complete: async (request) => { calls.push({ ...request, messages: [...request.messages] }); return answers.shift() ?? { ok: false, reason: 'network' }; } };
};
const text = (raw) => ({ ok: true, raw });
const call = (name, args, id = name) => ({ id, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } });
const tools = (...toolCalls) => ({ ok: true, toolCalls, raw: '' });
const start = [{ role: 'system', content: 's' }, { role: 'user', content: 'Giá FPT?' }];

describe('agent loop', () => {
  it('runs the tools the model calls, sends their results back and returns the final text', async () => {
    const client = fakeClient(tools(call('get_price', { symbol: 'FPT' }), call('get_news', { symbol: 'FPT' })), text(' FPT đóng cửa 52.700 đ. '));
    const ran = [];
    const agent = createAgent({ client });
    const out = await agent.run({ messages: start, runTool: async (name, args) => { ran.push([name, args]); return { status: 'served', content: `${name} ok` }; } });
    expect(out).toMatchObject({ ok: true, text: 'FPT đóng cửa 52.700 đ.' });
    expect(ran).toEqual([['get_price', { symbol: 'FPT' }], ['get_news', { symbol: 'FPT' }]]);
    expect(client.calls[0]).toMatchObject({ maxTokens: MAX_TOKENS });
    expect(client.calls[0].tools.length).toBe(5);
    const second = client.calls[1].messages;
    expect(second.at(-3)).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'get_price' }, { id: 'get_news' }] });
    expect(second.at(-2)).toEqual({ role: 'tool', tool_call_id: 'get_price', content: JSON.stringify({ status: 'served', content: 'get_price ok' }) });
  });
  it('answers bad JSON arguments as invalid without running the tool', async () => {
    const client = fakeClient(tools(call('get_price', '{symbol:')), text('Không đọc được.'));
    let ran = 0;
    const out = await createAgent({ client }).run({ messages: start, runTool: async () => { ran += 1; return { status: 'served', content: '' }; } });
    expect(out.ok).toBe(true);
    expect(ran).toBe(0);
    expect(JSON.parse(client.calls[1].messages.at(-1).content).status).toBe('invalid');
  });
  it('stops after three tool rounds, or past six calls', async () => {
    const loop = fakeClient(...Array(5).fill(0).map(() => tools(call('get_price', { symbol: 'FPT' }))));
    const runTool = async () => ({ status: 'served', content: 'x' });
    expect(await createAgent({ client: loop }).run({ messages: start, runTool })).toMatchObject({ ok: false, reasonCode: 'agent_loop' });
    expect(loop.calls).toHaveLength(4);
    const many = fakeClient(tools(...Array(MAX_CALLS + 1).fill(0).map((_, i) => call('get_price', { symbol: 'FPT' }, `c${i}`))));
    expect(await createAgent({ client: many }).run({ messages: start, runTool })).toMatchObject({ ok: false, reasonCode: 'agent_loop' });
  });
  it('maps queue and model failures to timeout or error', async () => {
    const runTool = async () => ({ status: 'served', content: 'x' });
    expect((await createAgent({ client: fakeClient({ ok: false, reason: 'busy' }) }).run({ messages: start, runTool })).reasonCode).toBe('agent_timeout');
    expect((await createAgent({ client: fakeClient({ ok: false, reason: 'http' }) }).run({ messages: start, runTool })).reasonCode).toBe('agent_error');
    let t = 0;
    const slow = fakeClient(tools(call('get_price', { symbol: 'FPT' })), text('late'));
    const out = await createAgent({ client: slow, budgetMs: 100, now: () => t }).run({ messages: start, runTool: async () => { t = 200; return { status: 'served', content: 'x' }; } });
    expect(out.reasonCode).toBe('agent_timeout');
    expect(slow.calls).toHaveLength(1);
  });
  it('gives each model turn what is left of the budget (15 s by default)', async () => {
    const client = fakeClient(text('ok'));
    await createAgent({ client, now: () => 0 }).run({ messages: start, runTool: async () => ({}) });
    expect(client.calls[0].budgetMs).toBe(15000);
  });
});

describe('agent prompt and history', () => {
  it('turns earlier turns into user/assistant messages, with the answer text when the client sent it', () => {
    expect(historyMessages([{ question: 'Giá FPT?', parts: [{ intent: 'price', symbol: 'FPT', horizon: null }], answer: 'FPT đóng cửa 52.700 đ.' },
      { question: 'Dự báo?', parts: [{ intent: 'forecast', symbol: 'FPT', horizon: 't5' }] }])).toEqual([
      { role: 'user', content: 'Giá FPT?' }, { role: 'assistant', content: 'FPT đóng cửa 52.700 đ.' },
      { role: 'user', content: 'Dự báo?' }, { role: 'assistant', content: '(Đã trả lời: forecast FPT T+5)' }]);
  });
  it('states today, the page symbol, the tracked symbols and the two core rules', () => {
    const system = buildSystem({ today: { date: '2026-12-07', status: 'scheduled_session', open: true }, contextSymbol: 'FPT', symbols: ['FPT', 'HPG'] });
    expect(system).toContain('7/12/2026');
    expect(system).toContain('có phiên giao dịch');
    expect(system).toContain('Mã của trang đang xem: FPT');
    expect(system).toContain('theo dõi 2 mã: FPT, HPG');
    expect(system).toContain('CHỈ được lấy từ kết quả tool trong lượt này');
    expect(system).toContain('Không khuyến nghị mua, bán, nắm giữ một mã cụ thể');
    expect(system).toContain('súc tích 150–350 từ');
    expect(system).toContain('không nhắc tên tool');
    expect(system).toContain('không tự nhân, chia hay quy đổi');
  });
});

describe('agent: a first tool call can be required', () => {
  it('asks for tool_choice required on the first turn only', async () => {
    const client = fakeClient(tools(call('get_price', { symbol: 'FPT' })), text('ok'));
    await createAgent({ client }).run({ messages: start, runTool: async () => ({ status: 'served', content: 'x' }), mustCall: true });
    expect(client.calls.map((c) => c.toolChoice)).toEqual(['required', null]);
    const free = fakeClient(text('ok'));
    await createAgent({ client: free }).run({ messages: start, runTool: async () => ({}) });
    expect(free.calls[0].toolChoice).toBe(null);
  });
});

describe('answers stopped at max_tokens (owner, 2026-12-07: option A)', () => {
  it('caps the answer at 600 tokens (agent-v1.1)', () => expect(MAX_TOKENS).toBe(600));
  it('cuts at the last full sentence or line, never inside a number', () => {
    expect(cutToSentence('FPT đóng cửa 52.700 đ. Khối lượng 1.000.059 cp, giá trị 52')).toBe('FPT đóng cửa 52.700 đ.');
    expect(cutToSentence('**Giá FPT:**\n*   Đóng cửa: 52.700 đ\n*   Mở cửa: 52.6')).toBe('**Giá FPT:**\n*   Đóng cửa: 52.700 đ');
    expect(cutToSentence('Đa dạng hóa giúp **giảm rủi ro**. Tuy nhiên nếu')).toBe('Đa dạng hóa giúp **giảm rủi ro**.');
    expect(cutToSentence('không có dấu câu nào')).toBe('không có dấu câu nào');
  });
  it('cuts only when the model stopped for length, and says so', async () => {
    const run = (finishReason) => createAgent({ client: fakeClient({ ok: true, raw: 'Câu một. Câu hai dở', finishReason }) }).run({ messages: start, runTool: async () => ({}) });
    expect(await run('length')).toMatchObject({ ok: true, text: 'Câu một.', cut: true });
    expect(await run('stop')).toMatchObject({ ok: true, text: 'Câu một. Câu hai dở', cut: false });
  });
});

describe('agent-v1.1: a required tool call that the model skips', () => {
  const runTool = async () => ({ status: 'served', content: 'x' });
  it('keeps the forced turn short, drops its prose, nudges once, then goes on', async () => {
    const client = fakeClient(text('Giá FPT là 99.999 đ…'), tools(call('get_price', { symbol: 'FPT' })), text('FPT đóng cửa 52.700 đ.'));
    const out = await createAgent({ client }).run({ messages: start, runTool, mustCall: true });
    expect(out).toMatchObject({ ok: true, text: 'FPT đóng cửa 52.700 đ.' });
    expect(client.calls.map((c) => [c.toolChoice, c.maxTokens])).toEqual([['required', CALL_TOKENS], ['required', CALL_TOKENS], [null, MAX_TOKENS]]);
    expect(client.calls[1].messages.at(-1).role).toBe('user');
    expect(JSON.stringify(client.calls[2].messages)).not.toContain('99.999');
  });
  it('gives up after the nudge', async () => {
    const out = await createAgent({ client: fakeClient(text('a'), text('b')) }).run({ messages: start, runTool, mustCall: true });
    expect(out).toMatchObject({ ok: false, reasonCode: 'agent_no_tool' });
  });
  it('drops text written beside tool calls', async () => {
    const client = fakeClient({ ok: true, toolCalls: [call('get_price', { symbol: 'FPT' })], raw: 'FPT 99.999 đ' }, text('ok'));
    await createAgent({ client }).run({ messages: start, runTool });
    expect(client.calls[1].messages.find((m) => m.tool_calls).content).toBe('');
  });
});

describe('agent tools offered and the Trade Plan prompt (spec 2026-12-10)', () => {
  it('sends the tools it is given', async () => {
    const client = fakeClient(text('ok'));
    await createAgent({ client }).run({ messages: start, runTool: async () => ({}), tools: [{ type: 'function', function: { name: 'calculate_plan' } }] });
    expect(client.calls[0].tools.map((tool) => tool.function.name)).toEqual(['calculate_plan']);
  });
  it('adds the Trade Plan rules only when the plan tool is offered', () => {
    const today = { date: '2026-12-10', status: 'scheduled_session', open: true };
    expect(buildSystem({ today, symbols: ['FPT'], planTool: true })).toContain('calculate_plan');
    expect(buildSystem({ today, symbols: ['FPT'] })).not.toContain('calculate_plan');
  });
});

describe('call tokens for a model that reasons first (Ollama ignores reasoning_effort none, eval m05)', () => {
  it('gives a forced tool turn the tokens it is told', async () => {
    const client = fakeClient(text('ok'));
    await createAgent({ client, callTokens: 600 }).run({ messages: start, runTool: async () => ({}), mustCall: true });
    expect(client.calls[0].maxTokens).toBe(600);
  });
});
