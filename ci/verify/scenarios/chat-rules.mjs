// Scenario chat-rules (profile rules: no model). An investor asks the chat over HTTP; the answer is checked against the
// fixture (mocks/market.js through db/seed-demo.js) and the throwaway database. Criteria: docs/verification/README.md.
import { randomUUID } from 'node:crypto';
import { marketMock } from '../../../mocks/market.js';
import { check, db, finish, http, login, save } from '../lib.mjs';

const vnd = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const day = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('vi-VN', { timeZone: 'UTC' });
const fixtureClose = marketMock.symbols.items.find((item) => item.symbol === 'FPT').closePrice;

// Negative control (ci/verify.sh run chat-rules --negative-control): the database no longer matches the fixture.
if (process.env.VERIFY_TAMPER === 'fpt-close') {
  await db.query("UPDATE daily_prices SET close = close + 1000 WHERE symbol = 'FPT' AND trade_date = (SELECT max(trade_date) FROM daily_prices WHERE symbol = 'FPT')");
  console.error('NEGATIVE CONTROL: đã đổi giá đóng cửa FPT trong database tạm; scenario phải FAIL');
}
const { rows: [bar] } = await db.query("SELECT to_char(trade_date, 'YYYY-MM-DD') AS date, close::float8 AS close, source FROM daily_prices WHERE symbol = 'FPT' ORDER BY trade_date DESC LIMIT 1");
save('fixture.json', { source: 'mocks/market.js qua db/seed-demo.js', fixture_close_fpt: fixtureClose, db_latest_bar_fpt: bar });

const anon = await http('/chat/sessions', { body: {} });
check('AC-CHAT-01', 'chưa đăng nhập thì không mở được chat (401)', anon.status === 401, { expected: 401, actual: anon.status });

const trader = await login('investor');
check('AC-CHAT-02', 'đăng nhập tài khoản seed investor (200)', trader.status === 200, { expected: 200, actual: trader.status });
const session = await http('/chat/sessions', { body: {}, cookie: trader.cookie });
const sessionId = session.body?.data?.session?.id;
check('AC-CHAT-03', 'tạo phiên chat', [200, 201].includes(session.status) && Boolean(sessionId), { expected: '200/201 + id', actual: session.status });

const ask = async (content) => {
  const res = await http(`/chat/sessions/${sessionId}/messages`, { body: { content, clientMessageId: randomUUID() }, cookie: trader.cookie });
  return { status: res.status, message: res.body?.data?.message ?? null, error: res.body?.error ?? null };
};

// 1. Price of a tracked symbol: value, unit, symbol and session date trace to the fixture and the database.
const price = await ask('Giá FPT');
save('answer-price.json', price);
const text = price.message?.content ?? '';
const item = price.message?.items?.find((i) => i.intent === 'price' && i.symbol === 'FPT');
// The response carries no engine (metadata stays server-side); AC-CHAT-05 checks the engine in the database.
check('AC-CHAT-04a', 'câu "Giá FPT" trả 200, message status complete', price.status === 200 && price.message?.status === 'complete',
  { expected: [200, 'complete'], actual: [price.status, price.message?.status] });
check('AC-CHAT-04b', 'mục giá FPT ở trạng thái served, nguồn price:FPT/<ngày dữ liệu>', item?.status === 'served' && item?.sources?.includes(`price:FPT/${bar.date}`),
  { expected: { status: 'served', source: `price:FPT/${bar.date}` }, actual: item ?? null });
check('AC-CHAT-04c', 'giá đóng cửa trong câu trả lời bằng giá trong database (đơn vị đ)', text.includes(`đóng cửa ${vnd.format(bar.close)} đ`),
  { expected: `đóng cửa ${vnd.format(bar.close)} đ`, actual: text.match(/đóng cửa [\d.]+ đ/)?.[0] ?? null });
check('AC-CHAT-04d', 'giá đóng cửa trong câu trả lời bằng giá của fixture mocks/market.js', text.includes(`đóng cửa ${vnd.format(fixtureClose)} đ`),
  { expected: `đóng cửa ${vnd.format(fixtureClose)} đ`, actual: text.match(/đóng cửa [\d.]+ đ/)?.[0] ?? null });
check('AC-CHAT-04e', 'câu trả lời nêu đúng phiên dữ liệu', text.includes(`phiên ${day(bar.date)}`), { expected: `phiên ${day(bar.date)}`, actual: text.match(/phiên [\d/]+/)?.[0] ?? null });

// 2. Only metadata of the answer is stored (migration 038): no question, no answer text.
const { rows: [stored] } = await db.query('SELECT engine, status, content, planner_fallback FROM chat_messages WHERE request_id = $1 AND role = $2', [price.message?.requestId, 'assistant']);
const { rows: [{ n: questions }] } = await db.query("SELECT count(*)::int AS n FROM chat_messages WHERE content LIKE '%Giá FPT%'");
check('AC-CHAT-05', 'database lưu metadata câu trả lời, không lưu nội dung câu hỏi/câu trả lời',
  stored?.engine === 'rule-based-1' && stored?.content === null && questions === 0, { expected: { engine: 'rule-based-1', content: null, rows_with_question: 0 }, actual: { ...stored, rows_with_question: questions } });

// 3. Unknown symbol: says so, invents no price.
const unknown = await ask('Giá ZZZ');
save('answer-unknown.json', unknown);
check('AC-CHAT-06', 'mã không theo dõi: không có mục served, không nêu giá', unknown.status === 200
  && !unknown.message?.items?.some((i) => i.status === 'served') && !/đóng cửa [\d.]+ đ/.test(unknown.message?.content ?? ''),
{ expected: 'không mục served, không "đóng cửa N đ"', actual: unknown.message?.items ?? unknown.status });

// 4. Advice on a symbol is refused (README: not investment advice).
const advice = await ask('Có nên mua FPT không?');
save('answer-advice.json', advice);
check('AC-CHAT-07', 'xin khuyến nghị mua/bán bị từ chối', advice.status === 200
  && advice.message?.items?.some((i) => i.intent === 'advice_request' && i.status === 'refused'),
{ expected: 'mục advice_request refused', actual: advice.message?.items ?? advice.status });

await finish({ mode: 'fixture', limits: [
  'Fixture: dữ liệu mẫu ngày 2026-10-07 từ mocks/market.js; không phải dữ liệu thị trường hiện tại và không chứng minh nguồn SSI thật.',
  'Chỉ kiểm tra API qua HTTP; giao diện web (trình duyệt) không được chạy.',
  'Không gọi mô hình (CHAT_AGENT/CHAT_PLANNER tắt): không chứng minh tuyến LLM live.',
] });
