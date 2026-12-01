# Kết quả kiểm tích hợp đầu–cuối (E2E — Việc 10)

Ngày kiểm: `2026-12-01`  
Môi trường: Docker Compose cục bộ (`RABBITMQ_UI_PORT=25680`, gateway `http://127.0.0.1:3000/api/v1`), build trực tiếp từ HEAD hiện tại của các repo `btl-backend-*`.  
Script kiểm: `node scripts/e2e.mjs` và bộ Postman `folder E2E` trong `postman/smart-contract.postman_collection.json`.

---

## 1. Bảng kết quả từng bước

Lần chạy sau khi signing khớp với contract (signing#10), hợp đồng `B010-2026-0015`.

| Bước | Tên bước | Service chính | Trạng thái | HTTP | `requestId` | Ghi chú |
| --- | --- | --- | --- | ---: | --- | --- |
| 1 | Đăng nhập bên mua, kiểm soát viên, bên cung cấp, kiểm toán | `identity` | **PASS** | `200` | `a2cae8a8-de63-470d-a71f-eaed6fd28f07` | JWT RS256 hợp lệ qua gateway |
| 2 | Lấy template và tạo hợp đồng nháp | `contract` | **PASS** | `201` | `6cd3fd08-5331-4f13-8fad-731d3afb63c5` | `DRAFT`, 4 mốc |
| 3 | Sửa mốc | `contract` | **PASS** | `200` | `4ae7630b-da6f-41b4-8212-c96130d5f25c` | `version=2` |
| 4 | Cập nhật thành viên và phân công | `contract` | **PASS** | `200` | `db97037a-ae7c-4b7d-b156-d63bb71af58a` | `version=3`, 3 thành viên |
| 5 | Gửi rà soát, hai bên xác nhận | `contract` | **PASS** | `200` | `bebc1edd-bb9f-4818-adb7-eabe6d304453` | `AGREED` |
| 6 | Tạo tài liệu PDF hợp đồng | `signing` | **PASS** | `201` | `75774dac-b9c7-442f-a78e-80545b376cfd` | có `documentId` |
| 7 | Mở phiên ký | `signing` | **PASS** | `201` | `26606444-354c-408f-b604-50c8c19fd8c7` | `IN_PROGRESS` |
| 8 | Hai bên ký, hợp đồng `ACTIVE` | `signing` | **PASS** | `200` | `eca00b3c-dd11-4e48-96ba-1d25d5af00dd` | `contractState=ACTIVE` |
| 9 | Execution nhận gói `SCW_CONTRACT_PACKAGE_V1` | `execution` | **PASS** | `200` | `1a385050-4ad7-47d3-a8bf-438fcd2a2bad` | 4 mốc |
| 10 | Nhật ký có mục từ 5 nguồn, chuỗi băm hợp lệ | `audit` | **PASS** | `200` | `401be3c9-af21-41cb-8f69-f794840b4033` | 7/7 chuỗi hợp lệ |

Lần chạy đầu (trước khi sửa) gãy ở bước 6 và 7, bước 8 và 9 bị bỏ qua; nguyên nhân ở mục 2.

---

## 2. Các lỗi đã gặp và cách xử lý

### 2.1. Bước 6: thiếu endpoint `/contracts/:id/signing-setup` (đã sửa ở signing#10)

`signing` gọi `GET /contracts/:id/signing-setup` sang `contract`, nhưng `contract` chỉ có `GET /contracts/:id` và `GET /contracts/:id/package`, nên bước 6 trả `404`. Đã sửa ở phía `signing`: đọc hai endpoint có thật rồi tự dựng thông tin ký (`title`, `status`, `documentId`, `signers`, `snapshot`).

### 2.2. Bước 7: lệch action và payload khi khoá hợp đồng (đã sửa ở signing#10)

`signing` gửi `START_SIGNING`, `COMPENSATE_SIGNING`, `ACTIVATE` kèm `sagaId` và không có `version`; `contract` chỉ nhận `LOCK`, `UNLOCK`, `ACTIVATE`, bắt buộc `version` và từ chối trường lạ (`400`). Đã sửa ở phía `signing`: ánh xạ `START_SIGNING` thành `LOCK`, `COMPENSATE_SIGNING` thành `UNLOCK`; đọc `version` hiện tại trước khi chuyển; `sagaId` chỉ còn trong `Idempotency-Key`; gặp `409 VERSION_CONFLICT` thì đọc lại và thử lại một lần.

### 2.3. Còn nợ: gói hợp đồng của `contract` thiếu dữ liệu thật

`GET /contracts/:id/package` của `contract` hiện chưa trả tên tổ chức của hai bên (`parties.*.name`) và chưa trả `ruleSet`, lại kèm các trường ngoài lược đồ (`paymentTermDays`, `latePaymentRatePct`, `milestone.name`). Để luồng chạy được, `signing` đang bù: lấy mã tổ chức làm tên, đặt `ruleSet` mặc định `{ id: "default", version: "1.0.0" }` và lọc bỏ các trường ngoài lược đồ.

Hệ quả: `decision` chấm theo bộ luật thật (ví dụ `R_SERVICE_STD`) sẽ không khớp `ruleSet: default`. Việc cần làm ở `contract`: trả `ruleSet` và tên tổ chức thật trong `/package`, rồi `signing` bỏ phần bù.

### 2.4. Bước 10: kiểm chuỗi băm ngay sau loạt yêu cầu nhanh

Nếu gọi `GET /audit/verify` trong khoảng 1,5 giây sau nhiều lần đăng nhập liên tiếp, chuỗi `identity` có thể báo `ok: false` thoáng qua vì outbox chưa xả hết `audit.entry` lên `audit.all`. Sau khoảng 3 giây cả 7 chuỗi đều `ok: true`. Script `e2e.mjs` chờ xả trước khi kiểm.
