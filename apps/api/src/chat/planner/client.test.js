import { describe, it, expect } from 'vitest';
import { createPlannerClient, withFallback } from './client.js';

const reply = (content) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) });
// A fetch that answers when told to; `respectAbort: false` models a server that keeps the request after the client aborts.
function controllableFetch({ respectAbort = true } = {}) {
  const calls = [];
  const fetch = (url, init) => new Promise((resolve, reject) => {
    const call = { url, init, resolve, reject };
    calls.push(call);
    if (respectAbort) init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  return { fetch, calls };
}
const until = async (ready) => { while (!ready()) await new Promise((resolve) => setTimeout(resolve, 1)); };
const base = { baseUrl: 'http://lm:1883', model: 'prism-ml/bonsai-27b' };

describe('planner client: one structured call, no streaming, reasoning off', () => {
  it('sends the planner request', async () => {
    const { fetch, calls } = controllableFetch();
    const client = createPlannerClient({ ...base, apiKey: 'k1', fetch });
    const pending = client.plan({ question: 'Dự báo FPT T+2', contextSymbol: null });
    await until(() => calls.length === 1);
    calls[0].resolve(reply('{"items":[]}'));
    const result = await pending;
    expect(result).toMatchObject({ ok: true, raw: '{"items":[]}' });
    expect(calls[0].url).toBe('http://lm:1883/v1/chat/completions');
    const body = JSON.parse(calls[0].init.body);
    expect(body).toMatchObject({ model: 'prism-ml/bonsai-27b', stream: false, temperature: 0, reasoning_effort: 'none' });
    expect(body.response_format.type).toBe('json_schema');
    expect(body.response_format.json_schema.name).toBe('query_plan');
    expect(calls[0].init.headers.Authorization).toBe('Bearer k1');
  });
  it('reports HTTP errors and empty answers without throwing', async () => {
    for (const [answer, reason] of [[{ ok: false, status: 500, json: async () => ({}) }, 'http'], [reply(''), 'parse']]) {
      const client = createPlannerClient({ ...base, fetch: async () => answer });
      expect(await client.plan({ question: 'x' })).toMatchObject({ ok: false, reason });
    }
    const client = createPlannerClient({ ...base, fetch: async () => { throw new Error('ECONNREFUSED'); } });
    expect(await client.plan({ question: 'x' })).toMatchObject({ ok: false, reason: 'network' });
  });
});

describe('planner client: shared queue, 6-second budget including the wait', () => {
  it('counts the wait in the budget and gives up at the deadline', async () => {
    const { fetch } = controllableFetch();
    const client = createPlannerClient({ ...base, fetch, budgetMs: 60, running: 2, waiting: 5 });
    const first = client.plan({ question: 'a' });
    const second = client.plan({ question: 'b' });
    const third = await client.plan({ question: 'c' });
    expect(third).toMatchObject({ ok: false, reason: 'timeout', inferenceMs: 0 });
    expect(third.waitMs).toBeGreaterThanOrEqual(50);
    expect(await first).toMatchObject({ ok: false, reason: 'timeout' });
    expect(await second).toMatchObject({ ok: false, reason: 'timeout' });
  });
  it('never queues shadow work and refuses when the waiting line is full', async () => {
    const { fetch } = controllableFetch();
    const client = createPlannerClient({ ...base, fetch, budgetMs: 200, running: 1, waiting: 1 });
    const running = client.plan({ question: 'a' });
    expect(await client.plan({ question: 's', priority: 'shadow' })).toMatchObject({ ok: false, reason: 'busy' });
    const queued = client.plan({ question: 'b' });
    expect(await client.plan({ question: 'c' })).toMatchObject({ ok: false, reason: 'busy' });
    expect(client.stats()).toMatchObject({ running: 1, waiting: 1 });
    await Promise.all([running, queued]);
  });
  it('gives a slot back only when the request has really ended', async () => {
    const { fetch, calls } = controllableFetch({ respectAbort: false });
    const client = createPlannerClient({ ...base, fetch, budgetMs: 30, running: 1, waiting: 0 });
    expect(await client.plan({ question: 'a' })).toMatchObject({ ok: false, reason: 'timeout' });
    expect(await client.plan({ question: 's', priority: 'shadow' })).toMatchObject({ ok: false, reason: 'busy' });
    calls[0].resolve(reply('{"items":[]}')); // the late answer is dropped, the slot returns
    await new Promise((resolve) => setTimeout(resolve, 5));
    const next = client.plan({ question: 's', priority: 'shadow' });
    await until(() => calls.length === 2);
    calls[1].resolve(reply('{"items":[]}'));
    expect(await next).toMatchObject({ ok: true });
  });
});

describe('client.complete: the writer\'s calls share the planner queue', () => {
  it('waits for a slot held by a plan, sends max_tokens and no response_format', async () => {
    const { fetch, calls } = controllableFetch();
    const client = createPlannerClient({ ...base, fetch, running: 1 });
    const planned = client.plan({ question: 'Dự báo FPT T+2' });
    await until(() => calls.length === 1);
    const written = client.complete({ messages: [{ role: 'user', content: 'Lãi kép là gì?' }], maxTokens: 400 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls).toHaveLength(1);
    calls[0].resolve(reply('{"items":[]}'));
    await planned;
    await until(() => calls.length === 2);
    const body = JSON.parse(calls[1].init.body);
    expect(body.max_tokens).toBe(400);
    expect(body).not.toHaveProperty('response_format');
    expect(body.messages).toEqual([{ role: 'user', content: 'Lãi kép là gì?' }]);
    calls[1].resolve(reply('Lãi kép là…'));
    expect(await written).toMatchObject({ ok: true, raw: 'Lãi kép là…' });
  });
  it('stops at its own budget', async () => {
    const { fetch } = controllableFetch();
    const client = createPlannerClient({ ...base, fetch });
    expect(await client.complete({ messages: [], maxTokens: 10, budgetMs: 30 })).toMatchObject({ ok: false, reason: 'timeout' });
  });
});

describe('client: tool calling for the chat agent', () => {
  it('sends the tools and returns the tool calls of a turn', async () => {
    const { fetch, calls } = controllableFetch();
    const client = createPlannerClient({ ...base, fetch });
    const tools = [{ type: 'function', function: { name: 'get_price', parameters: { type: 'object', properties: {} } } }];
    const pending = client.complete({ messages: [{ role: 'user', content: 'Giá FPT?' }], tools, maxTokens: 900 });
    await until(() => calls.length === 1);
    const toolCalls = [{ id: 'c1', type: 'function', function: { name: 'get_price', arguments: '{"symbol":"FPT"}' } }];
    calls[0].resolve({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '', tool_calls: toolCalls }, finish_reason: 'tool_calls' }] }) });
    expect(await pending).toMatchObject({ ok: true, toolCalls, raw: '' });
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ tools, max_tokens: 900, reasoning_effort: 'none' });
    expect(JSON.parse(calls[0].init.body).tool_choice).toBeUndefined();
    const forced = client.complete({ messages: [], tools, toolChoice: 'required', maxTokens: 10 });
    await until(() => calls.length === 2);
    calls[1].resolve(reply('x'));
    await forced;
    expect(JSON.parse(calls[1].init.body).tool_choice).toBe('required');
  });
  it('returns the text of a turn without tool calls, and sends no tools field when none are given', async () => {
    const { fetch, calls } = controllableFetch();
    const client = createPlannerClient({ ...base, fetch });
    const pending = client.complete({ messages: [], tools: [], maxTokens: 10 });
    await until(() => calls.length === 1);
    calls[0].resolve(reply('Xin chào'));
    expect(await pending).toMatchObject({ ok: true, raw: 'Xin chào', finishReason: null });
    const plain = client.complete({ messages: [], maxTokens: 10 });
    await until(() => calls.length === 2);
    calls[1].resolve(reply('x'));
    await plain;
    expect(JSON.parse(calls[1].init.body).tools).toBeUndefined();
  });
});

