# Kiểm chứng bộ chuẩn bị cloud — 09/12/2026

## Phạm vi đã chạy

| Thành phần | Kiểm tra | Kết quả |
| --- | --- | --- |
| Render Blueprint | Schema `https://render.com/schema/render.yaml.json` | Không có lỗi schema; 8 Web Service `plan: free`, không disk/database Render trả phí |
| Vercel | Schema `https://openapi.vercel.sh/vercel.json`, 2 test cấu hình, typecheck/lint/format/build | Đạt; build guard từ chối `gateway.invalid` như dự kiến |
| Gateway | Typecheck/lint/format/build và 9 test | Đạt; HTTPS thật bằng chứng chỉ test, đúng Host/cookie; TLS không tin cậy bị từ chối |
| Neon provisioning | 4 test, có PostgreSQL 17.6 thật | Đạt; 7 role/database, từ chối nối chéo, quyền không superuser/CREATEDB/CREATEROLE; chạy lại giữ mật khẩu |
| Admin tương tự Neon | Chạy provisioning bằng role chỉ có CREATEDB/CREATEROLE, không superuser | Đạt; grant SET cho phép gán chủ database |
| Signing cloud | 4 test, có PostgreSQL thật | Đạt; bytes bất biến, mất cache khóa vẫn xác minh; đóng/mở store và archive/reset giữ bytes cũ |
| Signing toàn bộ | `pnpm test` | Chassis/scripts 90 đạt, 4 bỏ qua do thiếu môi trường; Signing 45 đạt, 1 PG bỏ qua trong lượt tổng. Ca PG cloud được chạy riêng và đạt |
| Repo cha phần nền | Typecheck/lint/format, `pnpm test` | 94 đạt, 8 bỏ qua (PG chassis/RabbitMQ không cấu hình trong lượt này); provisioning PG thật dùng biến test riêng và đạt |
| Bí mật sinh cục bộ | Chạy prepare hai lần; kiểm tra khóa và permission | Khóa giữ nguyên, file private/Pem `0600`, `.hosting/` bị Git/Docker bỏ qua |

Các bài kiểm tra dùng container PostgreSQL riêng và schema/database tạm; không gọi database hay
broker cloud thật. Container thử được dọn sau khi hoàn tất. Bộ này chưa được Apply vào tài khoản
Render/Neon/Vercel/CloudAMQP; chưa xác nhận endpoint production hoặc giới hạn tài khoản thực tế.

## Chạy lại

```bash
node --test scripts/cloud-hosting.test.mjs
node --env-file=.hosting/render-inputs.env scripts/check-cloud-inputs.mjs --keys-only
```

Để chạy provisioning integration test, đặt `HOSTING_TEST_DATABASE_URL` tới **database thử nghiệm**
của PostgreSQL 17 trở lên với role được phép tạo/xóa database và role test. Test tạo tên ngẫu nhiên
rồi dọn. Không dùng URL cloud production cho suite thử nghiệm. `DATABASE_URL` của CI cũng được
suite nhận để kiểm tra provisioning trên PostgreSQL riêng của CI.

Hướng dẫn thao tác thật và nguồn giới hạn nền tảng ở [RENDER_NEON_VERCEL.md](RENDER_NEON_VERCEL.md).

Kiểm tra phạm vi nhánh gateway đang phụ thuộc việc đồng bộ nền: seed của main/PR #49 chưa có
trong lịch sử base ban đầu. Nhánh nền cloud mang đúng nội dung seed hiện có về base; sau khi
merge/sync cần cập nhật nhánh gateway và chạy lại check:base. Không bỏ qua hoặc tắt cổng kiểm tra.

Bổ sung cho bàn giao: 4 ca helper đạt, gồm cold-start HTML, readiness đủ bảy upstream, cấu hình
thiếu không được báo thành công và worksheet private escape script tags. Dashboard cloud cần
đăng nhập, mới quan sát được trang login; bảng nút bấm được đối chiếu tài liệu chính thức ngày
09/12/2026, chưa xác nhận toàn bộ màn riêng của tài khoản.
