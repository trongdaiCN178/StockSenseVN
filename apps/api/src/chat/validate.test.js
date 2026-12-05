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
  it('accepts up to four previous turns, question and parts only', () => {
    expect(validateChatMessage({ content: 'còn HPG thì sao?', previousTurns: [turn, { question: ' Giá FPT ', parts: [] }] }).previousTurns)
      .toEqual([turn, { question: 'Giá FPT', parts: [] }]);
  });
  it.each([{}, [turn, turn, turn, turn, turn], [{ ...turn, answer: 'text' }], [{ ...turn, question: 'a'.repeat(501) }], [{ ...turn, question: ' ' }],
    [{ ...turn, parts: [{ intent: 'forecast', symbol: 'fpt', horizon: 't5' }] }], [{ ...turn, parts: [{ intent: 'forecast', symbol: 'FPT', horizon: 't3' }] }],
    [{ ...turn, parts: [{ intent: 'Forecast!', symbol: null, horizon: null }] }], [{ ...turn, parts: [{ intent: 'price', symbol: null, horizon: null, content: 'x' }] }]])
  ('rejects previousTurns %j', (previousTurns) => {
    expect(() => validateChatMessage({ content: 'a', previousTurns })).toThrow(expect.objectContaining({ statusCode: 422 }));
  });
});
