# Release: gộp vai trò còn `investor` + `admin` (mở rộng → migrate → deploy → thu hẹp)

Quyết định của owner 2026-12-09. Nhánh `feature/roles-phase1`. Mỗi bước có lệnh, tiêu chí PASS/FAIL và cách hoàn tác.
**Không bước nào chạy trên live khi chưa có xác nhận của owner** (điểm dừng: trước migration production, trước deploy).

## Nguyên tắc bất biến

Ở mọi thời điểm, mọi giá trị `users.role` trong DB live phải được **cả** code đang chạy **và** code sắp deploy nhận biết.
Kiểm bằng cổng `deploy/check-roles-known.mjs` trước và sau mỗi bước (exit 0 = PASS, 1 = FAIL → dừng):

```bash
cd ~/TLS/tuanhm@linux/StockSenseVN-roles            # chạy công cụ từ worktree nhánh release, không từ cây live
export PATH=~/.nvm/versions/node/v22.23.5/bin:$PATH
export DATABASE_URL=$(grep -h '^DATABASE_URL=' ../StockSenseVN/.env | cut -d= -f2-)
node deploy/check-roles-known.mjs ../StockSenseVN <checkout sắp deploy>
```

| Thời điểm | Role trong DB | Code đang chạy biết | Code sắp deploy biết |
|---|---|---|---|
| Trước (a) | admin, retail, trader (analyst đã xoá 2026-12-09 21:14) | 4 giá trị cũ | A: cũ + investor |
| Sau (a), trước (b) | như trên | A | — |
| Sau (b) | admin, investor | A | C: investor, admin |
| Sau (c), (d) | admin, investor | C | — |

## Các mốc code

| Mốc | Commit | Nội dung |
|---|---|---|
| R0 (đang chạy) | `e793e5c` | 4 role |
| A (mở rộng) | `0b32058` | 1a, 1b, Pha 2, migration 039, khoá `investor` (đăng ký tạo investor), giá trị cũ vẫn được nhận biết, script dữ liệu, cổng kiểm tra |
| C (thu hẹp) | `9090d00` | bỏ retail/trader/analyst khỏi code |
| D | `3c5736e` | migration 040: CHECK chỉ còn investor, admin |
| E (PR riêng, sau khi ổn định) | — | xoá bảng `role_requests` (đang trống) |

Cây live (`~/TLS/tuanhm@linux/StockSenseVN`) ở `feature/tuanhm-work`, có thay đổi chưa commit của owner (`plan.js`, `.agents/`,
`skills-lock.json`). Không đổi nhánh trong cây live; tiến bằng `git merge --ff-only <commit>`, lùi bằng `git reset --keep <commit>`
(`--keep` từ chối nếu đụng file đang sửa, không bao giờ xoá thay đổi chưa commit). Các commit không đổi `package-lock.json`.

## Bước 0: chuẩn bị (không đổi gì)

```bash
cd ~/TLS/tuanhm@linux/StockSenseVN
TS=$(date +%F-%H%M); OUT=~/backups/stocksense-daily/stocksense-pre-roles-release-$TS.dump
pg_dump -Fc -f "$OUT" "$DATABASE_URL" && pg_restore -l "$OUT" > /dev/null && chmod 600 "$OUT"
psql "$DATABASE_URL" -XAtc "select role, count(*) from users group by 1 order by 1"
psql "$DATABASE_URL" -XAtc "select (select count(*) from user_consent where doc_type='trader_terms'), (select count(*) from admin_audit_log where event_type='user.self_upgrade')"
git status --short; git log --oneline -1
```

PASS: dump đọc được; số tài khoản `admin 1, retail 20, trader 4` (tổng 25; analyst 0); `3|3`; HEAD `e793e5c`.
FAIL (dừng, giải thích cho owner): số khác (có người đăng ký mới thì retail tăng: ghi lại số mới, không phải lỗi, nhưng phải báo).

## Bước a: deploy bản mở rộng A + migration 039 (cần owner OK)

```bash
node ~/TLS/tuanhm@linux/StockSenseVN-roles/deploy/check-roles-known.mjs . ~/TLS/tuanhm@linux/StockSenseVN-roles   # worktree ở A hoặc sau
git merge --ff-only 0b32058
npm run db:migrate                                   # chỉ "Applied: 039_role_investor_expand.sql"
systemctl --user restart stocksense-api              # API trước: UI cũ vẫn chạy với API mới (chỉ mất nút nâng cấp)
npm run build:web                                    # Caddy phục vụ apps/web/dist ngay
node ~/TLS/tuanhm@linux/StockSenseVN-roles/deploy/check-roles-known.mjs .
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3100/api/v1/me          # 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3100/api/v1/me/upgrade/trader   # 404
```

