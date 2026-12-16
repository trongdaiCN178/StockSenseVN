import { describe, it, expect } from 'vitest';
import { contextFromSearch, draftPlans, draftSaver, previousTurns, sourceCitations } from './context.js';

describe('chat context from the URL', () => {
  it.each([['?symbol=FPT', 'FPT'], ['?symbol=fpt', 'FPT'], ['', null], ['?symbol=', null], ['?symbol=<x>', null], ['?symbol=TOOLONG', null]])
  ('reads %j', (search, expected) => expect(contextFromSearch(search)).toBe(expected));
});

describe('previous turns sent with a question', () => {
  const user = (content) => ({ role: 'user', content });
  const bot = (items) => ({ role: 'assistant', content: 'trả lời', items });
  it('keeps the last six question/answer pairs: the question, the answer parts and the answer text cut to 1500 characters', () => {
    const messages = [1, 2, 3, 4, 5, 6, 7].flatMap((n) => [user(`câu ${n}`), bot([{ itemId: 'i1', intent: 'forecast', symbol: 'FPT', horizon: 't5', status: 'served', sources: ['x'] }])]);
    const turns = previousTurns(messages);
    expect(turns.map((t) => t.question)).toEqual(['câu 2', 'câu 3', 'câu 4', 'câu 5', 'câu 6', 'câu 7']);
    expect(turns[0]).toEqual({ question: 'câu 2', parts: [{ intent: 'forecast', symbol: 'FPT', horizon: 't5' }], answer: 'trả lời' });
    expect(previousTurns([user('a'), { role: 'assistant', content: 'b'.repeat(2000), items: [] }])[0].answer).toHaveLength(1500);
  });
  it('skips questions without an answer or text (sessions from before 2026-12-04) and parts that do not fit', () => {
    const turns = previousTurns([user(null), bot([]), user('Giá FPT'), bot([{ intent: 'price', symbol: 'FPT' }, { intent: 'X', symbol: null }, { intent: 'price', symbol: 'fpt' }]), user('chưa trả lời')]);
    expect(turns).toEqual([{ question: 'Giá FPT', parts: [{ intent: 'price', symbol: 'FPT', horizon: null }], answer: 'trả lời' }]);
    expect(previousTurns([user('a'.repeat(600)), bot()])[0].question).toHaveLength(500);
  });
});

describe('Trade Plan draft card (spec 2026-12-10)', () => {
  const plan = (symbol) => ({ symbol, side: 'long', status: 'draft', entry_price: 98000, stop_price: 93000, target_price: 110000, capital_vnd: 120000000, risk_pct: 2, quantity: 400 });
  const citations = [{ type: 'plan_draft', label: 'Lưu Trade Plan nháp', path: '/plans', plans: [plan('FPT')] }, { type: 'symbol', label: 'FPT', path: '/symbols/FPT' }];
  it('splits the draft card from the sources', () => {
    expect(draftPlans(citations)).toEqual([plan('FPT')]);
    expect(sourceCitations(citations)).toEqual([citations[1]]);
    expect(draftPlans(undefined)).toEqual([]);
  });
  it('never sends the draft card back with the next question', () => {
    const turns = previousTurns([{ role: 'user', content: 'lập plan' }, { role: 'assistant', content: 'kết quả', items: [], citations }]);
    expect(JSON.stringify(turns)).not.toContain('plan_draft');
  });
  it('saves each plan once, even on a double click', async () => {
    const created = [];
    const save = draftSaver(async (p) => { created.push(p.symbol); await new Promise((r) => setTimeout(r, 5)); });
    const [first, second] = await Promise.all([save('m1', [plan('FPT'), plan('HPG')]), save('m1', [plan('FPT'), plan('HPG')])]);
    expect(created).toEqual(['FPT', 'HPG']);
    expect(first).toEqual({ done: [0, 1], error: null });
    expect(second).toBeNull();
  });
  it('keeps what was saved when one fails, and a retry saves only the rest', async () => {
    const created = [];
    let fail = true;
    const save = draftSaver(async (p) => { if (p.symbol === 'HPG' && fail) throw new Error('Giá mục tiêu không hợp lệ.'); created.push(p.symbol); });
    expect(await save('m1', [plan('FPT'), plan('HPG')])).toEqual({ done: [0], error: 'Giá mục tiêu không hợp lệ.' });
    fail = false;
    expect(await save('m1', [plan('FPT'), plan('HPG')], [0])).toEqual({ done: [0, 1], error: null });
    expect(created).toEqual(['FPT', 'HPG']);
  });
});
