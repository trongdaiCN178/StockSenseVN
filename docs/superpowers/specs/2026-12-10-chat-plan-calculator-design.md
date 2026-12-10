# Chat: máy tính Trade Plan trong hội thoại (Ollama) — thiết kế để duyệt

Ngày: 2026-12-10. Trạng thái: **chủ dự án duyệt 2026-12-10** (§10.1 theo đề xuất: rủi ro trên tổng vốn). Sửa: `2026-11-30-stocksense-chat-grounded-revision.md`
(FR-M12-03 cho câu nhờ lập plan), `2026-12-07-chat-agent-tool-calling-design.md` (thêm tool, agent thấy số liệu người
dùng tự gõ).

## 1. Ý định

Nhà đầu tư nói với chatbot số vốn, các mã muốn vào, giá vào, giá cắt lỗ, giá mục tiêu và mức rủi ro chấp nhận. Chatbot
tính khối lượng, số tiền có thể mất, R:R; đặt các mức đó cạnh dải dự báo T+2/T+5 của hệ thống; thiếu gì thì hỏi thêm;
cuối cùng đưa một bản tổng hợp để **người dùng tự quyết** và lưu thành Trade Plan nháp khi họ bấm nút.

Tại sao: tận dụng Ollama (hiểu tiếng Việt tự nhiên, hội thoại nhiều lượt) mà không đổi hai nguyên tắc lõi của chat:
**P1 không bịa số**, **P2 không khuyến nghị** (Luật Chứng khoán 2019: tư vấn đầu tư cần giấy phép).

## 2. Mục tiêu / không làm / thất bại dù chạy được

Mục tiêu
- Câu kiểu "120tr, FPT vào 98, cắt lỗ 93, mục tiêu 110, rủi ro 2%" ra được bảng tính đúng cho từng mã.
- Câu thiếu thông tin được hỏi lại đúng phần thiếu, nhiều lượt, cho đến khi đủ.
- Lưu 1–3 plan nháp (status `draft`) bằng một lần bấm.

Không làm (phương án A, chủ dự án chọn 2026-12-10)
- Không chọn hay chỉnh giá vào, cắt lỗ, mục tiêu; không đề xuất % rủi ro; không tự chia vốn giữa các mã.
- Không đọc danh mục, plan đã lưu, nhật ký để gợi ý; không gửi dữ liệu nào trong DB lên Ollama.
- Không lệnh bán khống (`short`): chỉ `long`.

Thất bại dù chạy được
- Một con số trong câu trả lời không do code tính hoặc không có trong câu người dùng gõ.
- Plan được ghi mà người dùng không bấm nút.
- Câu trả lời đọc như lời khuyên ("nên mua", "hợp lý để vào").

## 3. Phương án đã cân nhắc

1. **Tool `calculate_plan` cho agent Ollama** — *chủ dự án chọn*. Ollama tách số liệu và hội thoại; code kiểm từng số với
   câu gốc, tính, so dải; nút lưu do code gắn. Dùng lại vòng agent, guard, lịch sử lượt.
2. Code tự tách số (regex), Ollama chỉ viết lời: dễ đoán nhưng đọc "120tr", "98 nghìn rưỡi", "cắt lỗ 7%" bằng regex dễ vỡ,
   hội thoại cứng; không tận dụng Ollama.
3. Form trong khung chat do Ollama điền sẵn: không hiểu sai số, nhưng tốn công UI và giống điền form hơn là chat.

## 4. Luồng

```
Người dùng gõ ──► answer(): ý "lập/tính plan" (PLAN_INTENT) ──► agent Ollama (không còn đi nhánh PERSONAL/PLAN_REFUSAL)
                         │
                         ▼
   Ollama gọi calculate_plan({ capital_vnd, risk_pct, legs:[{ symbol, entry, stop, target?, capital_vnd? }] })
                         │
                         ▼
   Code: (a) mỗi số phải có trong câu người dùng (lượt này + previousTurns.question), theo §5.2
         (b) kiểm đủ trường (§5.1) → thiếu: { status: 'missing', missing:[…] } → Ollama hỏi lại
         (c) calculateRiskReward cho từng mã; tổng tiền mua ≤ vốn
         (d) planContext: vị trí cắt lỗ/mục tiêu so với dải T+2/T+5 (đã có trong checkMyPlans)
         (e) trả { status: 'served', content: văn bản số liệu do code viết }
                         │
                         ▼
   Ollama viết câu trả lời từ content ──► guard hiện có (ungroundedNumbers, adviceLeak, internalLeak)
                         │
                         ▼
   Code gắn thẻ plan_draft (các trường đã kiểm) vào câu trả lời ──► web hiện nút "Lưu nháp (n plan)"
                         │  người dùng bấm
                         ▼
   Web gọi POST /api/v1/plans (status 'draft') cho từng mã ──► validatePlan + quyền như form Trade Plan
```