PASS: cổng exit 0 cả hai lần; migrate chỉ áp 039; `systemctl --user is-active stocksense-api` = active; 401, 404; owner đăng nhập
một tài khoản admin và một tài khoản nhà đầu tư (retail/trader) trên https://stocksense.id.vn: trang Tài khoản không còn nâng cấp,
Journal có "Ghi thủ công", admin có "Nhật ký Chat".
Hoàn tác: `git reset --keep e793e5c && systemctl --user restart stocksense-api && npm run build:web`. Migration 039 giữ lại (chỉ nới).
Nếu sau bước a đã có người đăng ký (role `investor`, R0 không biết), trước khi lùi phải chạy
`update users set role = 'retail' where role = 'investor'` (cùng một transaction với kiểm tra số dòng) để giữ nguyên tắc bất biến.

## Bước b: chuyển dữ liệu retail + trader → investor (cần owner OK, điểm dừng migration production)

```bash
cd ~/TLS/tuanhm@linux/StockSenseVN-roles
deploy/roles-to-investor.sh --dry-run     # đọc JSON: moved, before, after
deploy/roles-to-investor.sh --apply       # chỉ sau khi owner duyệt kết quả dry-run
node deploy/check-roles-known.mjs ../StockSenseVN .   # A (đang chạy) và C (sắp deploy) đều biết
```

PASS: dry-run `result ROLLBACK`, `moved` = retail + trader của bước 0 (24), `after {investor: 24, admin: 1}`, `trader_terms_rows 3`,
`self_upgrade_audit_rows 3`; apply cùng số với `COMMIT`; cổng exit 0; nhà đầu tư đang đăng nhập vẫn dùng tiếp (phiên giữ nguyên).
FAIL: script tự ROLLBACK khi thiếu 039, còn analyst, giá trị lạ, số đếm lệch, dòng `trader_terms` hoặc audit cũ đổi (so md5).
Hoàn tác: `psql "$DATABASE_URL" -f ~/backups/stocksense-daily/roles-to-investor/<run>-apply/undo.sql` (chỉ trước bước d).

## Bước c: deploy bản thu hẹp C (cần owner OK)

```bash
cd ~/TLS/tuanhm@linux/StockSenseVN
node ~/TLS/tuanhm@linux/StockSenseVN-roles/deploy/check-roles-known.mjs ~/TLS/tuanhm@linux/StockSenseVN-roles   # worktree ở C: phải exit 0 TRƯỚC khi deploy
git merge --ff-only 9090d00
systemctl --user restart stocksense-api && npm run build:web
node ~/TLS/tuanhm@linux/StockSenseVN-roles/deploy/check-roles-known.mjs .
```

PASS: cổng exit 0 trước và sau; API active; owner đăng nhập lại kiểm như bước a. Hoàn tác: `git reset --keep 0b32058` + restart + build.

## Bước d: migration 040 (siết CHECK)

```bash
git merge --ff-only 3c5736e && npm run db:migrate      # chỉ "Applied: 040_role_investor_contract.sql"
psql "$DATABASE_URL" -v ON_ERROR_STOP=0 -XAtc "begin; insert into users(email,password_hash,role,created_via) values ('check@example.com','x','retail','admin'); rollback;"
```

PASS: migrate áp 040; lệnh thử báo `violates check constraint "users_role_check"`. FAIL: migrate lỗi (còn giá trị cũ) → không đổi gì, quay lại bước b.
Hoàn tác (hiếm khi cần): `begin; alter table users drop constraint users_role_check; alter table users add constraint users_role_check check (role in ('retail','trader','analyst','investor','admin')); delete from schema_migrations where version='040_role_investor_contract.sql'; commit;`

## Bước e: PR dọn dẹp riêng

Sau khi ổn định: migration xoá bảng `role_requests` (0 dòng) và CHECK `requested_role = 'analyst'` của nó. Chưa làm trong nhánh này.

## Thảm hoạ

`pg_restore --clean --if-exists -d "$DATABASE_URL" <dump bước 0>` rồi `git reset --keep e793e5c` + restart + build. Mất mọi ghi mới sau dump:
chỉ dùng khi các cách hoàn tác từng bước không đủ.

## Số tài khoản dự kiến

