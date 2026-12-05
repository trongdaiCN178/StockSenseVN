import { describe, it, expect } from 'vitest';
import { contextFromSearch, previousTurns } from './context.js';

describe('chat context from the URL', () => {
  it.each([['?symbol=FPT', 'FPT'], ['?symbol=fpt', 'FPT'], ['', null], ['?symbol=', null], ['?symbol=<x>', null], ['?symbol=TOOLONG', null]])
  ('reads %j', (search, expected) => expect(contextFromSearch(search)).toBe(expected));
});

describe('previous turns sent with a question', () => {
  const user = (content) => ({ role: 'user', content });
  const bot = (items) => ({ role: 'assistant', content: 'trả lời', items });
  it('keeps the last four question/answer pairs: the question and the answer parts, never the answer text', () => {
    const messages = [1, 2, 3, 4, 5].flatMap((n) => [user(`câu ${n}`), bot([{ itemId: 'i1', intent: 'forecast', symbol: 'FPT', horizon: 't5', status: 'served', sources: ['x'] }])]);
    const turns = previousTurns(messages);
    expect(turns.map((t) => t.question)).toEqual(['câu 2', 'câu 3', 'câu 4', 'câu 5']);
    expect(turns[0].parts).toEqual([{ intent: 'forecast', symbol: 'FPT', horizon: 't5' }]);
    expect(JSON.stringify(turns)).not.toContain('trả lời');
  });
  it('skips questions without an answer or text (sessions from before 2026-12-04) and parts that do not fit', () => {
    const turns = previousTurns([user(null), bot([]), user('Giá FPT'), bot([{ intent: 'price', symbol: 'FPT' }, { intent: 'X', symbol: null }, { intent: 'price', symbol: 'fpt' }]), user('chưa trả lời')]);
    expect(turns).toEqual([{ question: 'Giá FPT', parts: [{ intent: 'price', symbol: 'FPT', horizon: null }] }]);
    expect(previousTurns([user('a'.repeat(600)), bot()])[0].question).toHaveLength(500);
  });
});
