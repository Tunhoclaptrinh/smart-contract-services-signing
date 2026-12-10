# Gateway

Điểm vào duy nhất của hệ thống (MS-R4). Chỉ định tuyến và áp chính sách; **không chứa luật nghiệp
vụ**, không đọc body, không import mã service. Toàn cảnh: `docs/HE_THONG.md`.

| Tệp | Làm gì |
| --- | --- |
| `routes.json` | Tiền tố đường dẫn → service; danh sách route công khai (`METHOD /path`, `/*` cho mọi đuôi) |
| `src/gateway.ts` | `createGateway`: request id, CORS, `/health` gộp, giới hạn theo IP, chọn route, kiểm JWT lớp 1, chuyển tiếp dạng luồng, 503/504 |
| `src/main.ts` | Đọc `routes.json` và `<TÊN>_URL`, đặt `JWKS_URL` mặc định theo `IDENTITY_URL`, nghe cổng |
| `test/gateway.test.mjs` | Định tuyến, công khai và token, 404/503/504, CORS, giới hạn |

Route có `"exact": true` chỉ khớp đúng đường dẫn đó. `GET /api/v1/resources` (danh sách mô tả tài nguyên
cho màn quản trị) đi về identity theo kiểu này; `/resources/<tên>` chỉ được định tuyến cho tài nguyên
identity sở hữu (`organizations`, `users`, `settings`). Đừng đổi nó thành tiền tố thường: mọi
`/resources/*` khác sẽ rơi về CRUD chung của identity và ghi vào database của identity.

**Thêm một service**: thêm tiền tố của nó vào `routes.json` (và route công khai nếu có), thêm
`<TÊN>_URL` vào `compose.yaml`, sửa bảng trong `docs/HE_THONG.md`.

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `IDENTITY_URL`, `CONTRACT_URL`… | — | Địa chỉ từng service |
| `JWKS_URL` | `${IDENTITY_URL}/api/v1/.well-known/jwks.json` | Khoá công khai để kiểm token |
| `WEB_ORIGIN` | `http://127.0.0.1:5173,http://localhost:5173` | Origin được CORS |
| `GATEWAY_RATE_LIMIT` | 600 | Request mỗi phút mỗi địa chỉ |
| `GATEWAY_TIMEOUT_MS` | 10000 | Hạn trả lời của service |
| `GATEWAY_PORT` | 3000 | Cổng |

Chạy cả hệ: từ thư mục này lên một cấp, `docker compose up --build --wait`, rồi
`npx newman run postman/smart-contract.postman_collection.json -e postman/local.postman_environment.json`.

## HTTPS upstream trên cloud

Gateway hỗ trợ HTTP nội bộ và HTTPS công khai, chọn transport theo URL, kiểm TLS mặc định,
gửi Host của upstream và chuyển tiếp cookie. Render Free dùng URL HTTPS của từng service;
không trỏ tới private hostname. Test TLS tự sinh chứng chỉ dùng riêng, kiểm cả chứng chỉ không
được tin cậy bị từ chối.
