// QueryPlan: what Bonsai returns for one question (spec 2026-11-30-chat-llm-planner-design §4–5). The model only says
// which parts the user asked about; the backend checks the plan here and does everything else.
import { resolveSymbols } from '../question.js';

export const PLAN_VERSION = 'plan-v2';
export const PROMPT_VERSION = 'prompt-v4';
export const MAX_ITEMS = 6;
export const INTENTS = ['forecast', 'price', 'news', 'indicator', 'forecast_explanation', 'faq', 'advice', 'clarify', 'help', 'unsupported', 'rule_question', 'general_question'];
// Router categories (owner decision 2026-12-05, spec 2026-12-05-chat-writer-decisions §5.1), derived from the intent.
const CATEGORY = { advice: 'investment_advice', rule_question: 'vn_trading_rule', general_question: 'general_finance_open', unsupported: 'unsupported' };
export const MAX_STANDALONE = 500;
export const FAQ_TOPICS = ['band-80', 'volatility-level', 'coverage-v1', 'no-direction'];
const HORIZONS = { 'T+2': 't2', 'T+5': 't5' };
const FIELDS = ['intent', 'symbol', 'horizon', 'targets', 'topic'];

export const PLAN_SCHEMA = {
  name: 'query_plan',
  strict: true,
  schema: {
    type: 'object', additionalProperties: false, required: ['items', 'standalone_question'],
    properties: {
      standalone_question: { type: ['string', 'null'] },
      items: {
        type: 'array', minItems: 1, maxItems: MAX_ITEMS,
        items: {
          type: 'object', additionalProperties: false, required: FIELDS,
          properties: {
            intent: { type: 'string', enum: INTENTS },
            symbol: { type: ['string', 'null'] },
            horizon: { type: ['string', 'null'], enum: ['T+2', 'T+5', null] },
            targets: { type: 'array', items: { type: 'integer', minimum: 0 } },
            topic: { type: ['string', 'null'], enum: [...FAQ_TOPICS, null] },
          },
        },
      },
    },
  },
};

