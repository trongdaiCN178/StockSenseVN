import { describe, it, expect } from 'vitest';
import { adviceAsk, adviceLeak, fixWeekdays, ungroundedNumbers } from './guard.js';

const known = new Set(['FPT', 'HPG', 'VNM', 'SSI', 'MWG']);

describe('adviceLeak: only calls on a symbol, picks, entry points and targets', () => {
  const blocked = [
    'Bạn nên mua FPT lúc này.',
    'HPG nên nắm giữ thêm vài phiên.',
    'Mình khuyến nghị bán VNM.',
    'Mã đáng mua nhất hiện nay là SSI.',
    'Điểm mua FPT quanh 120.000 đ.',
    'Vùng vào lệnh HPG là 24.000–24.500.',
    'Giá mục tiêu của FPT là 150.000 đ.',
    'FPT sẽ lên 150.000 trong tháng tới.',
    'Mã nào nên mua: MWG.',
    'Không nên mua FPT lúc này.',
    'Mình không đưa khuyến nghị, nhưng FPT nên mua.',
    'Tín hiệu MUA với FPT.',
    'Giá mua hợp lý của MWG là 60.000.',
  ];
  const passed = [
    'Mình không đưa khuyến nghị mua/bán FPT, nhưng đây là dữ liệu phiên gần nhất.',
    'Mình không thể khuyến nghị mua hay bán HPG.',
    'Mình không khuyến nghị mua bán mã cụ thể nào.',
    'Nhà đầu tư không nên mua dồn toàn bộ vốn một lúc.',
    'Bạn nên đa dạng hóa danh mục và chỉ chịu rủi ro 1-2% vốn mỗi lệnh.',
    'Điểm vào lệnh là gì? Đó là mức giá bạn dự định mua.',
    'Giá mục tiêu là mức giá mà công ty chứng khoán kỳ vọng, không phải cam kết.',
    'Khối ngoại đang mua ròng FPT trong phiên gần nhất.',
    'Cắt lỗ là đặt trước mức giá bán khi thị trường đi ngược kỳ vọng.',
    'Phân bổ vốn cơ bản: ví dụ 60% cổ phiếu, 40% trái phiếu tùy khẩu vị rủi ro.',
    'RSI của FPT là 62,5, MA20 = 52.100.',
    'Mình khuyên bạn đọc thêm hồ sơ doanh nghiệp FPT.',
  ];
  it.each(blocked)('blocks: %s', (text) => expect(adviceLeak(text, { known })).toBe(true));
  it.each(passed)('passes: %s', (text) => expect(adviceLeak(text, { known })).toBe(false));
});

describe('adviceAsk: refuse at the door only a pure advice ask on a symbol', () => {
  it('is an advice ask with a symbol, the page symbol or "mã nào"', () => {
    expect(adviceAsk('Có nên mua FPT không?', { known })).toBe(true);
    expect(adviceAsk('fpt mua được chưa', { known })).toBe(true);
    expect(adviceAsk('có nên mua không?', { known, contextSymbol: 'HPG' })).toBe(true);
    expect(adviceAsk('Mã nào nên mua tuần này?', { known })).toBe(true);
    expect(adviceAsk('Giá mục tiêu của VNM?', { known })).toBe(true);
  });
  it('is not one for education and allocation questions without a symbol', () => {
    expect(adviceAsk('Có nên đa dạng hóa danh mục không?', { known })).toBe(false);
    expect(adviceAsk('Nên để bao nhiêu % tiền nhàn rỗi vào cổ phiếu?', { known })).toBe(false);
    expect(adviceAsk('Cách đặt cắt lỗ theo % vốn?', { known })).toBe(false);
    expect(adviceAsk('Giá mục tiêu là gì?', { known })).toBe(false);
  });
});