| | admin | analyst | retail | trader | investor | tổng |
|---|---|---|---|---|---|---|
| Kế hoạch ban đầu (trước xoá analyst) | 1 | 1 | 20 | 4 | 0 | 26 |
| Live lúc viết (sau xoá analyst 2026-12-09 21:14) | 1 | 0 | 20 | 4 | 0 | 25 |
| Sau bước b | 1 | 0 | 0 | 0 | 24 | 25 |

## Diễn tập 2026-12-09

Môi trường: Postgres 18 tạm (chỉ Unix socket, trong scratchpad, đã xoá), DB `rel_staging` khôi phục từ
`~/backups/stocksense-daily/stocksense-pre-release-rehearsal-2026-12-09-2147.dump` (live lúc 21:47) và `stgrel_staging` từ dump
`stocksense_staging`; mỗi mốc R0/A/C/D là một checkout riêng; API chạy từ checkout đó (cổng 3401, có bảng giá trực tuyến), web build bằng
`vite build` với các dòng `VITE_*` của `.env` live, Caddy (cấu hình như `deploy/Caddyfile`, cổng 8189) phục vụ bản build và proxy `/api`.
Mật khẩu diễn tập chỉ đặt trên bản sao cho tài khoản demo (`admin@`, `retail@`, `trader@stocksense.vn`), không đụng tài khoản người dùng thật.
Evidence: `~/backups/stocksense-daily/rehearsal-roles-2026-12-09/` (log từng bước, ảnh chụp, output acceptance, CSV/undo của script).

| Bước | Bản sao live (`rel_staging`) | Kết quả |
|---|---|---|
| 0 / R0 | admin 1, retail 20, trader 4; cổng R0+A exit 0; retail thấy nút nâng cấp, menu "Đánh giá mô hình", không có Journal thủ công | PASS (hiện trạng) |
| a | migrate A: chỉ 039; API A (cwd đã kiểm) + web A; cổng A exit 0; `POST /me/upgrade/trader` = 404; retail (còn role cũ): thống kê Journal 200, PDF 200, hồ sơ 200, chat-log 403; admin chat-log 200; UI: không còn nâng cấp/menu, Journal thủ công + xuất, bộ lọc đã lưu, khối lượng, **Nhịp phiên chi tiết** | PASS (lượt đầu không hợp lệ vì công cụ, đã làm lại) |
| b | dry-run = apply: moved 24, sau `investor 24, admin 1` (tổng 25), `trader_terms` 3, `self_upgrade` 3; cổng A+C exit 0; **phiên đăng nhập trước b vẫn dùng tiếp**: `/me` = investor, thống kê 200 | PASS |
| c | cổng C exit 0 **trước** deploy; API C + web C; retail/trader cũ đăng nhập → investor; mọi kiểm tra UI như bước a | PASS |
| d | migrate D: chỉ 040; chèn `retail` bị `users_role_check` từ chối; cổng C exit 0 | PASS |
| Lùi | hoàn tác d (SQL) → API A → `undo.sql` (24 dòng) → retail 20/trader 4 → cổng R0 exit 0 → API R0: retail 403 thống kê như cũ; `trader_terms` 3, `self_upgrade` 3 | PASS |

Thời điểm 3 bản ghi `trader_terms` sau bước b trùng từng giây với live: 2026-12-02 15:27:09, 17:01:51, 17:30:27.

| Bước | Bản sao staging (`stgrel_staging`) | Kết quả |
|---|---|---|
| a | migrate 039; seed A (investor@, investor2@); API A có `CHAT_MARKET_DATABASE_URL` (role chỉ đọc); acceptance `chat-access` 38/38 (sau khi sửa kiểm tra lỗi thời, xem nhật ký), `chat-quota` 14/14, `knowledge-e2e` 40/40 HTTP 200, 0 lỗi; **tài khoản retail thật của staging**: import 200, khối lượng 300, hồ sơ 200, Journal 201/200/PDF 200, lưu bộ lọc 200, Nhịp phiên 200, chat-log 403; UI đủ 4 nhóm | PASS |
| b | còn 2 analyst: script **tự dừng**, cổng C báo FAIL (đúng nguyên tắc bất biến); xoá 2 analyst **trên bản sao**; apply: 11 → investor | PASS |
| c | API C: `chat-access` 38/38, `chat-quota` 14/14, `knowledge-e2e` 40/40; retail cũ → investor, UI đủ | PASS |
| d | 040 áp; còn `admin 2, investor 13` | PASS |