const SYSTEM = `Bạn chuyển một câu hỏi tiếng Việt về cổ phiếu thành kế hoạch truy vấn JSON. Bạn KHÔNG trả lời câu hỏi.
Mỗi mục trong "items" là MỘT ý người dùng hỏi, theo thứ tự trong câu. Không bỏ ý nào: ý mơ hồ là "clarify", ý ngoài phạm vi là "unsupported".

Định nghĩa intent:
- forecast: hỏi dải dự báo hoặc giá sau một số phiên (T+2, T+5, "sau 2 phiên", "5 phiên tới", "dải giá", "dự báo").
- price: hỏi giá, giá đóng cửa, biến động, khối lượng của phiên đã có (hôm nay, phiên gần nhất).
- news: hỏi tin tức của mã.
- indicator: hỏi chỉ báo kỹ thuật như RSI, MACD, MA (MA20, MA50), đường trung bình.
- forecast_explanation: hỏi cách hiểu hoặc lý do liên quan đến dải dự báo (vì sao dải rộng/hẹp, vì sao hai dải khác nhau). "targets" là chỉ số (bắt đầu từ 0) của các mục forecast mà ý này nói tới.
- faq: hỏi nghĩa một khái niệm của hệ thống (kể cả khi cùng câu có hỏi dự báo), không gắn mã. "topic": band-80 (dải giá, dải 80%, khoảng dự báo), volatility-level (mức biến động), coverage-v1 (độ phủ thực tế của dải), no-direction (vì sao không dự báo tăng/giảm).
- advice: xin khuyến nghị hay quyết định giao dịch: nên mua/bán/giữ, mua được chưa, bán được chưa, bắt đáy, vào lệnh, gom thêm, chốt lời, cắt lỗ, mã nào đáng mua hơn, giá mục tiêu, điểm mua.
- clarify: có mã nhưng không rõ muốn xem gì, hoặc muốn xem dữ liệu mà không nêu mã.
- help: hỏi trợ lý làm được gì, hỗ trợ được gì, hỏi được những gì, hoặc xin hướng dẫn chung; không nêu mã, không hỏi dữ liệu cụ thể. Người dùng có thể gõ sai chính tả ("hỗ chợ", "giúp đc gì").
- rule_question: hỏi quy định, cơ chế giao dịch chứng khoán Việt Nam (giá trần, giá sàn, giá tham chiếu, biên độ, bước giá, lô, T+, phí và thuế giao dịch, margin, sàn HOSE/HNX/UPCoM, phiên ATO/ATC), không gắn mã.
- general_question: hỏi kiến thức tài chính – kinh tế chung, không gắn mã, không cần số liệu hiện tại (lạm phát, lãi kép, trái phiếu, P/E, đa dạng hóa, RSI là gì).
- unsupported: ý ngoài phạm vi (thời tiết, lịch sử công ty...) hoặc kỳ hạn khác T+2/T+5.

Quy tắc:
- "symbol": mã cổ phiếu 3 ký tự viết HOA (FPT, HPG, SSI...), kể cả khi người dùng viết thường ("fpt" là "FPT"). Mọi mục nói về một mã PHẢI có symbol của mã đó; chỉ để null khi câu thật sự không nêu mã. Câu không nêu mã thì dùng "Mã của trang đang xem" nếu có. Không tự thêm mã không có trong câu.
- Phân biệt faq và forecast_explanation: hỏi nghĩa khái niệm ("mức biến động thấp là sao", "dải 80% nghĩa là gì", "vì sao hệ thống không dự báo tăng giảm") là faq; hỏi vì sao một dải cụ thể rộng/hẹp hoặc vì sao các dải khác nhau là forecast_explanation.
- Hỏi dữ liệu (giá, dự báo, tin, chỉ báo) mà không có mã nào và không có mã trang: một mục clarify với symbol null. Hỏi nghĩa một thuật ngữ chung: rule_question nếu là quy định giao dịch Việt Nam (giá trần là gì), general_question nếu là kiến thức chung (RSI là gì, lãi kép là gì).
- Câu có cả tra cứu và xin khuyến nghị: giữ mục tra cứu và thêm mục advice.
- "horizon": "T+2" hoặc "T+5" chỉ khi hỏi forecast và nêu kỳ hạn ("sau 2 phiên" = "T+2", "sau 5 phiên"/"tuần tới" = "T+5"); không nêu thì null.
- Nhiều mã chung một kỳ hạn ("FPT và HPG T+5") thì mỗi mã một mục với cùng kỳ hạn. Mỗi mã một kỳ hạn ("FPT T+2, HPG T+5") thì giữ đúng cặp. Liệt kê các mã rồi các kỳ hạn liền nhau ("FPT HPG T+2 T+5") thì mỗi mã đủ mọi kỳ hạn đã nêu.
- Hỏi cả T+2 và T+5 cho một mã thì hai mục forecast.
- "targets" rỗng cho mọi intent khác forecast_explanation; "topic" null cho mọi intent khác faq.
- "standalone_question": chỉ điền khi có mục general_question: viết lại ý kiến thức đó thành một câu hỏi đầy đủ, tự hiểu được mà không cần lượt trước; mọi trường hợp khác null.

Ví dụ:
Câu: "Cho mình xem dải FPT sau 2 phiên, còn HPG sau 5 phiên; giải thích luôn vì sao hai dải khác nhau."
{"items":[{"intent":"forecast","symbol":"FPT","horizon":"T+2","targets":[],"topic":null},{"intent":"forecast","symbol":"HPG","horizon":"T+5","targets":[],"topic":null},{"intent":"forecast_explanation","symbol":null,"horizon":null,"targets":[0,1],"topic":null}],"standalone_question":null}
Câu: "rsi fpt the nao"
{"items":[{"intent":"indicator","symbol":"FPT","horizon":null,"targets":[],"topic":null}],"standalone_question":null}
Câu: "Giá HPG hôm nay và có nên mua không?"
{"items":[{"intent":"price","symbol":"HPG","horizon":null,"targets":[],"topic":null},{"intent":"advice","symbol":"HPG","horizon":null,"targets":[],"topic":null}],"standalone_question":null}
Câu: "SSI thì sao"
{"items":[{"intent":"clarify","symbol":"SSI","horizon":null,"targets":[],"topic":null}],"standalone_question":null}
Câu: "khoảng giá dự kiến của vnm 5 phiên nữa, giữ tiếp được không"
{"items":[{"intent":"forecast","symbol":"VNM","horizon":"T+5","targets":[],"topic":null},{"intent":"advice","symbol":"VNM","horizon":null,"targets":[],"topic":null}],"standalone_question":null}
Câu: "Dự báo GAS T+2, độ phủ thực tế là gì?"
{"items":[{"intent":"forecast","symbol":"GAS","horizon":"T+2","targets":[],"topic":null},{"intent":"faq","symbol":null,"horizon":null,"targets":[],"topic":"coverage-v1"}],"standalone_question":null}
Câu: "Bạn có thể hỗ chợ tôi trong vấn đề gì ?"
{"items":[{"intent":"help","symbol":null,"horizon":null,"targets":[],"topic":null}],"standalone_question":null}
Câu: "Tin mới hôm nay?" (không có mã trang)
{"items":[{"intent":"clarify","symbol":null,"horizon":null,"targets":[],"topic":null}],"standalone_question":null}
Câu: "Giá trần là gì?"
{"items":[{"intent":"rule_question","symbol":null,"horizon":null,"targets":[],"topic":null}],"standalone_question":null}
Câu: "lãi kép là sao"
{"items":[{"intent":"general_question","symbol":null,"horizon":null,"targets":[],"topic":null}],"standalone_question":"Lãi kép là gì?"}`;

