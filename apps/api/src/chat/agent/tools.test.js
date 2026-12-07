import { describe, it, expect } from 'vitest';
import { broadCategory, checkArgs, ruleEntries, TOOLS } from './tools.js';

const known = new Map([['FPT', {}], ['HPG', {}], ['VNM', {}], ['SSI', {}]]);

describe('agent tools', () => {
  it('offers the five tools of the spec', () => {
    expect(TOOLS.map((tool) => tool.function.name)).toEqual(['get_price', 'get_forecast', 'get_indicators', 'get_news', 'search_knowledge']);
  });
  it('upper-cases symbols, accepts the indexes for get_price only, defaults horizons to both', () => {
    expect(checkArgs('get_price', { symbol: 'fpt' }, { known })).toEqual({ ok: true, args: { symbol: 'FPT' } });
    expect(checkArgs('get_price', { symbol: 'VN-Index' }, { known })).toEqual({ ok: true, args: { symbol: 'VNINDEX' } });
    expect(checkArgs('get_indicators', { symbol: 'VNINDEX' }, { known }).ok).toBe(false);
    expect(checkArgs('get_forecast', { symbols: ['fpt', 'HPG'] }, { known })).toEqual({ ok: true, args: { symbols: ['FPT', 'HPG'], horizons: ['t2', 't5'] } });
    expect(checkArgs('get_forecast', { symbols: ['FPT'], horizons: ['t5'] }, { known }).args.horizons).toEqual(['t5']);
  });
  it.each([
    ['get_price', { symbol: 'XYZ' }], ['get_price', {}], ['get_price', null], ['get_news', { symbol: 'FPT; DROP' }],
    ['get_forecast', { symbols: [] }], ['get_forecast', { symbols: ['FPT', 'HPG', 'VNM', 'SSI'] }], ['get_forecast', { symbols: ['FPT'], horizons: ['t3'] }],
    ['get_forecast', { symbols: ['FPT', 'ABC'] }], ['search_knowledge', { query: '' }], ['search_knowledge', { query: 'x'.repeat(301) }],
    ['search_knowledge', { query: 'a', topic: 'other' }], ['search_knowledge', { query: 'a', topic: 'company_profile' }], ['delete_all', {}],
  ])('refuses %s %j with a message for the model', (name, args) => {
    const checked = checkArgs(name, args, { known });
    expect(checked.ok).toBe(false);
    expect(typeof checked.message).toBe('string');
  });
  it('lets company profiles name symbols the board does not track', () => {
    expect(checkArgs('search_knowledge', { query: 'MCH kinh doanh gì', symbols: ['mch'], topic: 'company_profile' }, { known }).args)
      .toEqual({ query: 'MCH kinh doanh gì', symbols: ['MCH'], topic: 'company_profile' });
  });
  it('reads the category a broad question names', () => {
    expect(broadCategory('quy định giao dịch chứng khoán Việt Nam cơ bản')).toBe('policy');
    expect(broadCategory('các chỉ báo kỹ thuật cơ bản')).toBe('indicator');
    expect(broadCategory('lãi kép là gì')).toBe(null);
  });
});

describe('approved rule entries named by a question (eval 2026-12-07)', () => {
  it.each([
    ['Một lô cổ phiếu là bao nhiêu cổ?', ['board-lot']], ['Lô lẻ là gì?', ['board-lot']], ['Giá trần là gì?', ['ceiling-price', 'price-band-limit']],
    ['Cổ phiếu được tăng tối đa bao nhiêu một ngày?', ['ceiling-price', 'price-band-limit']], ['Giá nhảy mỗi lần bao nhiêu đồng?', ['tick-size']],
    ['bien do hose', ['price-band-limit']], ['Phát hành thêm thì giá tham chiếu điều chỉnh ra sao?', ['reference-price']],
    ['Cắt lỗ bao nhiêu % là hợp lý?', []], ['Phiên ATO và ATC là gì?', []], ['Sàn UPCoM giao dịch mấy giờ?', []], ['Phí giao dịch là bao nhiêu?', []],
  ])('%s → %j', (text, ids) => expect(ruleEntries(text)).toEqual(ids));
});
