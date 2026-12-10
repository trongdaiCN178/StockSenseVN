// Trade Plan arithmetic for the chat (spec 2026-12-10-chat-plan-calculator-design): every number comes from the user,
// the code does the sums. Approach A: nothing here chooses or adjusts a level, a risk % or a split of the capital.
import { BOARD_LOT, calculateRiskReward } from '@stocksense/core/calc';

const UNITS = [[/^(?:k|nghìn|nghin|ngàn|ngan)$/i, 1e3], [/^(?:tr|triệu|trieu)$/i, 1e6], [/^(?:tỷ|tỷ đồng|ty)$/i, 1e9]];
// "98.500" (dot + 3 digits) is thousands; "98,5" and "98.5" are decimals; an optional unit word follows.
const NUMBER = /(\d+(?:\.\d{3})+(?!\d)|\d+(?:[.,]\d+)?)\s*(k|nghìn|nghin|ngàn|ngan|tr|triệu|trieu|tỷ|ty)?(?![\p{L}\d])/giu;

export function typedNumbers(texts) {
  const out = [];
  for (const text of texts) {
    for (const m of String(text).matchAll(NUMBER)) {
      const value = /^\d+(?:\.\d{3})+$/.test(m[1]) ? Number(m[1].replace(/\./g, '')) : Number(m[1].replace(',', '.'));
      out.push(value);
      const unit = m[2] && UNITS.find(([re]) => re.test(m[2]));
      if (unit) out.push(value * unit[1]);
    }
  }
  return out;
}

// A price typed "98" means 98.000 đ, "120" with "tr" 120 million: the user's digits times a power of a thousand.
export function isTyped(value, typed) {
  return typed.some((t) => [1, 1e3, 1e6, 1e9].some((m) => Math.abs(value - t * m) <= 1e-9 * Math.max(1, Math.abs(value))));
}

export function roundToTick(price, exchange, direction) {
  const tick = exchange === 'HOSE' ? (price < 10_000 ? 10 : price < 50_000 ? 50 : 100) : 100;
  const steps = Math.round((price / tick) * 1e6) / 1e6;
  return (direction === 'up' ? Math.ceil(steps) : Math.floor(steps)) * tick;
}

// Prices under 1.000 are read as thousands of đồng (the plan form's convention, spec 2026-11-29-price-input-thousand-vnd).
const price = (value) => (value == null ? null : value < 1_000 ? value * 1_000 : value);

export function calculatePlan({ capital_vnd, risk_pct, legs = [] }) {
  const missing = [];
  if (capital_vnd == null) missing.push('capital_vnd');
  if (risk_pct == null) missing.push('risk_pct');
  if (!legs.length) missing.push('symbol');
  for (const leg of legs) {
    if (leg.entry_price == null) missing.push(`entry_price:${leg.symbol}`);
    if (leg.stop_price == null && leg.stop_pct == null) missing.push(`stop:${leg.symbol}`);
  }
  if (missing.length) return { status: 'missing', missing };
  if (!(capital_vnd > 0)) return { status: 'invalid', message: 'Số vốn phải lớn hơn 0.' };
  if (!(risk_pct > 0 && risk_pct <= 100)) return { status: 'invalid', message: 'Mức rủi ro phải lớn hơn 0 và không quá 100%.' };

  const riskBudget = capital_vnd * risk_pct / 100;
  const out = [];
  for (const leg of legs) {
    const entry = price(leg.entry_price);
    const stop = leg.stop_price != null ? price(leg.stop_price) : roundToTick(entry * (1 - leg.stop_pct / 100), leg.exchange, 'up');
    const target = leg.target_price != null ? price(leg.target_price)
      : leg.target_pct != null ? roundToTick(entry * (1 + leg.target_pct / 100), leg.exchange, 'down') : null;
    if (stop >= entry) return { status: 'invalid', message: `Giá cắt lỗ của ${leg.symbol} phải thấp hơn giá vào.` };
    if (target != null && target <= entry) return { status: 'invalid', message: `Giá mục tiêu của ${leg.symbol} phải cao hơn giá vào.` };
    const legCapital = leg.capital_vnd ?? capital_vnd;
    const quantity = Math.floor(Math.min(riskBudget / (entry - stop), legCapital / entry) / BOARD_LOT) * BOARD_LOT;
    out.push({ symbol: leg.symbol, entry_price: entry, stop_price: stop, target_price: target,
      stopConverted: leg.stop_price == null, targetConverted: leg.target_price == null && target != null,
      quantity, cost: quantity * entry, lossAtStop: quantity * (entry - stop),
      rr: target == null ? null : calculateRiskReward({ side: 'long', entry_price: entry, stop_price: stop, target_price: target }).rr_ratio,
      note: quantity === 0 ? `chưa đủ vốn cho 1 lô ${BOARD_LOT} cổ phiếu` : null });
  }
  const totalCost = out.reduce((sum, leg) => sum + leg.cost, 0);
  if (totalCost > capital_vnd) {
    if (!legs.some((leg) => leg.capital_vnd != null)) return { status: 'missing', missing: ['capital_per_symbol'] };
    return { status: 'invalid', message: 'Tổng số vốn bạn chia cho các mã vượt số vốn.' };
  }
  return { status: 'served', riskBudget, totalCost, legs: out };
}

export function planDrafts(result, { capital_vnd, risk_pct }) {
  if (result.status !== 'served') return [];
  return result.legs.filter((leg) => leg.target_price != null && leg.quantity > 0).map((leg) => ({ symbol: leg.symbol, side: 'long', status: 'draft',
    entry_price: leg.entry_price, stop_price: leg.stop_price, target_price: leg.target_price, capital_vnd, risk_pct, quantity: leg.quantity }));
}

const vnd = (value) => `${new Intl.NumberFormat('vi-VN').format(value)} đ`;
const pct = (value) => `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value)}%`;

export function renderPlan(result, capital_vnd, risk_pct) {
  const lines = [`Mức lỗ tối đa mỗi lệnh: ${vnd(result.riskBudget)} (${pct(risk_pct)} của ${vnd(capital_vnd)}).`];
  for (const leg of result.legs) {
    const converted = (on) => (on ? ' (đổi từ % bạn nêu, làm tròn theo bước giá)' : '');
    const levels = `${leg.symbol}: giá vào ${vnd(leg.entry_price)}, cắt lỗ ${vnd(leg.stop_price)} (−${pct((leg.entry_price - leg.stop_price) / leg.entry_price * 100)})${converted(leg.stopConverted)}`
      + (leg.target_price == null ? '.' : `, mục tiêu ${vnd(leg.target_price)} (+${pct((leg.target_price - leg.entry_price) / leg.entry_price * 100)})${converted(leg.targetConverted)}.`);
    const size = leg.quantity === 0 ? `${leg.symbol}: ${leg.note}.`
      : `Khối lượng tối đa: ${new Intl.NumberFormat('vi-VN').format(leg.quantity)} cổ phiếu (${vnd(leg.cost)}). Nếu chạm cắt lỗ: lỗ ${vnd(leg.lossAtStop)}.`
        + (leg.rr == null ? ' Chưa có giá mục tiêu nên chưa tính R:R.' : ` R:R 1:${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(leg.rr)}.`);
    lines.push(`${levels}\n${size}`);
  }
  lines.push(`Tổng tiền mua: ${vnd(result.totalCost)} trên số vốn ${vnd(capital_vnd)}.`);
  return lines.join('\n\n');
}