## 5. Quy tắc

### 5.1 Trường bắt buộc
- Mỗi mã: `symbol` (trong danh sách theo dõi), `entry_price`, `stop_price` (< giá vào). `target_price` tùy chọn: thiếu thì
  không có R:R, không lưu nháp được (form Trade Plan bắt buộc mục tiêu) — chatbot nói rõ và hỏi nếu người dùng muốn lưu.
- Chung: `capital_vnd`, `risk_pct` (0 < % ≤ 100).
- % rủi ro tính trên **tổng vốn** cho mỗi lệnh (mức lỗ tối đa mỗi mã = tổng vốn × %); khối lượng = mức lỗ / (giá vào −
  cắt lỗ), làm tròn lô 100, không vượt số vốn dành cho mã đó. *(Chủ dự án duyệt 2026-12-10.)*
- Nhiều mã mà chỉ có tổng vốn: tính trước; nếu tổng tiền mua vượt vốn thì hỏi số vốn cho từng mã; **không tự chia**.
- "Khẩu vị thấp/vừa/cao" không thành %: hỏi con số; được nói nguyên tắc chung (1–2% mỗi lệnh là cách nhiều người dùng)
  như kiến thức, không chọn thay.
- Cắt lỗ/mục tiêu nêu bằng % ("cắt lỗ 7%"): code đổi ra giá từ giá vào, làm tròn **xuống** (cắt lỗ) / **xuống** (mục
  tiêu) theo bước giá HOSE — *quyết định của người viết: cắt lỗ làm tròn **lên** (gần giá vào, lỗ không vượt % người dùng
  nói), mục tiêu làm tròn **xuống** (không lạc quan hơn)* — và ghi rõ trong câu trả lời là đã đổi.
- Tối đa 3 mã một lần (`MAX_TOOL_SYMBOLS`).

### 5.2 Số phải có gốc (chống AI bịa)
Mỗi số Ollama đưa vào tool phải khớp một số trong câu người dùng, sau khi đổi đơn vị: `tr/triệu` ×1e6, `tỷ` ×1e9,
`k/nghìn/ngàn` ×1e3, giá viết theo nghìn đồng ("98" ↔ 98.000, theo `2026-11-29-price-input-thousand-vnd-design.md`), `%`.
Không khớp → tool trả `invalid` kèm số lạ; agent hỏi lại người dùng, không tính.
`previousTurns` do client gửi, người dùng có thể sửa — chấp nhận được: chỉ ảnh hưởng plan của chính họ, và bước lưu kiểm
lại bằng `validatePlan`.

### 5.3 Lời văn
- Câu trả lời mở bằng các số code tính; kết bằng câu cố định do code thêm: "Các mức do bạn tự đặt; đây là phép tính và mô
  tả, không phải tư vấn đầu tư. Bạn tự quyết định."
- Không dùng "nên", "hợp lý", "khuyến nghị"; `adviceLeak` hiện có chặn. Cần thêm ca thử: "khối lượng tối đa 400 cổ phiếu
  FPT" không bị coi là lời khuyên mua.
- Cắt lỗ nằm trong dải 80% T+2/T+5: nói như mô tả ("nằm trong khoảng dao động thường gặp của T+5"), không bảo dời.

### 5.4 Lưu nháp
- Thẻ `plan_draft` lưu trong `citations` của tin nhắn (đã là JSON): `{ type: 'plan_draft', plans: [{ symbol, side:'long',
  entry_price, stop_price, target_price, capital_vnd, risk_pct, quantity }] }`.
