// Which questions the writer may answer (spec 2026-12-05-chat-writer-decisions §5.1, §5.0.1). The model's label is not
// enough: every check below is code. A refused question keeps today's route (rules, knowledge store), so a VN trading-rule
// question gets the approved text or "chưa có nội dung đã duyệt", never the model's own version.
import { resolveSymbols } from '../question.js';

// Trading-specific phrases (owner, 2026-12-05: phrases, not single words, so "phí cơ hội" and "chính sách thuế" pass).
// Matched on normalize()d text (lower case, no accents).
// "chi phí giao dịch" is a general cost; "giá sản xuất" reads as "gia san xuat" once accents are gone.
const VN_RULE_PHRASES = ['(?<!chi )phi giao dich', 'phi moi gioi', 'thue chuyen nhuong', 'thue ban chung khoan', 'thue co tuc', 'gia tran', 'gia san(?! (?:xuat|pham|luong))',
  'gia tham chieu', 'bien do', 'buoc gia', 'margin', 'ky quy', 'hose', 'hnx', 'upcom', 'vn-?index', 'vn index', 'vn30', 'lo le', 'lo chan',
  'ato', 'atc', 'khop lenh', 'phien dinh ky', 'phien lien tuc', 'room ngoai', 'gdkhq', 'khong huong quyen', 'phat hanh them',
  'thanh toan bu tru', 'uy ban chung khoan', 'ubcknn', 'so giao dich', 'san giao dich', 't\\s*\\+\\s*\\d'];
const VN_RULE = new RegExp(`(?<![a-z0-9])(?:${VN_RULE_PHRASES.join('|')})(?![a-z0-9])`);
// Asks what to do with money or where prices go: the planner may call these general (set B, 2026-12-05), so code refuses them.
const ADVICE_ASK = /(?<![a-z0-9])(?:co nen|nen (?:de|chon|mua|ban|giu|dau tu|vay|rut|chuyen|phan bo)|tot hon|loi hon|dang dau tu|trien vong|khoi sac|huong loi|hoi phuc|se (?:len|tang|giam|xuong)|(?:nam|thang|tuan) (?:toi|sau)|bao gio|thoi diem|chac chan|an toan nhat|tot nhat|phan bo|danh muc mau|neu la ban)(?![a-z0-9])/;
// Asks for a figure of now; "giá trị hiện tại" (present value) is a concept, not a live figure.
const REALTIME = /(?<![a-z0-9])(?:hom nay|hien nay|(?<!gia tri )hien tai|bay gio|luc nay|moi nhat|gan day|tuan nay|thang nay|nam nay|bao nhieu ?%|bao nhieu phan tram)(?![a-z0-9])/;

export const matchesVnRule = (norm) => VN_RULE.test(norm);

// inStore: the rules' glossary answers the question ("R:R" is not in the coverage index, the glossary reads it).
export function writerGate({ items, text, norm, known, coverage, inStore = false }) {
  if (!items.length || !items.every((item) => item.intent === 'general_question')) return { ok: false, reason: 'not_general' };
  const named = resolveSymbols({ text, contextSymbol: null, known });
  if (items.some((item) => item.symbol) || named.symbols.length || named.unknown.length) return { ok: false, reason: 'symbol' };
  // Any knowledge-store alias, approved or not, sends the question to the store.
  if (inStore || matchesVnRule(norm) || coverage.retrieve({ query: text }).hits.some((hit) => hit.matchedBy !== 'lexical')) return { ok: false, reason: 'vn_rule' };
  if (ADVICE_ASK.test(norm)) return { ok: false, reason: 'advice' };
  if (REALTIME.test(norm)) return { ok: false, reason: 'realtime' };
  return { ok: true };
}