describe('withFallback: LM Studio first, Ollama when it cannot be trusted', () => {
  const stub = (out) => { const calls = []; return { calls, complete: async (a) => (calls.push(a), out), plan: async (a) => (calls.push(a), out), stats: () => ({}) }; };
  const ask = (content) => ({ messages: [{ role: 'system', content: 's' }, { role: 'user', content }], budgetMs: 10 });
  const setup = (first) => { const lm = stub(first), ol = stub({ ok: true, raw: 'ollama' }); return { lm, ol, c: withFallback(lm, ol, { model: 'glm', longChars: 20 }) }; };

  it('keeps a good LM Studio answer', async () => {
    const { c, ol } = setup({ ok: true, raw: 'lm', finishReason: 'stop' });
    expect(await c.complete(ask('ngắn'))).toMatchObject({ raw: 'lm' });
    expect(ol.calls).toHaveLength(0);
  });
  it.each([[{ ok: false, reason: 'timeout' }, 'timeout'], [{ ok: false, reason: 'busy' }, 'busy'], [{ ok: true, raw: 'x', finishReason: 'length' }, 'length']])(
    'falls back when LM Studio hits a limit or fails (%j)', async (first, why) => {
      const { c, ol } = setup(first);
      expect(await c.complete(ask('ngắn'))).toMatchObject({ raw: 'ollama', model: 'glm', fallback: why });
      expect(ol.calls[0].budgetMs).toBeUndefined(); // own budget
    });
  it('sends a long question straight to Ollama', async () => {
    const { c, lm } = setup({ ok: true, raw: 'lm' });
    expect(await c.complete(ask('x'.repeat(21)))).toMatchObject({ fallback: 'long_question' });
    expect(lm.calls).toHaveLength(0);
  });
  it('asks Ollama again when the plan fails the check; shadow never leaves LM Studio', async () => {
    const { c } = setup({ ok: true, raw: 'bad plan' });
    expect(await c.plan({ question: 'q', check: (raw) => raw !== 'bad plan' })).toMatchObject({ raw: 'ollama', fallback: 'check' });
    const shadow = setup({ ok: false, reason: 'busy' });
    expect(await shadow.c.plan({ question: 'x'.repeat(30), priority: 'shadow' })).toMatchObject({ ok: false, reason: 'busy' });
    expect(shadow.ol.calls).toHaveLength(0);
  });
});
