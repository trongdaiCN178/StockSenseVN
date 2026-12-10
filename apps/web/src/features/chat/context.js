// The symbol of the page the chat was opened from: /chat?symbol=FPT.
export function contextFromSearch(search) {
  const value = new URLSearchParams(search).get('symbol')?.trim().toUpperCase();
  return value && /^[A-Z0-9]{3,5}$/.test(value) ? value : null;
}

// The last turns of this tab's conversation, sent with a question so the planner or the agent can read a follow-up ("còn
// HPG thì sao?"): each question, the parts its answer covered and the answer text cut to ANSWER_CHARS; the server checks
// the same shape (validatePreviousTurns), keeps nothing and logs nothing. Parts that do not fit are left out.
export const PREVIOUS_TURNS = 6;
export const ANSWER_CHARS = 1500;
const PART = (part) => typeof part?.intent === 'string' && /^[a-z_]{1,40}$/.test(part.intent)
  && (part.symbol == null || /^[A-Z0-9]{3,5}$/.test(part.symbol)) && [undefined, null, 't2', 't5'].includes(part.horizon);
export function previousTurns(messages) {
  const turns = [];
  messages.forEach((message, i) => {
    const reply = messages[i + 1];
    const question = typeof message.content === 'string' ? message.content.trim().slice(0, 500).trim() : '';
    if (message.role !== 'user' || !question || reply?.role !== 'assistant') return;
    const answer = typeof reply.content === 'string' ? reply.content.trim().slice(0, ANSWER_CHARS).trim() : '';
    turns.push({ question, parts: (reply.items ?? []).filter(PART).slice(0, 8).map((part) => ({ intent: part.intent, symbol: part.symbol ?? null, horizon: part.horizon ?? null })),
      ...(answer ? { answer } : {}) });
  });
  return turns.slice(-PREVIOUS_TURNS);
}

// Trade Plan draft card (spec 2026-12-10-chat-plan-calculator-design §5.4): the server puts the calculated plans in a
// plan_draft citation; it is shown as a save card, not as a source.
export const draftPlans = (citations) => (citations ?? []).filter((c) => c.type === 'plan_draft').flatMap((c) => c.plans ?? []);
export const sourceCitations = (citations) => (citations ?? []).filter((c) => c.type !== 'plan_draft');

// Saves the plans in order with `create`; a second click on the same card while saving does nothing (returns null).
// → { done: indexes saved so far, error: the first failure's message or null }; pass `done` back to retry the rest.
export function draftSaver(create) {
  const busy = new Set();
  return async function save(key, plans, done = []) {
    if (busy.has(key)) return null;
    busy.add(key);
    let saved = [...done];
    try {
      for (const [index, plan] of plans.entries()) {
        if (saved.includes(index)) continue;
        await create(plan);
        saved = [...saved, index];
      }
      return { done: saved, error: null };
    } catch (error) {
      return { done: saved, error: error?.message || 'Chưa lưu được kế hoạch.' };
    } finally { busy.delete(key); }
  };
}
