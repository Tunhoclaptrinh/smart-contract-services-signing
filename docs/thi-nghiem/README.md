# Thí nghiệm lỗi MS-R8 — Gateway, `ServiceClient` và Outbox (`identity` → `audit`)

## 1. Mục tiêu

Kiểm chứng các cơ chế chịu lỗi tầng nền và định danh của hệ thống (MS-R5, MS-R8, MS-B1, MS-B3):

- **F1 (Timeout & Upstream Unavailable ở gateway)**: Khi một service phía sau dừng (`payment`), gateway trả nhanh `503 UPSTREAM_UNAVAILABLE`; khi upstream xử lý quá hạn (`timeoutMs`), gateway ngắt kết nối và trả `504 UPSTREAM_TIMEOUT`, không treo kết nối client.
- **F2 (Rate Limit ở gateway và identity)**: Khi số request vượt ngưỡng `N` request/phút theo địa chỉ IP (`X-Forwarded-For`), gateway chặn bằng `429 TOO_MANY_REQUESTS` (`N = 600`), identity chặn riêng nhóm route nhạy cảm `/auth/login` (`N = 30`).
- **F3 (Circuit Breaker của `ServiceClient`)**: Khi phụ thuộc ngoài lỗi hạ tầng liên tiếp `K = 3` lần, mạch chuyển sang `open`, mọi lời gọi tiếp theo trả nhanh `503 UPSTREAM_CIRCUIT_OPEN` mà không chạm upstream; sau `T = 0.6 s`, mạch sang `half-open`, thử một lời gọi thành công và đóng lại (`closed`).
- **F4 (Outbox + RabbitMQ khi `audit` sập)**: Tắt `audit`, thực hiện 100 lượt đăng nhập qua gateway, bật lại `audit`. Nhờ `OutboxRelay` của `identity` và queue `audit.all` khai báo sẵn trên RabbitMQ, số mục nhật ký bị mất phải bằng **0** và số tin hỏng vào DLQ bằng **0**.

## 2. Cách chạy

Trên môi trường đầy đủ Docker Compose (và trong job CI `stack`):

```bash
docker compose up --build --wait
pnpm --filter @sc/nest-common build && pnpm --filter ./gateway build
bash docs/thi-nghiem/run.sh stack docs/thi-nghiem/results.json
```

Chạy cục bộ không cần Docker (kiểm F1–F3 với server giả lập):

```bash
pnpm --filter @sc/nest-common build && pnpm --filter ./gateway build
bash docs/thi-nghiem/run.sh local /tmp/scw-exp-local.json
```

## 3. Kết quả đo trên CI (job `stack`, run `46381265797`)

Đo thực tế trên GitHub Actions runner (`ubuntu-latest`, full stack `docker compose up`, commit `edb6f75`, ngày 30/11/2026):

| Thí nghiệm | Kịch bản & ngưỡng | Kết quả đo được | Thời gian phản hồi / phục hồi |
| --- | --- | --- | --- |
| **F1a (live Compose)** | Tắt container `payment`, gọi `GET /api/v1/payment-orders` qua gateway | `503 UPSTREAM_UNAVAILABLE` | **10.57 ms** |
| **F1b (gateway)** | Upstream không kết nối được / upstream chậm quá `timeoutMs = 300 ms` | `503 UPSTREAM_UNAVAILABLE` / `504 UPSTREAM_TIMEOUT` | **13.95 ms** (503) / **305.43 ms** (504) |
| **F2 (Gateway rate limit)** | Giới hạn `N = 600` request/phút (`GET /api/v1/audit/overview`) | 600 request đầu `200 OK`; từ request thứ **601** (601–610) bị chặn `429 TOO_MANY_REQUESTS` | **890.75 ms** (cho 600 request) |
| **F2 (Identity rate limit)** | Giới hạn `N = 30` đăng nhập/phút (`POST /api/v1/auth/login`) | 30 lượt đầu `200 OK`; lượt thứ **31** bị chặn `429 TOO_MANY_REQUESTS` | — |
| **F3 (`ServiceClient` breaker)** | Ngưỡng `K = 3` lỗi `503`, `openMs = 600 ms` (`T = 0.6 s`) | Sau 3 lỗi `503` → mạch `open`; request thứ 4 lỗi ngay `503 UPSTREAM_CIRCUIT_OPEN:demo` không chạm upstream; sau 0.6 s sang `half-open` và thử 1 lượt thành công → `closed` | Fail-fast khi `open`: **0.05 ms** |
| **F4 (Outbox + RabbitMQ)** | Tắt `audit`, đăng nhập **100** lần qua gateway (`POST /auth/login`), bật lại `audit` | **100 / 100** lượt đăng nhập thành công (`200 OK`); **100 / 100** bản ghi `LOGIN` (đối chiếu từng `x-request-id`) sang `audit`; mất **0** mục; `audit.all.dlq`: **0** tin | 100 lần login: **35,000.41 ms**; khởi động lại `audit`: **2,361.82 ms**; outbox đẩy sạch: **2,745.26 ms** |

- File kết quả JSON: `docs/thi-nghiem/results.json` (và artifact `fault-experiment-results` trên run `46381265797`).

## 4. Giải thích

1. **F1 (`503` / `504`)**: Gateway tạo `http.request` có `timeout` cấu hình được (`GATEWAY_TIMEOUT_MS`, mặc định 10 s; thí nghiệm timeout đo với `timeoutMs = 300 ms`). Khi socket lỗi (`ECONNREFUSED`) trả `503 UPSTREAM_UNAVAILABLE`; khi quá hạn gọi `proxied.destroy()` và trả `504 UPSTREAM_TIMEOUT` trong định dạng RFC 9457.
2. **F2 (`429`)**: `RateLimiter` giữ cửa sổ 1 phút theo địa chỉ client đầu tiên trong `x-forwarded-for`. Kiểm giới hạn chạy trước khi định tuyến và kiểm JWT nên tải dồn từ một IP không chạm tới các service phía sau.
3. **F3 (`CircuitBreaker`)**: Chỉ lỗi `>= 500` hoặc lỗi mạng/timeout mới tăng bộ đếm lỗi (lỗi nghiệp vụ `4xx` không làm mở mạch). Khi đang `open`, `allow()` trả `false` ngay trong bộ nhớ (thời gian phản hồi dưới 5 ms). Hết `openMs`, một request duy nhất được đi qua (`half-open`) để kiểm tra hồi phục.
4. **F4 (`0` mục mất)**: `identity` ghi bảng `audit` trong cùng giao dịch PostgreSQL với thao tác đăng nhập. Khi container `audit` tắt, `OutboxRelay` đẩy sự kiện `audit.entry` lên exchange `scw.events`, tin nằm an toàn trong queue bền vững `audit.all` (đã khai báo sẵn trong `infra/rabbitmq/definitions.json`) và được `audit` tiêu thụ hết ngay khi khởi động lại.
