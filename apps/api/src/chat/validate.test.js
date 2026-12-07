import { describe, it, expect } from 'vitest';
import { validateChatMessage } from './repository.js';

describe('chat message body', () => {
  it('accepts content with or without a page symbol', () => {
    expect(validateChatMessage({ content: '  Dự báo? ' })).toEqual({ content: 'Dự báo?', contextSymbol: null, clientMessageId: null, previousTurns: [] });
    expect(validateChatMessage({ content: 'a', context: { symbol: 'FPT' } }).contextSymbol).toBe('FPT');
  });
  it.each([null, {}, { content: '  ' }, { content: 'a'.repeat(8001) }, { content: 'a', context: 'FPT' },
    { content: 'a', context: {} }, { content: 'a', context: { symbol: 'fpt' } }, { content: 'a', context: { symbol: "F'; --" } },
    { content: 'a', context: { symbol: 'FPT', userId: 'x' } }])('rejects %j', (body) => {
    expect(() => validateChatMessage(body)).toThrow(expect.objectContaining({ statusCode: 422 }));
  });
  const turn = { question: 'Dự báo FPT T+5?', parts: [{ intent: 'forecast', symbol: 'FPT', horizon: 't5' }] };
  it('accepts up to six previous turns: question, parts and, for the agent, the answer text (owner, 2026-12-07)', () => {
    expect(validateChatMessage({ content: 'còn HPG thì sao?', previousTurns: [turn, { question: ' Giá FPT ', parts: [], answer: ' FPT đóng cửa 52.700 đ. ' }] }).previousTurns)
      .toEqual([turn, { question: 'Giá FPT', parts: [], answer: 'FPT đóng cửa 52.700 đ.' }]);
    expect(validateChatMessage({ content: 'a', previousTurns: Array(6).fill(turn) }).previousTurns).toHaveLength(6);
    expect(validateChatMessage({ content: 'a', previousTurns: [{ ...turn, answer: 'x'.repeat(1500) }] }).previousTurns[0].answer).toHaveLength(1500);
  });
  it.each([{}, Array(7).fill(turn), [{ ...turn, answer: 'x'.repeat(1501) }], [{ ...turn, answer: 5 }], [{ ...turn, reply: 'text' }], [{ ...turn, question: 'a'.repeat(501) }], [{ ...turn, question: ' ' }],
    [{ ...turn, parts: [{ intent: 'forecast', symbol: 'fpt', horizon: 't5' }] }], [{ ...turn, parts: [{ intent: 'forecast', symbol: 'FPT', horizon: 't3' }] }],
    [{ ...turn, parts: [{ intent: 'Forecast!', symbol: null, horizon: null }] }], [{ ...turn, parts: [{ intent: 'price', symbol: null, horizon: null, content: 'x' }] }]])
  ('rejects previousTurns %j', (previousTurns) => {
    expect(() => validateChatMessage({ content: 'a', previousTurns })).toThrow(expect.objectContaining({ statusCode: 422 }));
  });
});
