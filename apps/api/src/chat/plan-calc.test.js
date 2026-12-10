import { describe, it, expect } from 'vitest';
import { typedNumbers, isTyped, roundToTick, calculatePlan, planDrafts, renderPlan } from './plan-calc.js';

const FPT = { symbol: 'FPT', exchange: 'HOSE', entry_price: 98_000, stop_price: 93_000, target_price: 110_000 };
const base = { capital_vnd: 120_000_000, risk_pct: 2 };

describe('typedNumbers / isTyped: every number must come from the user', () => {
  const typed = typedNumbers(['vốn 120tr, FPT vào 98, cắt lỗ 93,5, mục tiêu 110.000, rủi ro 2%']);
  it('reads Vietnamese number styles and units', () => {
    expect(typed).toEqual(expect.arrayContaining([120_000_000, 98, 93.5, 110_000, 2]));
    expect(isTyped(98_000, typed)).toBe(true); // prices typed in thousands
    expect(isTyped(93_500, typed)).toBe(true);
    expect(isTyped(120_000_000, typed)).toBe(true);
  });
  it('rejects a value the user never typed', () => {
    expect(isTyped(97_000, typed)).toBe(false);
  });
  it.each([['98.5', 98_500], ['98.500', 98_500], ['98,5', 98_500], ['98k', 98_000], ['120tr', 120_000_000], ['1,2 tỷ', 1_200_000_000], ['25 nghìn', 25_000]])(
    '"%s" grounds %d', (text, value) => {
      expect(isTyped(value, typedNumbers([text]))).toBe(true);
    });
});

describe('roundToTick', () => {
  it('uses the HOSE ticks and 100 elsewhere, in the asked direction', () => {
    expect(roundToTick(91_140, 'HOSE', 'up')).toBe(91_200);
    expect(roundToTick(9_993, 'HOSE', 'down')).toBe(9_990);
    expect(roundToTick(24_030, 'HOSE', 'up')).toBe(24_050);
    expect(roundToTick(24_030, 'HNX', 'down')).toBe(24_000);
  });
});

describe('calculatePlan: risk on total capital, the user\'s levels only', () => {
  it('sizes one leg', () => {
    const out = calculatePlan({ ...base, legs: [FPT] });
    expect(out).toMatchObject({ status: 'served', riskBudget: 2_400_000, totalCost: 39_200_000 });
    expect(out.legs[0]).toMatchObject({ symbol: 'FPT', quantity: 400, cost: 39_200_000, lossAtStop: 2_000_000, rr: 2.4, stopConverted: false });
  });
  it('turns a stop in % into a price rounded up to the tick', () => {
    const out = calculatePlan({ ...base, legs: [{ symbol: 'FPT', exchange: 'HOSE', entry_price: 98_000, stop_pct: 7 }] });
    expect(out.legs[0]).toMatchObject({ stop_price: 91_200, stopConverted: true, target_price: null, rr: null });
  });
  it('reads prices under 1.000 as thousands of đồng', () => {
    expect(calculatePlan({ ...base, legs: [{ ...FPT, entry_price: 98, stop_price: 93, target_price: 110 }] }).legs[0].quantity).toBe(400);
  });
  it('lists what is missing instead of guessing', () => {
    expect(calculatePlan({ capital_vnd: 120_000_000, legs: [FPT] })).toEqual({ status: 'missing', missing: ['risk_pct'] });
    expect(calculatePlan({ ...base, legs: [{ symbol: 'HPG', exchange: 'HOSE' }] })).toEqual({ status: 'missing', missing: ['entry_price:HPG', 'stop:HPG'] });
  });
  it('refuses a stop at or above the entry', () => {
    const out = calculatePlan({ ...base, legs: [{ ...FPT, stop_price: 98_000 }] });
    expect(out.status).toBe('invalid');
    expect(out.message).toContain('Giá cắt lỗ của FPT phải thấp hơn giá vào');
  });
  it('says when the capital does not buy one lot', () => {
    const out = calculatePlan({ capital_vnd: 5_000_000, risk_pct: 2, legs: [FPT] });
    expect(out.legs[0]).toMatchObject({ quantity: 0, note: 'chưa đủ vốn cho 1 lô 100 cổ phiếu' });
    expect(planDrafts(out, { capital_vnd: 5_000_000, risk_pct: 2 })).toEqual([]);
  });
  it('asks how to split the capital when the legs together cost more than it, never splits itself', () => {
    const tight = (symbol) => ({ symbol, exchange: 'HOSE', entry_price: 50_000, stop_price: 49_900, target_price: 60_000 });
    expect(calculatePlan({ capital_vnd: 120_000_000, risk_pct: 5, legs: [tight('FPT'), tight('HPG'), tight('MSN')] }))
      .toEqual({ status: 'missing', missing: ['capital_per_symbol'] });
  });
  it('caps a leg by the capital the user gave it', () => {
    const out = calculatePlan({ ...base, legs: [{ ...FPT, capital_vnd: 20_000_000 }] });
    expect(out.legs[0].quantity).toBe(200); // 20M / 98.000 = 204 → 200
  });
});

describe('planDrafts / renderPlan', () => {
  it('drafts only legs with a target, as the Trade Plan form needs', () => {
    const out = calculatePlan({ ...base, legs: [FPT, { symbol: 'HPG', exchange: 'HOSE', entry_price: 24_000, stop_price: 23_000 }] });
    expect(planDrafts(out, base)).toEqual([{ symbol: 'FPT', side: 'long', status: 'draft', entry_price: 98_000, stop_price: 93_000,
      target_price: 110_000, capital_vnd: 120_000_000, risk_pct: 2, quantity: 400 }]);
  });
  it('writes the numbers in Vietnamese', () => {
    const text = renderPlan(calculatePlan({ ...base, legs: [FPT] }), 120_000_000, 2);
    expect(text).toContain('2.400.000 đ');
    expect(text).toContain('400 cổ phiếu');
    expect(text).toContain('39.200.000 đ');
    expect(text).toContain('R:R 1:2,4');
  });
});
