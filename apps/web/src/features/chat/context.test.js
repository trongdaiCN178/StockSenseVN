import { describe, it, expect } from 'vitest';
import { contextFromSearch, previousTurns } from './context.js';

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