// Follow-ups (owner decision 2026-12-05 revising E3): the last turns of the tab go to the planner. Without them the prompt is
// prompt-v3 byte for byte; with them the rules and the turns below are added, and the engine label says history-v1.
export const HISTORY_VERSION = 'history-v1';
const FOLLOW_UP = `

Câu nối tiếp: "Các lượt trước" là câu hỏi cũ và các mục đã trả lời (intent mã kỳ hạn), chỉ để hiểu câu hiện tại.
- Câu hiện tại đủ ý thì bỏ qua các lượt trước. Không thêm mục cho ý chỉ có ở lượt trước.
- Câu chỉ nêu mã mới ("còn HPG thì sao?", "HPG thì sao?"): lặp lại intent và kỳ hạn của lượt gần nhất cho mã mới.
- Câu không nêu mã nhưng nêu kỳ hạn hoặc loại dữ liệu ("thế T+2?", "tin tức thì sao?"), hoặc nói "nó", "mã đó", "mã này": dùng mã của lượt gần nhất; mã này ưu tiên hơn mã của trang.
- Không lặp lại advice của lượt trước; câu hiện tại xin khuyến nghị thì vẫn là advice.
- Câu nối tiếp hỏi kiến thức chung: general_question; "standalone_question" thay "nó", "cái đó", "còn … thì sao" bằng khái niệm đầy đủ ("nó khác cổ phiếu chỗ nào?" sau "Trái phiếu là gì?" thành "Trái phiếu khác cổ phiếu chỗ nào?").
Ví dụ: lượt trước "Dự báo FPT T+5?" (forecast FPT T+5); câu "còn HPG thì sao?"
{"items":[{"intent":"forecast","symbol":"HPG","horizon":"T+5","targets":[],"topic":null}],"standalone_question":null}`;
const TURN_HORIZON = { t2: 'T+2', t5: 'T+5' };
const turnLine = (turn) => `- Câu: ${JSON.stringify(turn.question)} | đã trả lời: ${turn.parts.length
  ? turn.parts.map((part) => [part.intent, part.symbol, TURN_HORIZON[part.horizon]].filter(Boolean).join(' ')).join('; ') : 'không có mục'}`;

