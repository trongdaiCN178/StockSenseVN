// Text helpers shared by the assistant and the writer (moved out of assistant.js so writer/ can import them without a cycle).

// Lowercase without Vietnamese diacritics, so "giá" and "gia" match the same patterns.
export function normalize(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').replace(/\btradeplan\b/g, 'trade plan').trim();
}

// FR-M12-04: phrases an answer must never contain.
const OUTPUT_BLOCKLIST = [/\b(MUA|BÁN)\b/g, /\bnên (mua|bán)\b/gi, /khuyến nghị (mua|bán)/gi, /giá mục tiêu (của|cho) [A-Z0-9]{3}/gi];
// A blocked phrase inside the same clause as a denial of it ("không phải bảng xếp hạng nên mua", "không đưa khuyến nghị
// mua/bán") explains what the system does not do. "không nên mua" is advice and stays blocked; a comma or "nhưng / mà /
// song / tuy nhiên" ends the denial ("Đây không phải lời khuyên, bạn nên mua FPT" is blocked).
const DENIAL = /(không phải|chẳng phải|không có|không đưa|không thể đưa|không là)(?:(?!\b(?:nhưng|mà|song|tuy nhiên)\b)[^.,;:!?\n])*$/i;
export function violatesPolicy(content) {
  return OUTPUT_BLOCKLIST.some((pattern) => [...content.matchAll(pattern)].some((m) => !DENIAL.test(content.slice(0, m.index))));
}
