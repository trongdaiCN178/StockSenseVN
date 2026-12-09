import { describe, it, expect } from 'vitest';
import { PLAN_SCHEMA, buildMessages, validateQueryPlan } from './plan.js';

const known = new Set(['FPT', 'HPG', 'GAS', 'SSI', 'MWG', 'HUT']);
const item = (intent, symbol = null, horizon = null, extra = {}) => ({ intent, symbol, horizon, targets: [], topic: null, ...extra });
const check = (items, question, contextSymbol = null) => validateQueryPlan(JSON.stringify({ items }), { question, contextSymbol, known });
const REGRESSION = 'Cho mình xem dải FPT sau 2 phiên, còn HPG sau 5 phiên; giải thích luôn vì sao hai dải khác nhau.';

describe('validateQueryPlan: the backend checks every plan before it runs', () => {
  it('accepts the first regression case: two forecasts and an explanation pointing at both', () => {
    const result = check([item('forecast', 'FPT', 'T+2'), item('forecast', 'HPG', 'T+5'), item('forecast_explanation', null, null, { targets: [0, 1] })], REGRESSION);
    expect(result.ok).toBe(true);
    expect(result.items).toEqual([
      { intent: 'forecast', symbol: 'FPT', horizon: 't2', targets: [], topic: null, known: true, category: 'market_data' },
      { intent: 'forecast', symbol: 'HPG', horizon: 't5', targets: [], topic: null, known: true, category: 'market_data' },
      { intent: 'forecast_explanation', symbol: null, horizon: null, targets: [0, 1], topic: null, known: true, category: 'market_data' },
    ]);
  });
  it('rejects a symbol the question does not name (the model must not add symbols)', () => {
    expect(check([item('forecast', 'VCB', 'T+2')], 'Dự báo FPT T+2')).toEqual({ ok: false, reason: 'unfounded_symbol' });
  });
  it('accepts a lower-case symbol written in the question', () => {
    expect(check([item('price', 'FPT')], 'gia fpt hom nay').ok).toBe(true);
    expect(check([item('price', 'fpt')], 'gia fpt hom nay').items[0].symbol).toBe('FPT');
  });
  it('uses the page symbol only when the question names none', () => {
    expect(check([item('forecast', 'FPT', 'T+5')], 'Dự báo T+5?', 'FPT').ok).toBe(true);
    expect(check([item('forecast', 'FPT', 'T+5')], 'Dự báo HPG T+5?', 'FPT')).toEqual({ ok: false, reason: 'unfounded_symbol' });
  });
  it('marks a named symbol that is not tracked', () => {
    expect(check([item('price', 'XYZ')], 'Giá XYZ').items[0]).toMatchObject({ symbol: 'XYZ', known: false });
  });
  it('rejects targets that do not point at a forecast of the same plan', () => {
    expect(check([item('price', 'FPT'), item('forecast_explanation', null, null, { targets: [0] })], 'Giá FPT, giải thích')).toEqual({ ok: false, reason: 'bad_target' });
    expect(check([item('forecast_explanation', null, null, { targets: [3] })], 'giải thích dải')).toEqual({ ok: false, reason: 'bad_target' });
    expect(check([item('forecast', 'FPT', 'T+2', { targets: [0] })], 'FPT T+2')).toEqual({ ok: false, reason: 'bad_target' });
  });
  it('rejects anything outside the contract', () => {
    expect(validateQueryPlan('not json', { question: 'x', known })).toEqual({ ok: false, reason: 'schema' });
    expect(check([{ ...item('forecast', 'FPT', 'T+2'), sql: 'select 1' }], 'FPT T+2')).toEqual({ ok: false, reason: 'schema' });
    expect(check([item('buy', 'FPT')], 'FPT')).toEqual({ ok: false, reason: 'schema' });
    expect(check([item('forecast', 'FPT', 'T+3')], 'FPT T+3')).toEqual({ ok: false, reason: 'schema' });
    expect(check([item('faq')], 'dải giá là gì')).toEqual({ ok: false, reason: 'schema' });
    expect(check([], 'FPT')).toEqual({ ok: false, reason: 'schema' });
    expect(validateQueryPlan(JSON.stringify({ items: [item('price', 'FPT')], note: 'x' }), { question: 'Giá FPT', known })).toEqual({ ok: false, reason: 'schema' });
  });
  it('caps the number of items', () => {
    expect(check(Array.from({ length: 7 }, () => item('price', 'FPT')), 'Giá FPT')).toEqual({ ok: false, reason: 'too_many_items' });
  });
});

