// LM Studio client for the query planner (spec 2026-11-30-chat-llm-planner-design §7): one POST to /v1/chat/completions
// with structured output, no streaming, reasoning off. A shared queue (2 running, 5 waiting) and a budget that counts the
// wait: past it the API stops waiting and drops the late answer. A slot comes back only when the HTTP request has ended;
// shortcut: an ended request is not proof LM Studio stopped generating; check `lms log stream` under load (Phase 3).
import { PLAN_SCHEMA, buildMessages } from './plan.js';

export function createPlannerClient({ baseUrl, model, apiKey = null, fetch = globalThis.fetch, budgetMs = 6000, running = 2, waiting = 5,
  now = () => performance.now() }) {
  let active = 0;
  const line = [];
  const release = () => {
    active -= 1;
    const next = line.shift();
    if (next) { active += 1; next.grant(); }
  };
  // true: got a slot; 'busy': none free and not allowed to wait; 'timeout': waited until the deadline.
  const acquire = (priority, deadline) => {
    if (active < running) { active += 1; return Promise.resolve(true); }
    if (priority === 'shadow' || line.length >= waiting) return Promise.resolve('busy');
    return new Promise((resolve) => {
      const waiter = { grant: () => { clearTimeout(timer); resolve(true); } };
      const timer = setTimeout(() => { line.splice(line.indexOf(waiter), 1); resolve('timeout'); }, Math.max(0, deadline - now()));
      line.push(waiter);
    });
  };

  // One call on the shared queue: the planner's plan, the writer's draft and the agent's turns all go through here. With
  // `tools`, a turn that calls tools comes back as { ok, toolCalls, raw } (raw: any text beside the calls).
  async function complete({ messages, responseFormat = null, tools = null, toolChoice = null, maxTokens, budgetMs: ownBudgetMs = budgetMs, priority = 'primary' }) {
    const start = now();
    const deadline = start + ownBudgetMs;
    const slot = await acquire(priority, deadline);
    const waitMs = now() - start;
    if (slot !== true) return { ok: false, reason: slot, waitMs, inferenceMs: 0 };
    const controller = new AbortController();
    const inferenceStart = now();
    const request = Promise.resolve().then(() => fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, messages, stream: false, temperature: 0, max_tokens: maxTokens, reasoning_effort: 'none',
        ...(responseFormat ? { response_format: responseFormat } : {}), ...(tools ? { tools } : {}), ...(tools && toolChoice ? { tool_choice: toolChoice } : {}) }),
      signal: controller.signal,
    })).then(async (response) => {
      if (!response.ok) return { ok: false, reason: 'http' };
      const body = await response.json().catch(() => null);
      const message = body?.choices?.[0]?.message;
      const raw = message?.content;
      if (tools && Array.isArray(message?.tool_calls) && message.tool_calls.length) return { ok: true, toolCalls: message.tool_calls, raw: typeof raw === 'string' ? raw : '' };
      return typeof raw === 'string' && raw.trim() ? { ok: true, raw, finishReason: body.choices[0].finish_reason ?? null } : { ok: false, reason: 'parse' };
    }, (error) => ({ ok: false, reason: error?.name === 'AbortError' ? 'timeout' : 'network' }));
    request.finally(release);
    let timer;
    const expired = new Promise((resolve) => {
      timer = setTimeout(() => { controller.abort(); resolve({ ok: false, reason: 'timeout' }); }, Math.max(0, deadline - now()));
    });
    const outcome = await Promise.race([request, expired]);
    clearTimeout(timer);
    return { ...outcome, waitMs, inferenceMs: now() - inferenceStart };
  }

  const plan = ({ question, contextSymbol = null, previousTurns = [], priority = 'primary' }) => complete({
    messages: buildMessages({ question, contextSymbol, previousTurns }), maxTokens: 600, priority,
    responseFormat: { type: 'json_schema', json_schema: PLAN_SCHEMA } });

  return { plan, complete, stats: () => ({ running: active, waiting: line.length }) };
}

// LM Studio first, Ollama Cloud (an OpenAI-compatible client at https://ollama.com) when LM Studio cannot be trusted with the
// question: it is longer than `longChars` (sent straight to the fallback), the call hit a limit (timeout, no free slot,
// max_tokens) or failed (http, network, parse), or the planner's `check` refused the plan. The fallback gets its own budget.
// ponytail: shadow scoring never goes to the cloud; the agent's code checks after its run do not retry on the fallback.
export function withFallback(primary, fallback, { model, longChars = 500, onFallback = () => {} }) {
  const lastUser = (messages) => messages.findLast((message) => message.role === 'user')?.content;
  async function route(call, { budgetMs, ...args }, text, check = null) {
    const own = budgetMs === undefined ? args : { ...args, budgetMs };
    if (args.priority === 'shadow') return primary[call](own);
    let why = typeof text === 'string' && text.length > longChars ? 'long_question' : null;
    if (!why) {
      const first = await primary[call](own);
      why = !first.ok ? first.reason : first.finishReason === 'length' ? 'length' : check && !first.toolCalls && !check(first.raw) ? 'check' : null;
      if (!why) return first;
    }
    onFallback(why);
    return { ...await fallback[call](args), model, fallback: why };
  }
  return {
    complete: (args) => route('complete', args, lastUser(args.messages)),
    plan: ({ check, ...args }) => route('plan', args, args.question, check),
    stats: primary.stats,
  };
}