describe('ungroundedNumbers: strict only in fact sentences', () => {
  const sources = 'FPT (HOSE, Công nghệ) phiên 30/10/2026: đóng cửa 52.700 đ, tăng 300 đ (+0,57%). RSI(14) = 62,5; MA20 = 52.100.';
  const check = (text, question = '') => ungroundedNumbers(text, { sources, question, known });

  it('accepts numbers the tools returned, in any separator form', () => {
    expect(check('FPT đóng cửa 52.700 đ phiên 30/10/2026, tăng 0,57%.')).toEqual([]);
    expect(check('RSI của FPT là 62,5 và MA20 là 52100.')).toEqual([]);
  });
  it('flags invented figures next to a symbol, an index, a date or a VN rule', () => {
    expect(check('FPT đóng cửa 53.400 đ.')).toEqual(['53.400']);
    expect(check('VN-Index hôm nay đạt 1.800 điểm.')).toEqual(['1.800']);
    expect(check('Năm 2024 lãi suất điều hành là 4,5%.')).toEqual(['2024', '4,5']);
    expect(check('Biên độ dao động trên HOSE là 7%.')).toEqual(['7']);
    expect(check('Phí giao dịch thường khoảng 0,15%.')).toEqual(['0,15']);
    expect(check('Lô chẵn trên sàn HOSE là 100 cổ phiếu.')).toEqual(['100']);
  });
  it('lets textbook numbers through in general sentences without a symbol (owner, 2026-12-07)', () => {
    expect(check('RSI thường dùng chu kỳ 14 phiên; trên 70 là quá mua, dưới 30 là quá bán theo quy ước.')).toEqual([]);
    expect(check('Chỉ báo RSI 14/30/70 là bộ tham số phổ biến.')).toEqual([]);
    expect(check('MA20 và MA50 là trung bình 20 và 50 phiên.')).toEqual([]);
    expect(check('Lập Trade Plan gồm 5 bước.')).toEqual([]);
    expect(check('Mỗi lệnh chỉ nên chịu rủi ro 1-2% tổng vốn.')).toEqual([]);
    expect(check('Ví dụ gửi 100 triệu với lãi 6%/năm thì sau 1 năm có 106 triệu.')).toEqual([]);
  });
  it('lets counting words and numbers from the question through', () => {
    expect(check('FPT có 3 tin trong tuần này.')).toEqual([]);
    expect(check('FPT tăng +1,2% so với tham chiếu.')).toEqual(['1,2']);
    expect(check('FPT dự báo T+2 và T+5.')).toEqual([]);
    expect(check('Nếu mua FPT ở 48.000 thì giá hiện tại 52.700 cao hơn.', 'mua FPT 48.000 thì sao')).toEqual([]);
  });
  it('checks every figure of a paragraph about a symbol, even in list items that do not name it (live run, 2026-12-07)', () => {
    const made = '**Giá FPT hôm nay:**\n*   Giá đóng cửa: **43.500 đ/cp**\n*   Khối lượng giao dịch: **18.560.000 cp**';
    expect(check(made)).toEqual(['43.500', '18.560.000']);
    expect(check('*   Giá đóng cửa: **43.500 đ**')).toEqual(['43.500']);
    expect(check('Ví dụ giá đóng cửa 10.000 đ và giá mở cửa 9.800 đ.')).toEqual([]);
  });
  it('lets textbook RSI through even next to "phiên gần nhất" (live run, 2026-12-07)', () => {
    expect(check('RSI đo tốc độ biến động của giá trong 14 phiên gần nhất. Khi RSI > 70 là vùng quá mua.')).toEqual([]);
  });
  it('does not take numbers from earlier turns: only this turn\'s tools count', () => {
    expect(ungroundedNumbers('FPT đóng cửa 52.700 đ.', { sources: '', question: '', known })).toEqual(['52.700']);
  });
});

describe('fixWeekdays: the weekday next to a full date is code\'s (staging, 2026-12-07)', () => {
  it('corrects a wrong weekday and keeps the right one, the case and the separator', () => {
    expect(fixWeekdays('phiên gần nhất, tức là **Thứ Sáu, 3/12/2026**:')).toBe('phiên gần nhất, tức là **Thứ Năm, 3/12/2026**:');
    expect(fixWeekdays('hôm nay (thứ hai 7/12/2026)')).toBe('hôm nay (thứ hai 7/12/2026)');
    expect(fixWeekdays('Chủ nhật ngày 7/12/2026')).toBe('Thứ Hai ngày 7/12/2026');
    expect(fixWeekdays('Thứ 6, 6/12/2026')).toBe('Chủ nhật, 6/12/2026');
  });
  it('leaves dates without a weekday and impossible dates alone', () => {
    expect(fixWeekdays('phiên 3/12/2026')).toBe('phiên 3/12/2026');
    expect(fixWeekdays('Thứ Hai, 31/2/2026')).toBe('Thứ Hai, 31/2/2026');
  });
});

describe('ungroundedNumbers: false positives seen in the eval (2026-12-07)', () => {
  const check = (text) => ungroundedNumbers(text, { sources: '', question: '', known });
  it('does not read capitalised Vietnamese words as symbols', () => {
    expect(check('**KHÔNG** dồn vốn vào **DUY NHẤT** một mã.\nNên chia thành 5-6 mã, mỗi mã 15-20 triệu.')).toEqual([]);
  });
  it('keeps an example an example in a paragraph that lists the tracked symbols', () => {
    expect(check('Hệ thống theo dõi FPT, HPG, VNM. Ví dụ minh họa: có 100 triệu thì chia 20-30 triệu mỗi mã.')).toEqual([]);
    expect(check('Hệ thống theo dõi FPT, HPG. Ví dụ FPT đóng cửa 43.500 đ.')).toEqual(['43.500']);
  });
  it('lets the 80% band through', () => {
    expect(check('Dải giá dự báo của FPT có mức bao phủ 80%.')).toEqual([]);
  });
});

describe('ungroundedNumbers: rule words in hypotheticals and accounting terms (eval 2026-12-07)', () => {
  const check = (text) => ungroundedNumbers(text, { sources: '', question: '', known });
  it('lets hypotheticals and "lợi nhuận sau thuế" through', () => {
    expect(check('Trong khi đó, nếu không dùng margin, chỉ mất 20%.')).toEqual([]);
    expect(check('Nếu hôm nay bạn mua một mã và ngày mai nó giảm 10%, bạn sẽ làm gì?')).toEqual([]);
    expect(check('Nếu quá nhiều (trên 20-30 mã) sẽ phải trả phí giao dịch quá lớn.')).toEqual([]);
    expect(check('ROE = Lợi nhuận sau thuế / Vốn chủ sở hữu × 100%.')).toEqual([]);
  });
  it('still checks rule figures stated as facts or as examples', () => {
    expect(check('Phí giao dịch thường được tính theo % (ví dụ: 0,067% - 0,087%).')).toEqual(['0,067', '0,087']);
    expect(check('Thuế cổ tức bằng tiền là 5%.')).toEqual(['5']);
    expect(check('Nếu mua FPT ở 48.000 đ thì lỗ.')).toEqual(['48.000']);
  });
});