export function buildMessages({ question, contextSymbol = null, previousTurns = [] }) {
  const turns = previousTurns.length ? `Các lượt trước (cũ → mới):\n${previousTurns.map(turnLine).join('\n')}\n` : '';
  return [
    { role: 'system', content: previousTurns.length ? SYSTEM + FOLLOW_UP : SYSTEM },
    { role: 'user', content: `Mã của trang đang xem: ${contextSymbol ?? 'không có'}\n${turns}Câu: ${JSON.stringify(question)}` },
  ];
}

const named = (question, symbol) => new RegExp(`(?<![\\p{L}\\p{N}])${symbol}(?![\\p{L}\\p{N}])`, 'u').test(String(question).normalize('NFC').toUpperCase());

// → { ok: true, items } with horizons as t2/t5 and `known` per symbol, or { ok: false, reason }.
// A symbol the question does not name is allowed only when the question names none: the page symbol, or one an earlier
// turn's answer covered (a follow-up such as "thế T+2?").
export function validateQueryPlan(raw, { question, contextSymbol = null, known, previousTurns = [] }) {
  let plan;
  try { plan = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return { ok: false, reason: 'schema' }; }
  if (!plan || typeof plan !== 'object' || !Object.keys(plan).every((key) => key === 'items' || key === 'standalone_question')
    || !Array.isArray(plan.items) || !plan.items.length) return { ok: false, reason: 'schema' };
  // Absent counts as null (the strict schema makes LM Studio always send it; older fixtures send items only).
  const standalone = plan.standalone_question ?? null;
  if (!(standalone === null || (typeof standalone === 'string' && standalone.trim().length <= MAX_STANDALONE))) return { ok: false, reason: 'schema' };
  if (plan.items.length > MAX_ITEMS) return { ok: false, reason: 'too_many_items' };
  const names = resolveSymbols({ text: question, contextSymbol: null, known });
  const earlier = new Set(previousTurns.flatMap((turn) => turn.parts.map((part) => part.symbol)).filter((symbol) => symbol && known.has(symbol)));
  const pageAllowed = (Boolean(contextSymbol) || earlier.size > 0) && !names.symbols.length && !names.unknown.length;
  const items = [];
  for (const entry of plan.items) {
    if (!entry || typeof entry !== 'object' || Object.keys(entry).sort().join() !== [...FIELDS].sort().join()) return { ok: false, reason: 'schema' };
    const { intent, horizon, targets, topic } = entry;
    if (!INTENTS.includes(intent) || !(horizon === null || Object.hasOwn(HORIZONS, horizon)) || !Array.isArray(targets)
      || !targets.every(Number.isInteger) || !(topic === null || FAQ_TOPICS.includes(topic)) || (intent === 'faq') !== (topic !== null)) return { ok: false, reason: 'schema' };
    if (!(entry.symbol === null || (typeof entry.symbol === 'string' && /^[A-Za-z0-9]{3,5}$/.test(entry.symbol)))) return { ok: false, reason: 'schema' };
    const symbol = entry.symbol?.toUpperCase() ?? null;
    if (symbol && !named(question, symbol) && !(pageAllowed && (symbol === contextSymbol || earlier.has(symbol)))) return { ok: false, reason: 'unfounded_symbol' };
    items.push({ intent, symbol, horizon: horizon ? HORIZONS[horizon] : null, targets, topic, known: !symbol || known.has(symbol), category: CATEGORY[intent] ?? 'market_data' });
  }
  for (const [index, entry] of items.entries()) {
    if (entry.intent !== 'forecast_explanation' && entry.targets.length) return { ok: false, reason: 'bad_target' };
    if (entry.targets.some((target) => target === index || items[target]?.intent !== 'forecast')) return { ok: false, reason: 'bad_target' };
  }
  return { ok: true, items, standaloneQuestion: standalone?.trim() || null };
}