describe('prompt and schema', () => {
  it('sends the intent definitions and only the question and page symbol', () => {
    const messages = buildMessages({ question: REGRESSION, contextSymbol: 'FPT' });
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toContain('forecast: hỏi dải dự báo hoặc giá sau một số phiên');
    expect(messages[0].content).toContain('indicator: hỏi chỉ báo kỹ thuật như RSI, MACD, MA');
    expect(messages[0].content).toContain('forecast_explanation: hỏi cách hiểu hoặc lý do liên quan đến dải dự báo');
    expect(messages[1].content).toContain(REGRESSION);
    expect(messages[1].content).toContain('FPT');
  });
  it('is a strict schema with every field required', () => {
    const entry = PLAN_SCHEMA.schema.properties.items.items;
    expect(PLAN_SCHEMA.strict).toBe(true);
    expect(entry.additionalProperties).toBe(false);
    expect(entry.required.sort()).toEqual(['horizon', 'intent', 'symbol', 'targets', 'topic']);
  });
});

describe('follow-ups: the last turns of the tab (owner decision 2026-12-05)', () => {
  const turns = [{ question: 'Dự báo FPT T+5?', parts: [{ intent: 'forecast', symbol: 'FPT', horizon: 't5' }, { intent: 'advice_request', symbol: null, horizon: null }] }];
  const withTurns = (items, question, previousTurns = turns, contextSymbol = null) => validateQueryPlan(JSON.stringify({ items }), { question, contextSymbol, known, previousTurns });
  it('without turns the prompt is prompt-v3 unchanged', () => {
    const [system, user] = buildMessages({ question: 'Dự báo FPT T+5?', contextSymbol: 'FPT' });
    expect(system.content).not.toContain('Câu nối tiếp');
    expect(user.content).toBe('Mã của trang đang xem: FPT\nCâu: "Dự báo FPT T+5?"');
    expect(buildMessages({ question: 'x', previousTurns: [] })).toEqual(buildMessages({ question: 'x' }));
  });
  it('with turns the prompt carries the follow-up rules and one line per turn: the question and the parts answered', () => {
    const [system, user] = buildMessages({ question: 'còn HPG thì sao?', previousTurns: turns });
    expect(system.content).toContain('Câu nối tiếp');
    expect(user.content).toBe('Mã của trang đang xem: không có\nCác lượt trước (cũ → mới):\n- Câu: "Dự báo FPT T+5?" | đã trả lời: forecast FPT T+5; advice_request\nCâu: "còn HPG thì sao?"');
  });
  it('a symbol of an earlier answer is allowed only when the question names none', () => {
    expect(withTurns([item('forecast', 'FPT', 'T+2')], 'thế T+2?').ok).toBe(true);
    expect(withTurns([item('forecast', 'FPT', 'T+2')], 'thế T+2?', [])).toEqual({ ok: false, reason: 'unfounded_symbol' });
    expect(withTurns([item('forecast', 'FPT', 'T+5')], 'còn HPG thì sao?')).toEqual({ ok: false, reason: 'unfounded_symbol' });
    expect(withTurns([item('forecast', 'HPG', 'T+5')], 'còn HPG thì sao?').ok).toBe(true);
    expect(withTurns([item('forecast', 'GAS', 'T+5')], 'thế T+2?')).toEqual({ ok: false, reason: 'unfounded_symbol' });
  });
});

describe('plan-v2: rule and general questions, standalone_question for the writer', () => {
  const v2 = (items, standalone, question) => validateQueryPlan(JSON.stringify({ items, standalone_question: standalone }), { question, known });
  it('labels each part with its router category', () => {
    const result = v2([item('general_question'), item('rule_question'), item('advice', 'FPT'), item('price', 'FPT'), item('unsupported')], 'Lãi kép là gì?', 'Lãi kép, giá trần, có nên mua FPT, giá FPT, thời tiết');
    expect(result.items.map((i) => i.category)).toEqual(['general_finance_open', 'vn_trading_rule', 'investment_advice', 'market_data', 'unsupported']);
    expect(result.standaloneQuestion).toBe('Lãi kép là gì?');
  });
  it('takes standalone_question as null when absent or blank, and rejects one past 500 characters', () => {
    expect(check([item('general_question')], 'Lãi kép là gì?').standaloneQuestion).toBeNull();
    expect(v2([item('general_question')], '  ', 'Lãi kép là gì?').standaloneQuestion).toBeNull();
    expect(v2([item('general_question')], 'x'.repeat(501), 'Lãi kép là gì?')).toEqual({ ok: false, reason: 'schema' });
    expect(v2([item('general_question')], 7, 'Lãi kép là gì?')).toEqual({ ok: false, reason: 'schema' });
  });
  it('asks the model for both new intents and the standalone question', () => {
    const system = buildMessages({ question: 'x' })[0].content;
    for (const word of ['rule_question', 'general_question', 'standalone_question']) expect(system).toContain(word);
    expect(PLAN_SCHEMA.schema.required).toEqual(['items', 'standalone_question']);
  });
});
