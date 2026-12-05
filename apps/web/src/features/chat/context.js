// The symbol of the page the chat was opened from: /chat?symbol=FPT.
export function contextFromSearch(search) {
  const value = new URLSearchParams(search).get('symbol')?.trim().toUpperCase();
  return value && /^[A-Z0-9]{3,5}$/.test(value) ? value : null;
}

// The last turns of this tab's conversation, sent with a question so the planner can read a follow-up ("còn HPG thì sao?").
// Only each question and the parts its answer covered; the server checks the same shape (validatePreviousTurns), keeps
// nothing and logs nothing. Parts that do not fit the shape are left out rather than fail the question.
export const PREVIOUS_TURNS = 4;
const PART = (part) => typeof part?.intent === 'string' && /^[a-z_]{1,40}$/.test(part.intent)
  && (part.symbol == null || /^[A-Z0-9]{3,5}$/.test(part.symbol)) && [undefined, null, 't2', 't5'].includes(part.horizon);
export function previousTurns(messages) {
  const turns = [];
  messages.forEach((message, i) => {
    const reply = messages[i + 1];
    const question = typeof message.content === 'string' ? message.content.trim().slice(0, 500).trim() : '';
    if (message.role !== 'user' || !question || reply?.role !== 'assistant') return;
    turns.push({ question, parts: (reply.items ?? []).filter(PART).slice(0, 8).map((part) => ({ intent: part.intent, symbol: part.symbol ?? null, horizon: part.horizon ?? null })) });
  });
  return turns.slice(-PREVIOUS_TURNS);
}
