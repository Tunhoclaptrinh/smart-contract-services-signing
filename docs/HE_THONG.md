# Hệ thống trên một trang

Đọc tệp này trước khi đọc mã: các service, ai gọi ai, token đi thế nào, dữ liệu nằm đâu. Phạm vi,
quy tắc, API và saga: `docs/PHAN_TICH_THIET_KE.md`. Chi tiết
một service ở `service/SERVICE.md` của repo service đó; chassis ở `packages/nest-common/MODULES.md`.

**Luật cập nhật**: thêm service, đổi cổng hoặc schema, thêm một lời gọi giữa hai service, đổi luồng
token → sửa tệp này trong cùng commit/PR (bảng mục 1, sơ đồ mục 2–4).

## 1. Các service

| Service | Repo GitHub / thư mục | Cổng | Schema | Chủ | Dữ liệu chính | Phạm vi mã đã có |
| --- | --- | --- | --- | --- | --- | --- |
| gateway | repo cha, nhánh `main`, `gateway/` | 3000 | — | TV1 | — (chỉ định tuyến, kiểm JWT lớp 1) | [Gateway trên main](https://github.com/Tunhoclaptrinh/smart-contract-services/tree/main/gateway): định tuyến, JWT, CORS và request budget |
| identity | `smart-contract-services-identity` | 3001 | `identity` | TV1 | organizations, users, settings, refresh-tokens, one-time-tokens, mail-outbox | [Identity](https://github.com/Tunhoclaptrinh/smart-contract-services-identity/blob/main/service/SERVICE.md): tài khoản, phiên, OAuth/JWKS và danh bạ |
| contract | `smart-contract-services-contract` | 3002 | `contract` | TV2 | contract-drafts, contract-templates, milestone-templates, rule-versions, extraction-proposals | [SERVICE.md](https://github.com/Tunhoclaptrinh/smart-contract-services-contract/blob/main/service/SERVICE.md): mẫu/loại hợp đồng, dự thảo, thành viên và gói gửi ký |
| signing | `smart-contract-services-signing` | 3004 | `signing` | TV3 | documents, signing, signing-requests, signing-profiles, attachments | [SERVICE.md](https://github.com/Tunhoclaptrinh/smart-contract-services-signing/blob/main/service/SERVICE.md): tài liệu, phiên và thứ tự ký, xác minh |
| execution | `smart-contract-services-execution` | 3005 | `execution` | TV4 | parties, contracts, milestones, events, status-history, acceptance-requests, amendments, exceptions, notes | [SERVICE.md](https://github.com/Tunhoclaptrinh/smart-contract-services-execution/blob/main/service/SERVICE.md): mốc, chứng từ, nghiệm thu, tranh chấp và phụ lục |
| decision (engine thay được; hiện Python) | `smart-contract-services-decision` | 3006 | `decision` | TV5 | evaluations, traces, rule_sets, outbox | [SERVICE.md](https://github.com/Tunhoclaptrinh/smart-contract-services-decision/blob/main/service/SERVICE.md): đánh giá, lưu evaluation/trace và phiên bản luật |
| payment | `smart-contract-services-payment` | 3007 | `payment` | TV5 | payment orders, reservations, transfer intents | [SERVICE.md](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/blob/main/service/SERVICE.md): lệnh chi gắn evaluation, reservation và dispatch |
| audit | `smart-contract-services-audit` | 3008 | `audit` | TV6 | audit (tập trung), anchor-jobs, notifications | [SERVICE.md](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/blob/main/service/SERVICE.md): nhật ký tập trung, neo, thông báo và DLQ |

Bảng phạm vi được rà từ mã/thẻ service ngày 09/12/2026; các đường dẫn dẫn tới repo sở hữu
nghiệp vụ. Kết quả tích hợp, giới hạn và CI phải đọc theo phiên bản được ghi trong minh chứng.

Mỗi service: một ứng dụng NestJS (decision: Python), một Dockerfile, **một database riêng** với
tài khoản riêng (`infra/postgres-init.sql`, không kết nối chéo được). **Không
service nào đọc schema của service khác**; trao đổi dữ liệu qua API hoặc sự kiện theo hợp đồng
liên service (xem cơ chế gọi nội bộ ở mục 3.1).

## 2. Toàn cảnh

```mermaid
flowchart LR
  web["Web SPA<br/>React + Vite"] -->|HTTPS /api/v1| gw["gateway :3000<br/>định tuyến, JWT lớp 1"]
  gw --> idn["identity :3001"]
  gw --> ctr["contract :3002"]
  gw --> sig["signing :3004"]
  gw --> exe["execution :3005"]
  gw --> dec["decision :3006"]
  gw --> pay["payment :3007"]
  gw --> aud["audit :3008"]
  ctr -. "hợp đồng đã chốt" .-> sig
  sig -. "đã ký đủ" .-> exe
  exe -. "chấm mốc" .-> dec
  dec -. "quyết định trả" .-> pay
  idn & ctr & sig & exe & pay -. "sự kiện nhật ký" .-> aud
  subgraph pg["PostgreSQL: database riêng cho từng service"]
    s1[(identity)]:::db
    s2[(contract)]:::db
    s3[(…)]:::db
  end
  idn --- s1
  ctr --- s2
  classDef db fill:#eef,stroke:#88a
```

Nét liền: đường đi của request. Nét đứt: tóm tắt tương tác nghiệp vụ giữa các service; phương
thức gọi, sự kiện và cơ chế thử lại được đối chiếu ở `SERVICE.md`/OpenAPI của từng repo.
Sơ đồ là toàn cảnh, không mô tả đầy đủ mọi bước của saga.

## 3. Token và kiểm quyền ba lớp

```mermaid
sequenceDiagram
  participant W as Web
  participant G as gateway
  participant I as identity
  participant S as service khác
  W->>G: POST /api/v1/auth/login
  G->>I: chuyển tiếp
  I-->>W: access token RS256 15 phút + refresh token
  W->>G: GET /api/v1/... + Bearer JWT
  G->>I: (khi gặp kid lạ) GET /.well-known/jwks.json
  G->>G: lớp 1: kiểm chữ ký bằng khoá công khai, hạn
  G->>S: chuyển tiếp, giữ x-request-id
  S->>S: lớp 2: JwtAuthGuard + @RequirePermission (permissions.json kiểm schema khi khởi động)
  S->>S: lớp 3: phạm vi all / org / own / assigned theo recordScopes (lọc từ danh sách)
  S-->>W: { success, data, requestId } hoặc problem+json
```

Chỉ identity giữ khoá riêng; gateway và service khác **không gọi identity** để kiểm token, chỉ kiểm
chữ ký bằng khoá công khai lấy từ JWKS (`JwtAuthGuard` trong chassis). Gọi giữa service dùng
`ServiceClient` (timeout, thử lại, 503/504; `MODULES.md`).
Riêng identity kiểm thêm tài khoản còn hoạt động và `tokenVersion` (thu hồi khi đổi mật khẩu,
đăng xuất, khoá). Phân quyền theo bản ghi (`contract-drafts` dùng `own` cho `CONTRACT_OWNER` và
`LEGAL_REVIEWER` thay vì `org`) được cấu hình ngay trong `packages/contracts/permissions.json` qua
`grants` và `recordScopes` (mỗi service chỉ sửa mục của resource mình sở hữu), được kiểm schema
ngay khi khởi động và lọc trực tiếp ở tầng danh sách (`BaseService`).

### 3.1. Khoá giữa các service

Một service gọi service khác **khi không có người dùng** (job nền, token người dùng đã hết hạn)
thì không dùng JWT. Mỗi cặp bên gọi → bên nhận có một khoá chung, bên gọi gửi trong header
`x-<bên gọi>-key`, gọi thẳng địa chỉ nội bộ (`<TÊN>_URL`), không qua gateway. Gateway bỏ mọi header
dạng `x-…-key` của request từ ngoài, nên khoá chỉ có tác dụng trong mạng nội bộ.

| Biến | Bên gọi → bên nhận | Header | Route bên nhận, quyền được làm |
| --- | --- | --- | --- |
| `EXECUTION_DECISION_KEY` | execution → decision | `x-execution-key` | `POST /internal/execution/evaluations`: chấm và lưu như `POST /evaluations`, người thực hiện `service:execution`, tổ chức là bên mua trong dữ kiện |
| `EXECUTION_PAYMENT_KEY` | payment → execution | `x-payment-key` | Giữ mốc (`PUT …/payment-reservations/{id}`) cần **cả** JWT người có `payments:transfer` **và** khoá; job đối soát chỉ dùng khoá cho `GET` reservation, `PUT …/confirmation`, `PUT …/cancellation` trên reservation đã có |
| `SIGNING_CONTRACT_KEY` | signing → contract | `x-signing-key` | Chỉ hai chuyển trạng thái `SIGNING → ACTIVE` và `SIGNING → AGREED` (bù trừ S1), người thực hiện `service:signing` |
| `AUDIT_SIGNING_KEY` | audit → signing | `x-audit-key` | `POST /internal/audit/attestations` ký một mã băm neo; `GET …/keys/{keyId}` đọc khoá công khai |

Luật chung:

- Bên nhận so khoá bằng phép so sánh không lộ thời gian (`timingSafeEqual` trên băm SHA-256 của
  hai chuỗi), từ chối khoá ngắn hơn 32 ký tự, trả 503 khi chưa cấu hình khoá.
- Route nhận khoá là `@Public()` cộng một guard riêng, đặt dưới `/internal/…` hoặc chỉ làm đúng việc
  trong bảng; không cho khoá thay JWT ở route của người dùng.
- Không lưu, không dùng lại JWT của người dùng cho job nền.
- `compose.yaml` có giá trị dev mặc định cho từng khoá; môi trường thật đặt trong `.env`.

## 4. Luồng nghiệp vụ chính

```mermaid
flowchart LR
  A["Soạn hợp đồng<br/>contract"] --> B["Số hoá mốc<br/>contract"] --> C["Ký lần lượt<br/>signing"]
  C --> D["Nộp chứng từ, hoá đơn<br/>execution"] --> E["Engine chấm mốc<br/>decision"]
  E -->|trả / trả có phạt| F["Duyệt và chi<br/>payment"]
  E -->|giữ| D
  D --> X["Tranh chấp, phụ lục<br/>execution"] --> E
  F --> L["Thanh lý<br/>execution"]
```

Trạng thái hợp đồng: `DRAFT → IN_REVIEW → AGREED → SIGNING → ACTIVE → … → thanh lý`; chuyển sai
trả 409 `INVALID_TRANSITION`. Luật, số tiền, mã trạng thái: `../codecash/docs/NGHIEP_VU.md` (mục 14
là từ điển trạng thái); câu chuyện đầu–cuối: `../codecash/docs/33_LUONG_NGHIEP_VU_DAU_CUOI.md`.

### 4.2. Sơ đồ sự kiện qua RabbitMQ

Mọi sự kiện dùng phong bì v1 (`packages/contracts/schemas/event-envelope.v1.json`), phát từ outbox lên topic exchange `scw.events` và định tuyến theo `type`. Sự kiện cần gửi thông báo mang `data.recipientIds: string[]` do service phát quyết định (`notifyData` trong chassis); danh mục đầy đủ ở `packages/contracts/events.json`.

```mermaid
flowchart LR
  idn["identity"] & ctr["contract"] & sig["signing"] & exe["execution"] & pay["payment"] -->|"audit.entry"| ex["Exchange scw.events (topic)"]
  ctr -->|"contract.review_requested, contract.agreed (recipientIds)"| ex
  sig -->|"signing.step_ready, contract.activated, evidence.verified/rejected (recipientIds)"| ex
  exe -->|"verification.requested; evidence.*, approval.*, dispute.*"| ex
  dec["decision"] -->|"decision.made, rule_set.published"| ex
  pay -->|"payment.order_created, payment.settled, payment.failed"| ex

  ex -->|"# (mọi sự kiện)"| qaud["Queue audit.all"]
  ex -->|"contract.activated, evidence.*, decision.made, payment.settled/failed, rule_set.published"| qexe["Queue execution.*"]
  ex -->|"verification.requested"| qsig["Queue signing.verifications"]

  qaud --> aud["audit (bản sao chuỗi băm + thông báo theo recipientIds)"]
  qexe --> exe2["execution"]
  qsig --> sig2["signing"]

  qaud -. "lỗi sau 3 lần" .-> dlq1["audit.all.dlq"]
  qexe -. "lỗi sau 3 lần" .-> dlq2["execution.*.dlq"]
  qsig -. "lỗi sau 3 lần" .-> dlq3["signing.*.dlq"]
```

## 5. Quy ước chung mọi service

| Việc | Quy ước | Ở đâu |
| --- | --- | --- |
| Khởi động | `bootstrapService({ module, name, port })`, tiền tố `/api/v1`, Swagger `/api/docs`, `/health` | chassis `bootstrap.ts` |
| Kết quả | `{ success, data, requestId }` | `TransformInterceptor` |
| Lỗi | RFC 9457 problem+json, `code` UPPER_SNAKE_CASE, `errors[]` theo trường | `problem.ts` |
| Đầu vào | DTO + `ValidationPipe` toàn cục; CRUD chung kiểm theo `resources.json` | `dto/`, `BaseService` |
| Danh sách | `/resources/:r` có lọc theo toán tử, cột, facets, nhập, xuất | `MODULES.md` |
| Lần vết | `x-request-id` từ gateway đi qua mọi service | `bootstrap.ts` |
| Tiền tệ | Chuỗi số nguyên đồng đầy đủ (`"1000000000"`, schema `money-vnd.v1.json`), tính bằng `BigInt`, hiển thị qua `money.ts` | `money.ts`, `schemas/money-vnd.v1.json` |
| Nhật ký | ghi qua `Repository.mutate/transact` (chuỗi băm) | `repository.ts` |
| Dữ liệu | một schema mỗi service (`PG_SCHEMA`), `STORAGE_DRIVER=file` khi test | `postgres-store.ts` |

## 6. Chạy cả hệ

Các repo để cạnh nhau (`CLAUDE.md` mục 1), trong `btl-backend` (nhánh `main`):

```bash
docker compose up --build --wait        # Postgres, RabbitMQ, 7 service, gateway; chỉ gateway mở cổng 3000 (RabbitMQ UI: 15672)
npx newman run postman/smart-contract.postman_collection.json -e postman/local.postman_environment.json
```

CI của repo cha (job `stack`) làm đúng hai lệnh này trên mỗi lần push. Thêm service: thêm vào
`compose.yaml`, tiền tố của nó vào `gateway/routes.json`, request vào `postman/`, sửa bảng mục 1.

### 6.1. Nạp dữ liệu mẫu & kiểm tích hợp E2E

Sau khi stack chạy và khỏe qua gateway (`http://127.0.0.1:3000/api/v1`):

- **Nạp hợp đồng mẫu đủ trạng thái (`scripts/seed-demo.mjs`)**: đăng nhập tài khoản demo (`owner@novaan.vn`, `controller@novaan.vn`, `supplier@phuminh.vn`), tạo các bản nháp hợp đồng từ `GET /templates` ở nhiều trạng thái (`DRAFT`, `IN_REVIEW`, `CHANGES_REQUESTED`, `AGREED`, `CANCELLED`). Chạy lặp an toàn (bỏ qua hợp đồng trùng tiêu đề):
  ```bash
  node scripts/seed-demo.mjs [http://127.0.0.1:3000/api/v1]
  ```
- **Nạp bộ dữ liệu gốc `SCW_CONTRACT_PACKAGE_V1` (`scripts/seed-datapack.mjs`)**: đọc các tệp CSV (`contracts.csv`, `milestones.csv`, `parties.csv`), quy đổi tiền sang đồng nguyên và đẩy sang `execution` qua `POST /contract-imports` bằng tài khoản `sysadmin@scw.vn` (bỏ qua mục đã tồn tại `409`):
  ```bash
  node scripts/seed-datapack.mjs ../codecash/BangD-Case4/DataPack-CASE4_SmartContractWorkflow/01_data [http://127.0.0.1:3000/api/v1]
  ```
- **Kiểm tích hợp đầu–cuối (`scripts/e2e.mjs`)**: chạy lần lượt luồng bên mua đăng nhập → tạo nháp từ template → sửa mốc và thành viên → gửi rà soát → hai bên xác nhận `AGREED` → `signing` tạo tài liệu/phiên ký → hai bên ký → `ACTIVE` → `execution` nhận gói → `audit` xác minh chuỗi băm, in `PASS`/`FAIL` kèm `requestId` và log container nếu lỗi:
  ```bash
  node scripts/e2e.mjs --out e2e-results.json
  ```

## Quản trị quyền có phiên bản (P3)

Identity sở hữu `permission-versions` (không mở CRUD chung), API quản trị `/permissions/matrix`
và lịch sử `/permissions/matrix/history`. Chỉ `SYSTEM_ADMIN` có `administration:update` đọc/sửa
quản trị; `GET /permissions/effective` cho mọi phiên hợp lệ để web dùng cùng một nguồn dữ liệu.
Ghi từng ô dùng PUT `/permissions/matrix/{role}/{permissionKey}` với `{ scope, reason, version }`;
reset dùng POST `/permissions/matrix/reset` với `{ reason, version }`. `none` là thu hồi grant.
Giữ GET `/permissions` cho client đọc cũ. Gateway đã định tuyến tiền tố `/permissions` về identity.

```mermaid
sequenceDiagram
  participant W as Web quản trị
  participant I as Identity
  participant D as Repository identity
  participant B as Bus
  participant S as Service Node
  W->>I: PUT cell (scope, reason, version)
  I->>I: role + permission + maxScope + chống tự nâng quyền
  I->>D: transact revision + hash-chain audit + outbox
  I->>I: reloadPermissions
  I-->>W: matrix phiên bản mới
  D->>B: outbox permissions.changed
  B->>S: snapshot mới
  S->>S: lưu replica riêng + reloadPermissions
  W->>I: nạp lại matrix / lịch sử
```

Danh sách `maxScope` giữ các phạm vi all đã được khai báo trước đây; vai trò khác chỉ tối đa org.
Bổ sung các quyền mà audit/execution đang sở hữu và giữ phạm vi documents của signing trong
ma trận chuẩn để snapshot runtime không làm mất quyền service đã khai báo. Web dùng TanStack Query,
invalidate sau mỗi lần ghi, làm mới mỗi 30 giây và khi quay lại cửa sổ. Redux chỉ giữ danh tính phiên;
menu, ROUTE_PERMISSIONS, Can, withPermission và usePermission đọc grant suy ra từ API.

Rollout: đưa PR chassis vào base theo quy trình được duyệt, đồng bộ vào nhánh service rồi chạy kiểm
tra và triển khai từng service; không sửa mã nghiệp vụ của thành viên. BUS_URL phải bật ở môi trường
nhiều service. Trong lúc bus lỗi, replica giữ bản cuối và nhận bù qua queue/outbox khi bus phục hồi.
Các thao tác quản trị luôn đọc revision chủ, version cũ bị từ chối. Chưa triển khai thì các service
đang chạy vẫn dùng chassis cũ; commit cục bộ không thay đổi môi trường đang triển khai.

## Triển khai Render Free, Neon và Vercel

Xem [hướng dẫn cloud](hosting/RENDER_NEON_VERCEL.md): đủ bảy service và gateway công khai HTTPS,
Neon database/role riêng, CloudAMQP miễn phí, Signing lưu bytes PostgreSQL và khóa môi trường.
Web dùng Vercel external rewrite để API cùng origin. Blueprint không dùng private service hay
persistent disk; gói Free có sleep và quota, không bảo đảm chạy liên tục.
