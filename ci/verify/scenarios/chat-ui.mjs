// Scenario chat-ui (profile ui): the real web app (vite dev on 5199, proxied to the harness API) in headless Chromium
// (Playwright). An investor logs in through the login page, opens /chat, asks, and sees the fixture price on screen.
// The screenshot only supports the assertions. No Playwright trace is kept (it would hold the session cookie).
import { chromium } from 'playwright';
import { join } from 'node:path';
import { marketMock } from '../../../mocks/market.js';
import { DEMO_PASSWORD, check, db, finish, save, secret } from '../lib.mjs';

const WEB = process.env.WEB_URL;
if (!WEB) { console.error('thiếu WEB_URL: scenario cần profile ui'); process.exit(2); }
const vnd = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const day = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('vi-VN', { timeZone: 'UTC' });
const fixtureClose = marketMock.symbols.items.find((item) => item.symbol === 'FPT').closePrice;

if (process.env.VERIFY_TAMPER === 'fpt-close') {   // negative control, as in chat-rules
  await db.query("UPDATE daily_prices SET close = close + 1000 WHERE symbol = 'FPT' AND trade_date = (SELECT max(trade_date) FROM daily_prices WHERE symbol = 'FPT')");
  console.error('NEGATIVE CONTROL: đã đổi giá đóng cửa FPT trong database tạm; scenario phải FAIL');
}
const { rows: [bar] } = await db.query("SELECT to_char(trade_date, 'YYYY-MM-DD') AS date FROM daily_prices WHERE symbol = 'FPT' ORDER BY trade_date DESC LIMIT 1");

const browser = await chromium.launch();
const pageErrors = [];
try {
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => pageErrors.push(String(error.message).slice(0, 200)));

  // Not logged in: /chat shows the login form, not the chat.
  await page.goto(`${WEB}/chat`);
  const loginShown = await page.locator('#lg-e').waitFor().then(() => true, () => false);
  const chatHidden = !(await page.locator('#chat-message').isVisible());
  check('AC-UI-01', 'chưa đăng nhập: /chat hiện form đăng nhập, không hiện ô chat', loginShown && chatHidden, { expected: 'form đăng nhập', actual: { loginShown, chatHidden } });

  // Log in through the form (demo account of the throwaway database).
  await page.fill('#lg-e', 'investor@stocksense.vn');
  await page.fill('#lg-p', DEMO_PASSWORD);
  await page.click('form.login-form button[type=submit]');
  // Logging in on a protected page keeps the user there (App.jsx redirects only from /login, /register, /forgot-password).
  const composer = await page.locator('#chat-message').waitFor().then(() => true, () => false);
  secret((await context.cookies()).find((cookie) => cookie.name === 'stocksense_session')?.value);
  check('AC-UI-02', 'đăng nhập qua form ngay trên /chat → ở lại /chat, hiện ô nhập câu hỏi', composer && new URL(page.url()).pathname === '/chat',
    { expected: { path: '/chat', composer: true }, actual: { path: new URL(page.url()).pathname, composer } });

  // Ask in the chat page; the answer bubble shows the fixture price and session date.
  await page.fill('#chat-message', 'Giá FPT');
  await page.getByRole('button', { name: 'Gửi câu hỏi' }).click();
  const answer = page.locator('article.chat-message.from-assistant').filter({ hasText: 'đóng cửa' }).first();
  const text = await answer.waitFor().then(() => answer.innerText(), () => '');
  await page.screenshot({ path: join(process.env.EVIDENCE_DIR, 'chat-ui.png'), fullPage: true });
  save('answer-ui.txt', `${text}\n`);
  check('AC-UI-03', 'câu trả lời hiển thị giá fixture FPT (đ) trên trang Chat', text.includes(`đóng cửa ${vnd.format(fixtureClose)} đ`),
    { expected: `đóng cửa ${vnd.format(fixtureClose)} đ`, actual: text.match(/đóng cửa [\d.]+ đ/)?.[0] ?? (text.slice(0, 120) || 'không có câu trả lời') });
  check('AC-UI-04', 'câu trả lời hiển thị đúng phiên dữ liệu', text.includes(`phiên ${day(bar.date)}`), { expected: `phiên ${day(bar.date)}`, actual: text.match(/phiên [\d/]+/)?.[0] ?? null });
  check('AC-UI-05', 'không có lỗi JavaScript chưa bắt trên trang', pageErrors.length === 0, { expected: [], actual: pageErrors });
} finally {
  await browser.close();
}
await finish({ mode: 'fixture+browser', limits: [
  'Web chạy bằng vite dev (không phải bản build mà Caddy phục vụ ở production); Chromium headless 1248 qua Playwright 1.64.0.',
  'Dữ liệu fixture ngày 2026-10-07 (mocks/market.js); chat tuyến rules, không gọi mô hình.',
  'Ảnh chụp chat-ui.png chỉ hỗ trợ; kết luận dựa trên assertion.',
] });