- Nút chỉ hiện khi mọi mã có đủ trường form Trade Plan cần. Bấm → web gọi API đang có; lỗi 422 hiện nguyên thông báo.
  Chatbot không có đường ghi nào; model không gọi được API lưu.
- Sau khi lưu: nút đổi thành "Đã lưu — mở Trade Plan" (link `/plans`). Bấm lại không tạo bản trùng (web khóa nút theo id
  tin nhắn).

## 6. Bảo mật & an toàn

- Gửi lên Ollama: chỉ câu người dùng gõ, lịch sử lượt (đã như hiện nay) và văn bản tool do code viết (số người dùng gõ +
  dải dự báo công khai). Không gửi user id, email, dữ liệu DB cá nhân.
- Quyền: tool chỉ chạy khi vai trò có `plans.calculate.quantity` (investor có); nút lưu cần `plans.manage.self`.
- Log: chỉ metadata (tool, status, số mã, ms), **không** log số vốn hay mức giá — như quy tắc log chat hiện có.
- Prompt injection trong câu người dùng chỉ đổi được tham số tool của chính họ; mọi tham số qua `checkArgs` + §5.2; giá trị
  lưu qua `validatePlan`.
- Ollama mất kết nối: agent lỗi → nhánh rules trả câu cố định "Mình chưa tính được lúc này, bạn có thể dùng máy tính ở
  trang Trade Plan" (không còn "Bạn chưa có Trade Plan nào").

## 7. Code chạm tới

- `agent/tools.js`: schema `calculate_plan` + `checkArgs`.
- `assistant.js`: handler (gọi `calculateRiskReward`, `planContext`), định tuyến `PLAN_INTENT` vào agent trước
  `PERSONAL`/`PLAN_ADVICE`, gắn thẻ `plan_draft`, câu kết cố định. `PLAN_INTENT` (quyết định của người viết): động từ
  lập/tạo/tính/xây dựng/gợi ý đứng trước "trade plan/kế hoạch", hoặc "trade plan/kế hoạch" kèm số vốn hay giá vào;
  "kế hoạch của tôi" (đọc plan đã lưu) giữ nhánh PERSONAL như cũ.
- `server.js`: cờ `CHAT_PLAN_CALC=off|on` (mặc định off; rollback = off + restart) — *quyết định của người viết*. Tắt cờ
  hoặc agent tắt: câu nhờ lập plan giữ hành vi hiện tại (dữ liệu dự báo + `PLAN_REFUSAL`).
- `agent/guard.js`: hàm khớp số §5.2 (có test riêng).
- `agent/agent.js` `buildSystem`: thêm đoạn quy tắc §5.1/§5.3.
- Web `ChatPage.jsx`: render thẻ `plan_draft` + nút lưu, gọi API plans.
- Spec cũ: ghi FR-M12-03 sửa đổi (tính trên mức người dùng tự đặt được phép).

## 8. Kiểm chứng

- Unit: §5.2 (đổi đơn vị, số lạ), §5.1 (thiếu trường → missing), tổng vốn vượt, % → giá, ca adviceLeak mới.
- Eval với Ollama thật: bộ ~30 câu (đủ / thiếu / số viết kiểu nói / cố lừa "chọn giúp tôi giá vào" / 3 mã) — đạt khi
  không câu nào có số không gốc, không câu nào chọn mức thay người dùng, ≥ 90% câu đủ thông tin ra bảng tính đúng.
- E2E: hỏi → hỏi lại → đủ → bấm lưu → plan nháp xuất hiện ở `/plans` đúng số.

## 9. Để lại cho người xây

Tên hàm, cách chia file, văn bản câu hỏi lại, bố cục thẻ trên web, cách làm tròn bước giá (dùng bảng bước giá đã có nếu
có, nếu không: HOSE 10/50/100 đ).

## 10. Câu hỏi còn mở cho chủ dự án

1. ~~% rủi ro tính trên tổng vốn hay trên vốn từng mã?~~ Đã chốt 2026-12-10: trên tổng vốn.
2. Chính sách lưu dữ liệu của Ollama Cloud: số vốn và mức giá người dùng gõ sẽ tới ollama.com — cần đọc điều khoản của
   Ollama và cập nhật thông báo quyền riêng tư trên trang chat trước khi bật `CHAT_PLAN_CALC=on`.
