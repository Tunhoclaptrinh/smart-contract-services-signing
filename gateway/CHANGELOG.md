# Changelog — gateway

## 2026-12-08 — Demo evidence upload

- Configure EXECUTION_URL for signing so evidence file uploads and downloads can use Execution's existing milestone authorization endpoints with the caller JWT.


## 2026-12-08

- Pass optional OPENAI_API_KEY, ANTHROPIC_API_KEY and MILESTONE_READER_MODEL through compose to contract for milestone suggestions. Empty defaults keep provider credentials out of source; an unconfigured reader returns a coded 503 while contract stays healthy.


Thay đổi của API gateway (repo cha, nhánh `main`); mới nhất ở trên.

- **feat(compose): run the demo bank beside payment** — container payment khởi động `bank-simulator/main.js` cùng service, vì payment gọi ngân hàng giả lập ở `127.0.0.1`; thiếu nó thì bước chuyển tiền không chạy trên stack (F2)
- **feat(compose): wire the signing names, audit anchors and a longer gateway timeout** — signing có `IDENTITY_URL` (lưu tên người ký từ danh bạ, signing#17), `AUDIT_ATTESTATION_PRIVATE_KEY_FILE` với khoá Ed25519 tự sinh một lần lúc khởi động (route ký neo của signing#16) và volume `signing-data` cho `/data` (tài liệu tải lên, kho tin cậy, khoá); gateway đặt `GATEWAY_TIMEOUT_MS` mặc định 30 giây vì tạo PDF và mở phiên ký mất 13–14 giây trên stack mới
- **feat(gateway,compose): service keys between services** — gateway bỏ mọi header `x-<tên>-key` của request từ ngoài, nên khoá giữa service chỉ dùng được trong mạng nội bộ; `compose.yaml` có một khoá cho mỗi cặp gọi: `EXECUTION_DECISION_KEY` (execution → decision), `EXECUTION_PAYMENT_KEY` (payment → execution), `SIGNING_CONTRACT_KEY` (signing → contract), `AUDIT_SIGNING_KEY` (audit → signing, thêm `SIGNING_URL` cho audit), giá trị dev mặc định
- **feat(gateway): route the people directory to identity** — `routes.json` thêm tiền tố `/api/v1/directory` về identity cho `GET /directory/people`, nơi người soạn hợp đồng tìm người ký theo tên hoặc email
- **feat(compose): RabbitMQ and the outbox relay in every service** — dịch vụ `rabbitmq` (giao diện quản trị ở `127.0.0.1:15672`), mọi service có `BUS_URL`, relay đẩy sự kiện và mục nhật ký lên exchange `scw.events`; CI kiểm sự kiện đăng nhập tới được bus
- **feat(gateway): route every service and wait for all of them** — `routes.json` có tiền tố của contract, signing, execution (`/executions`, không trùng `/contracts`), decision, payment, audit, route công khai `/public/*` và callback ngân hàng; `compose.yaml` chạy đủ 6 service (mỗi service một database, `JWKS_URL`, địa chỉ các service nó gọi); Postman kiểm cả 7 service sống sau gateway
- **feat(gateway): single entry point with token check, limits and the compose stack** — `gateway/` (TypeScript, `node:http`, không thư viện proxy): định tuyến theo tiền tố dài nhất trong `routes.json`, route công khai, kiểm JWT RS256 lớp 1 qua JWKS của identity (MS-B2), giới hạn theo IP (`GATEWAY_RATE_LIMIT`/phút), CORS theo `WEB_ORIGIN` (có cookie), `x-request-id`, `x-forwarded-for`, timeout `GATEWAY_TIMEOUT_MS` → 504, service không tới được → 503, lỗi dạng problem+json; `GET /api/v1/health` gộp trạng thái các service; `compose.yaml` (Postgres một database mỗi service, identity, gateway; chỉ gateway mở cổng); Postman 25 request, 51 assertion (`postman/`)

## HTTPS upstream trên cloud

Gateway hỗ trợ HTTP nội bộ và HTTPS công khai, chọn transport theo URL, kiểm TLS mặc định,
gửi Host của upstream và chuyển tiếp cookie. Render Free dùng URL HTTPS của từng service;
không trỏ tới private hostname. Test TLS tự sinh chứng chỉ dùng riêng, kiểm cả chứng chỉ không
được tin cậy bị từ chối.
