# Báo cáo Thành viên 6 — Audit, thông báo và hàng đợi

**Hệ thống** Smart Contract Workflow (SCW). **Ngày cập nhật** 08/12/2026.

## Kiến trúc Microservices

### MS 2.4 · Đồng bộ và bất đồng bộ

Web gọi gateway để đọc nhật ký, xác minh chuỗi, tải báo cáo, xem thông báo và vận hành DLQ. Đây là đường HTTP đồng bộ vì người dùng chờ dữ liệu để thao tác tiếp. Với nghiệp vụ, service nguồn ghi trạng thái và mục audit vào kho của nó. Outbox relay chuyển sự kiện qua RabbitMQ, rồi audit đọc từ `audit.all`. Tách đường ghi nghiệp vụ khỏi consumer cho phép source tiếp tục hoàn tất giao dịch trong lúc audit tạm dừng. Chuỗi audit tập trung cập nhật sau khi consumer xử lý backlog.

```mermaid
flowchart LR
  W[Web] -->|HTTP| G[Gateway]
  G -->|Đọc, xác minh, xuất CSV| A[Audit]
  S[Service nguồn] --> P[(Kho nguồn và outbox)]
  P -.->|Relay phong bì v1| Q[RabbitMQ audit.all]
  Q -.-> A
  A --> D[(Kho audit)]
  Q -.->|Lỗi sau ba lần thử| L[DLQ]
```

### MS 4.1 · Timeout, thử lại và hành vi khi lỗi

| Đường xử lý | Giới hạn và xử lý lỗi |
| --- | --- |
| Gateway → service | Mặc định chờ 10 giây. Lỗi kết nối trả `503 UPSTREAM_UNAVAILABLE`, hết hạn trả `504 UPSTREAM_TIMEOUT`. Gateway không tự gọi lại thao tác nghiệp vụ. |
| Service → service qua `ServiceClient` | Mặc định 3 giây mỗi lần, tối đa hai lần thử lại cho lời gọi idempotent hoặc có khóa chống trùng. |
| Outbox → RabbitMQ | Lỗi publish giữ con trỏ ở mục chưa phát thành công để relay thử lại ở chu kỳ sau. |
| RabbitMQ → consumer | Tin lỗi được thử tối đa ba lần rồi chuyển vào DLQ. Các mục còn lại tiếp tục được xử lý. |
| Audit → RabbitMQ Management | Mỗi trang quản lý queue có giới hạn chờ 4 giây. Khi broker management không truy cập được, API báo `503 DLQ_BROKER_UNAVAILABLE`. |

### MS 4.3 · Chống trùng, tính toàn vẹn và DLQ

RabbitMQ có thể giao lại cùng một tin. Consumer dùng UUID của phong bì để chống trùng. Bản sao `audit.entry` dùng thêm cặp service nguồn và ID mục gốc, vì relay có thể phát cùng một mục với UUID phong bì mới. Nếu cùng khóa nguồn mà nội dung khác nhau, audit giữ bản đã nhận và báo xung đột. Kiểm toàn vẹn tính lại SHA-256 và kiểm chuỗi liên kết cho từng nguồn. Audit lưu lô đầu chuỗi cùng chứng thực do Signing cấp. Khi xác minh, Audit tính lại mã băm của lô và lấy khóa công khai Signing theo `keyId` để kiểm chữ ký Ed25519.

Consumer đăng ký `#` và xử lý phong bì v1 theo metadata chung. `decision.made` có thể tạo thông báo cho `recipientIds`; `rule_set.published` vẫn để lại dấu truy vết khi không có người nhận. Dấu nghiệp vụ dùng chuỗi local do audit niêm phong, giữ nguồn phát riêng và không đưa payload vào báo cáo. Mỗi người nhận có tối đa một thông báo cho cùng UUID. Khi quản trị viên phát lại DLQ, chassis đưa tin về đúng queue gốc và chờ broker xác nhận publish trước khi bỏ mục DLQ cũ.

### MS 5.4 và 6.2 · Thiết kế và kết quả thí nghiệm

Các mã F1–F4 trong bảng này theo mục 9 của [tài liệu thiết kế](../PHAN_TICH_THIET_KE.md).

| Mã | Tình huống nghiệp vụ | Số liệu dùng để ghép báo cáo |
| --- | --- | --- |
| F1 · TV4 | Tắt Decision khi nộp chứng từ (S3) | Chờ tỷ lệ request thành công, p95 và thời gian xử lý hết các mốc `PENDING_EVALUATION` sau khi bật lại Decision. |
| F2 · TV5 | Ngân hàng chậm 5 giây và lỗi 30% (S4) | Lượt chuẩn bị trên Bank Simulator có 30/100 giao dịch mẫu lỗi, 0 giao dịch quyết toán trùng và circuit breaker mở 10.009 ms. Chờ số liệu lệnh `PENDING` được đối soát trên stack S4. [Kết quả Bank Simulator](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/blob/e53fef51414e76a98f2af2d42f17ad0f0b27f9c1/service/integration/f2-results/metrics.md) |
| F3 · TV3 | Lỗi giữa quy trình ký (S1) | Chờ số hợp đồng kẹt `SIGNING` trước và sau xử lý, cùng thời gian bù trừ. |
| F4 · TV6 | Tắt Execution trước chữ ký cuối, kèm một gói hợp đồng lỗi (S2) | Ngày 05/12, hai lượt đều đạt 10/10 bước và mất 0 hợp đồng. Khi bật lại Execution, 4/4 mốc được nhập sau 15.275 ms và gói lỗi vào DLQ sau 3 lần xử lý. |

| Lượt | Kết quả quan sát |
| --- | --- |
| Phục hồi đường Identity → Audit, 30/11 | Tắt audit, đăng nhập 100 lần rồi bật lại. Nhận đủ 100/100 mục, mất 0, DLQ tăng 0. Gửi 100 lượt mất 54,86 giây. Sau khi audit qua kiểm tra sức khỏe, mất 18,56 giây để đối chiếu đủ mục. |
| Đối chứng hợp đồng ký thật, 02/12 | E2E 10/10. Hợp đồng `B010-2026-0005` lên `ACTIVE`, execution nhận đủ 4 mốc, audit ghi đúng một mục nhập hợp đồng, DLQ tăng 0. |
| Thông báo tranh chấp, 02/12 | Mỗi sự kiện mở và giải quyết tạo một thông báo cho mỗi thành viên trong ba thành viên. Quản trị viên cùng tổ chức nhưng ngoài hợp đồng nhận 0. Nhà cung cấp thử giải quyết bị chặn HTTP 403. |
| Decision → audit và export, 03/12 | Dùng facts demo gọi decision trực tiếp qua gateway. Hai lượt gửi cùng facts trả cùng `evaluationId`. Audit ghi đúng một mục `decision.made` và một mục `rule_set.published`. Chuỗi audit hợp lệ. CSV có cả hai mục với `AUDITOR` và trả 403 cho `SYSTEM_ADMIN`, `ADMIN_AUDITOR`. |
| Baseline tải nhật ký k6, 03/12 | `GET /audit-entries` với 2 người dùng ảo trong 30 giây. 59/59 request đạt HTTP 200, tỷ lệ lỗi 0%, p95 57,1 ms. Stack chạy đầy đủ trong lượt đo này. |
| Chạy thử F4 trên luồng ký thật, 03/12 | Hai lượt Docker trên bản `main` đều đạt E2E 10/10. Đối chứng mất 0 hợp đồng và DLQ tăng 0. Khi dừng execution, hợp đồng `B010-2026-0002` vẫn lên `ACTIVE` và có 2 tin chờ. Sau khi bật lại, execution nhận đủ 4/4 mốc sau 9,81 giây, mất 0 hợp đồng, audit ghi đúng một mục nhập. DLQ tăng đúng 1 sau ba lần xử lý tin lỗi. |
| Chạy lại F4 sau cập nhật RBAC và dữ liệu demo, 03/12 | Backend `df691da` và identity `b8e16be`. Hai lượt E2E đều đạt 10/10. Hợp đồng `B010-2026-0004` vẫn lên `ACTIVE` khi execution dừng. Execution phục hồi sau 9.989 ms và nhận đủ 4/4 mốc, mất 0 hợp đồng. Audit ghi đúng một mục nhập và DLQ tăng đúng 1 sau ba lần xử lý tin lỗi. |
| Đối chứng trên main, 04/12 | Backend `126a3d8`, execution `dd658ba`, decision `e8e01de` và audit `d84cc54`. Hợp đồng `B010-2026-0005` đạt E2E 10/10, execution nhận đủ 4/4 mốc, audit ghi một mục nhập, mất 0 hợp đồng và DLQ tăng 0. |
| Đối chiếu sự kiện sau cập nhật, 04/12 | Hai mã băm `factsSha256` và `decisionSha256` trong `decision.made` khớp với hồ sơ đã lưu. Gửi lại cùng facts chỉ tạo một phong bì và một mục audit. Hai sự kiện tranh chấp mỗi loại gửi một thông báo cho từng thành viên trong ba thành viên và gửi 0 thông báo cho người ngoài hợp đồng. |

Lượt F4 ký thật dùng project Compose riêng. Dừng Execution trước chữ ký cuối, gửi một phong bì hợp lệ chứa gói hợp đồng lỗi, rồi xác nhận hợp đồng hợp lệ đã `ACTIVE` và hai tin đang chờ. Tính thời gian phục hồi từ lúc yêu cầu bật lại Execution đến lần đọc đầu tiên thấy đủ mốc. Kiểm đúng một mục Audit và đối chiếu UUID gói lỗi trong DLQ.

### Nghiệm thu ngày 05/12

Stack riêng `tv6-final` dùng repo cha `95fa7de`, Signing `85361c4`, Execution `8702c41` và Audit
trên nhánh PR #17 (`2686297`). Gateway dùng timeout mặc định 30 giây của Compose.

| Lượt F4 | Hợp đồng | E2E | Tin chờ khi dừng | Mốc nhận | Hợp đồng mất | DLQ tăng | Phục hồi |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Đối chứng | `B010-2026-0001` | 10/10 | — | 4/4 | 0 | 0 | — |
| Dừng Execution | `B010-2026-0002` | 10/10 | 2 | 4/4 | 0 | 1 | 15.275 ms |

Gói lỗi `8c346118-a134-4271-bd4c-c3e73f9dcb3e` vào DLQ sau ba lần xử lý. Audit ghi đúng một mục nhập
`268e9a30-ce6b-40b5-84e1-ce16c3e9ffa9`. Hai kết quả JSON nằm ở
`btl-backend-audit/.data/tv6-2026-12-05-baseline.json` và `tv6-2026-12-05-outage.json`.

Với chủ hợp đồng, nhà cung cấp và kiểm soát viên, số thông báo cho cùng UUID mở lượt ký thứ hai là
0, 1 và 0. Khi hợp đồng kích hoạt, số thông báo là 1, 1 và 0. Cấu hình ký neo mới cho phép quản trị
tạo neo qua API và kiểm toán viên xác minh thành công chữ ký của năm nguồn có dữ liệu. Kiểm toán
viên thử tạo neo nhận 403, đường ký nội bộ gọi qua gateway trả 404. Dựng lại container Signing trên
cùng volume vẫn xác minh được đủ năm nguồn của neo cũ.

Phép đo k6 sau khi Execution phục hồi dùng `GET /audit-entries`, 2 người dùng ảo trong 30 giây.
Cả 56/56 yêu cầu trả HTTP 200, tỷ lệ lỗi 0%, p95 159,12 ms. Số này đo đường đọc Audit trên
stack local sau phục hồi. Thời gian phục hồi Execution lấy riêng từ kịch bản F4 trong bảng trên.

### Nghiệm thu thông báo từ hợp đồng ký thật ngày 07/12

Hợp đồng `B010-2026-0003` đạt 10/10 bước, lên `ACTIVE` và Execution nhận đủ 4 mốc.
Execution gửi dữ kiện đã ký để Decision chấm mốc đầu tiên. Kết quả `HOLD` tạo một sự kiện
`decision.made` với UUID `51be4536-2c91-4207-a19a-32bf6767d735`. Hai mã băm trong sự kiện khớp với
hồ sơ Decision. Hai thành viên được phân công nhận mỗi người một thông báo. Hai tài khoản ngoài
danh sách nhận 0. Giao lại cùng UUID qua RabbitMQ giữ nguyên các số đếm và Audit chỉ có một mục.
Kiểm toán viên xác minh đủ 7/7 chuỗi và tải được CSV có mục truy vết. Mốc ký trước khi công bố
điều khoản chấm trả HTTP 409 `SIGNED_FACTS_UNAVAILABLE`. [Audit #20](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/pull/20)

### Nghiệm thu Payment → Audit ngày 08/12

Payment dùng nhánh `feat/tv5-payment-settlement-events` tại `f8a2303`. Lượt kiểm dùng Payment Outbox,
RabbitMQ và PostgreSQL riêng, cùng consumer Audit tại `a39b844`. Nguồn tạo lệnh chi dùng fixture có
reservation đã xác nhận. Bank Simulator chạy hai cấu hình để tạo kết quả thành công và thất bại.
Ca tích hợp nạp bản biên dịch của Audit từ repo cùng cấp và kiểm thông báo trực tiếp qua Audit service.

| Sự kiện | UUID | `u-finance` | `u-owner` | Mục nhật ký sau phát lại |
| --- | --- | ---: | ---: | ---: |
| `payment.settled` | `ce55cf58-7776-4538-8c1f-e4a2c9804924` | 1 | 0 | 1 |
| `payment.failed` | `fec82a45-aa88-4ca4-895a-4048845c8bbc` | 1 | 0 | 1 |

`u-finance` là người duyệt gửi lệnh. Payment lưu ID này trong ý định chuyển khoản và gửi lại qua
`recipientIds` khi ghi kết quả. `u-owner` cùng tổ chức và ngoài danh sách. Sau khi khởi động lại
consumer, RabbitMQ xác nhận hai bản phát lại cùng UUID. Số thông báo vẫn là 1 và 0 cho mỗi sự kiện,
nhật ký giữ đúng một mục mỗi UUID và chuỗi băm hợp lệ. Đạt 8/8 ca, gồm 7 ca Payment và 1 ca qua
RabbitMQ tới Audit. Bằng chứng nằm trong `btl-backend-audit/.data/tv6-2026-12-08-payment-proof.json`
và `tv6-2026-12-08-payment-tests.log`.

Payment `becbfef` đã có S4 và settlement trên `main`. Repo cha `f3dc66b` chạy Bank Simulator trong
cùng container Payment. Quy tắc trên Payment `main` chọn người duyệt tài chính gửi lệnh làm người
nhận. Nếu nhóm muốn gửi cho các thành viên được phân công mốc, TV5 cần chốt danh sách được lưu cùng
lệnh chi.
[Payment #15](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/pull/15) · [Payment #16](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/pull/16) · [Payment #17](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/pull/17)

### Quy tắc người nhận trên Contract và Signing main ngày 08/12

| Sự kiện | Người nhận do service nguồn ghi vào phong bì v1 |
| --- | --- |
| `contract.review_requested` | Thành viên đã lưu bên nhà cung cấp. |
| `contract.agreed` | Thành viên đã lưu của hợp đồng, trừ tài khoản thực hiện thao tác chuyển sang `AGREED`. |
| `evidence.verified`, `evidence.rejected` | Tài khoản đã yêu cầu xác minh trong sự kiện `verification.requested`. Yêu cầu thiếu tài khoản dùng danh sách rỗng. |

Đối chiếu từ Contract `2b4050f` và Signing `d93f550`. Audit gửi theo `data.recipientIds` và dùng UUID
sự kiện để chống trùng.

### Nghiệm thu tích hợp trên main ngày 08/12

Stack `tv6-final` chạy repo cha `f3dc66b`, Contract `2b4050f`, Signing `d93f550`, Execution `e6d2a0c`,
Decision `f4dee75`, Payment `becbfef`, Audit `4effb1c` và Identity `0ed8799`. Contract, Decision, Audit
và gateway build từ Dockerfile của từng repo. Signing và Payment dùng bản biên dịch từ `main` trên
lớp dependency sẵn có với manifest và lockfile giữ nguyên. Execution và Identity cập nhật ma trận
quyền trên lớp runtime có cùng mã nghiệp vụ.

Hợp đồng demo `B010-2026-0006` đạt 10/10 bước và Execution nhập đủ 4 mốc. Ca thử chờ Contract chuyển
`ACTIVE` sau khi Signing xử lý tác vụ nền. Hai mốc đầu dùng điều kiện đã ký và chính sách chi tự động
được ghi trong gói ký. Decision trả `RELEASE`, Execution báo đủ điều kiện chi và Payment trả HTTP 201
cho cả hai lệnh do `finance@novaan.vn` tạo. Lượt đối chứng `B010-2026-0005` có cùng kết quả Decision,
còn tài khoản tài chính chưa được phân công bị trả 403 `CONTRACT_ACCESS_DENIED` khi tạo lệnh.

Bank Simulator mặc định trả kết quả chậm hơn timeout của Payment. Hai lượt gửi lệnh đều nhận
HTTP 504 `UPSTREAM_TIMEOUT:bank-simulator`. Gọi reconcile nhận HTTP 200 và lần lượt chốt `SETTLED`
cho mốc 1, `FAILED` cho mốc 2.

| Sự kiện | UUID | Tài khoản nhận một thông báo mỗi người |
| --- | --- | --- |
| `contract.review_requested` | `c0aa2dae-4d50-4e58-aca4-51699c345495` | `u-supplier` |
| `contract.agreed` | `789b5aff-3606-415c-9414-b05dfee28d4b` | `u-supplier`, `u-novaan-controller`, `u-novaan-finance` |
| `evidence.verified` | `cf296944-1f32-4208-9a85-efbb0c93c825` | `u-owner` |
| `evidence.rejected` | `dca6fa60-a8a0-4662-91a0-e00bbd78986c` | `u-owner` |
| `payment.settled` | `0dc471b0-644d-4d0c-aca8-1cc432408225` | `u-novaan-finance` |
| `payment.failed` | `7e1a509c-12de-4f53-857d-3957d47ef29b` | `u-novaan-finance` |

Hai ca Signing dùng tài liệu tải lên và phong bì `verification.requested` mẫu để kích hoạt job xác
minh của Signing. Signing phát kết quả qua RabbitMQ. Qua gateway, mỗi tài khoản ngoài danh sách đã
thử nhận 0 thông báo. Phát lại từng UUID vào `audit.all` giữ nguyên số thông báo và đúng một mục nhật
ký mỗi sự kiện. Audit xác minh 7/7 chuỗi. Kết quả local nằm trong
`btl-backend-audit/.data/tv6-2026-12-08-main-acceptance.json` và `tv6-2026-12-08-main-signed.json`.

Lượt kiểm nộp chứng từ qua API trên stack này dùng tài khoản `supplier@phuminh.vn` và mốc
`B010-2026-0004:4`, đang chờ `WARRANTY_COMPLETED`. `POST /api/v1/documents/evidence` qua gateway
trả HTTP 404, nên lượt chạy dừng ở bước tải PDF thử. Signing `main` tại `d93f550` thiếu route nhận
tệp theo mốc. Signing #22 thêm route này và dùng Execution để kiểm phạm vi. Compose #47 bổ sung
`EXECUTION_URL` cho Signing. Khi hai PR được triển khai, chạy lại từ bước tải tệp, rồi nộp mốc và
kiểm `evidence.verified` theo UUID ở tài khoản nhà cung cấp và tài khoản đối chứng.
[Signing #22](https://github.com/Tunhoclaptrinh/smart-contract-services-signing/pull/22) · [Compose #47](https://github.com/Tunhoclaptrinh/smart-contract-services/pull/47)

Lượt đối chứng trên stack riêng dùng hai module tài liệu biên dịch từ Signing #22 (`19af373`) và
`EXECUTION_URL` theo Compose #47 (`3a9f3cc`). Tài khoản `supplier@phuminh.vn` tải một PDF demo vào
mốc trên qua `POST /documents/evidence` rồi gọi `POST /milestones/{id}/evidence/batch`. Hai lệnh
đều trả HTTP 201. Execution phát yêu cầu xác minh và Signing phát `evidence.verified` với UUID
`ffc80686-1852-444b-b708-f028b1f35651`. Audit ghi một thông báo cho `u-supplier`, 0 cho `u-owner`
và xác minh 7/7 chuỗi. Kết quả local ở `btl-backend-audit/.data/tv6-main-evidence-upload.json`.
Tab Thông báo của nhà cung cấp hiện đúng mục xác minh này ở 1280 px và 390 px. Ảnh local nằm trong
`btl-backend-audit/.data/tv6-evidence-verified-browser/`.
Cấu hình thử dùng riêng cho lượt này. Khi hai PR lên `main`, chạy lại ca nộp PDF trên bản tích hợp.
Ca từ chối qua nghiệp vụ cần tình huống đầu vào khiến Signing phát `evidence.rejected`.

### Nghiệm thu giao diện sau khi tích hợp

Web `a9cb2fb` đã mở tạo lệnh chi theo mã mốc Execution. Stack riêng dùng cấu hình Compose `2031ff4`,
Signing `46e4b43` với hai module tài liệu biên dịch từ bản có cùng mã nguồn `19af373`, Execution `e6d2a0c`,
Decision `f4dee75`, Payment `becbfef` và Audit `4effb1c`. Hợp đồng `B010-2026-0007` đạt 10/10 bước trên
runtime Contract `2b4050f` đang chạy và Execution nhập đủ bốn mốc.

Tài chính `finance@novaan.vn` mở từng mốc ở `/approvals/B010-2026-0007/1` và `/approvals/B010-2026-0007/2`,
bấm lập lệnh và chuyển tiền trên web. Hai lần tạo lệnh trả HTTP 201. Hai lượt gửi đến Bank Simulator
trả HTTP 504 do timeout, sau đó nút **Đối soát** trả HTTP 200 và hiển thị trạng thái cuối.

| Mốc | Trạng thái đối soát | UUID sự kiện | Thông báo tài chính / chủ hợp đồng |
| --- | --- | --- | ---: |
| `B010-2026-0007:1` | `SETTLED` | `ce1af739-518a-4711-9d38-f12679221b8c` | 1 / 0 |
| `B010-2026-0007:2` | `FAILED` | `729cb5e4-1725-4ac6-b06b-7cc2c563c0a1` | 1 / 0 |

Mỗi mốc lưu đúng một lệnh. Audit xác minh 7/7 chuỗi. Kết quả local ở
`btl-backend-audit/.data/tv6-main-payment-browser.json`, ảnh trong `tv6-main-payment-browser/`.
Hai lệnh minh họa đối soát từ giao diện. Bảng số liệu F2 cần chạy đúng kịch bản đo của nhóm.

Với chứng từ, nhà cung cấp chọn PDF demo và bấm **Nộp chứng từ** ở `/submissions/B010-2026-0007/4`.
Hai API tải và nộp tệp đều trả HTTP 201. Signing ghi `VERIFIED` và phát `evidence.verified` với UUID
`445254c6-5504-44d0-b93a-cfd35ca16a73`. Nhà cung cấp nhận một thông báo, chủ hợp đồng nhận 0 và Audit
ghi đúng một mục truy vết. Thông báo mang đúng mã xác minh trên web ở 1280 px và 390 px. Kết quả local ở
`btl-backend-audit/.data/tv6-main-evidence-browser.json`, ảnh trong `tv6-main-evidence-browser/` và
`tv6-main-evidence-notice-confirmed/`.

Ca lỗi dùng mốc demo `B010-2026-0005:4` để mô phỏng Signing không đọc được tệp vừa tải lên.
Hai API tải và nộp tệp đều trả HTTP 201. Signing phát `evidence.rejected` với lý do `DOCUMENT_CHANGED`
và UUID `6ad7a232-7d37-41be-938d-faee268d0329`. Nhà cung cấp nhận một thông báo, chủ hợp đồng nhận 0.
Audit xác minh 7/7 chuỗi. PDF demo được đưa lại đúng vị trí sau lượt thử. Kết quả local ở
`btl-backend-audit/.data/tv6-main-evidence-fault.json`.

## Lập trình Web nâng cao · Kiểm thử và hiệu năng

Các màn TV6 đọc theo quyền của phiên đăng nhập. Kiểm toán viên có thể đọc nhật ký toàn hệ và xác minh chuỗi. Kiểm soát viên chỉ đọc mục của tổ chức. Màn Ngoại lệ đọc `GET /exceptions` theo phạm vi hợp đồng. API này đã vào Execution main. Tải CSV ở `GET /audit-entries/export` dùng quyền xuất và quyền đọc nhật ký, giữ trường truy vết, giới hạn 10.000 dòng và vô hiệu hóa công thức trong ô dữ liệu. [Execution #11](https://github.com/Tunhoclaptrinh/smart-contract-services-execution/pull/11)

Với Execution main, chủ hợp đồng tìm được mốc demo có đề xuất và chuỗi tiền `"1000000"`. Tài khoản
nhà cung cấp bị chặn HTTP 403. Kiểm tra build web ở 390 px đo 0 px tràn ngang. [Web #76](https://github.com/Tunhoclaptrinh/smart-contract-web/pull/76)

Web `cd9c934` đạt 46/46 ca Audit trong bốn tệp kiểm thử với lệnh
`pnpm exec vitest run src/features/audit --pool=threads --maxWorkers=1`. Trên máy Windows thử nghiệm,
lượt đầu dùng worker mặc định hết thời gian chờ khi khởi tạo ba tiến trình. Lượt dùng worker threads
chạy đủ bốn tệp.

Bộ kiểm thử ngày 03/12 đạt 8/8 ca của service audit. Bộ test chassis và công cụ đạt 79/83 ca, 4 ca phụ thuộc môi trường PostgreSQL hoặc RabbitMQ được bỏ qua trong lượt chạy mặc định. Lượt tích hợp Docker ở bảng trên kiểm chứng riêng đường qua cả PostgreSQL và RabbitMQ.

Ngày 08/12, bộ test Audit tại `a39b844` đạt 11/11 ca với Node.js 24.19.0. Công cụ V8 ghi độ phủ
JavaScript đã biên dịch cho ba module `audit-service`, `anchor-attestations` và `broker-queues`.
Kết quả chung là 91,47% dòng, 82,43% nhánh và 97,47% hàm. Riêng `broker-queues` đạt 17,78% dòng.
HTTP smoke chạy `main.js` trong tiến trình con và báo cáo độ phủ của lượt này chỉ liệt kê ba module trên.
Chạy lại từ `btl-backend-audit/service` sau khi build và dùng môi trường test cục bộ.

```powershell
node --experimental-test-coverage --test-coverage-include='dist/*.js' --test test/*.test.mjs
```

Màn Nhật ký đã nối API CSV. Lượt kiểm bằng Chrome ngày 03/12 tải được 223 dòng theo bộ lọc `identity` và xác nhận tài khoản chỉ có quyền đọc bị vô hiệu nút tải ở 1280 px và 390 px. Ba ca kiểm riêng của chức năng tải CSV đều đạt. Sau khi cho chú thích Tổng quan xuống dòng, bộ kiểm mobile đạt 21/21 route, gồm Nhật ký và Tổng quan với 0 px tràn ngang.

PR giao diện #38 đã merge cùng kịch bản bấm thử và ảnh 1280 px, 390 px. PR web #73 bổ sung hoạt động gần đây theo quyền, chi tiết chuỗi có thể mở rộng và liên kết đến ngoại lệ theo mốc. Lượt kiểm giao diện đạt 67/67 test audit và phân quyền. Bốn kịch bản chạy qua Docker ở cả 1280 px và 390 px. Cả 6 màn kiểm toán đo được 0 px tràn ngang ở 390 px. Postman `TV6 — Audit` ngày 04/12 đạt 14/14 request và 27/27 phép kiểm, gồm tải CSV theo nguồn và hai ca lỗi. [PR web #73](https://github.com/Tunhoclaptrinh/smart-contract-web/pull/73) · [Kịch bản và ảnh](https://github.com/Tunhoclaptrinh/smart-contract-web/blob/main/docs/kich-ban/tv6-audit-workspace.md) · [Postman #32](https://github.com/Tunhoclaptrinh/smart-contract-services/pull/32)

Kết quả Lighthouse dưới đây là số đo lịch sử, lấy trung vị ba lần trên mỗi bản build với cùng fixture và cache JavaScript trống.

| Bản build | Performance | LCP | TBT | CLS | JS tải để mở Tổng quan |
| --- | ---: | ---: | ---: | ---: | ---: |
| Nạp tĩnh các màn audit | 50 | 5.511 ms | 965 ms | 0,00003 | 599.061 B |
| Tách các route audit thành bundle lazy | 50 | 5.639 ms | 921 ms | 0,00003 | 600.769 B |

Trong mẫu này, TBT giảm khoảng 44 ms, LCP tăng khoảng 127 ms và tổng JS tải tăng khoảng 1,7 kB. Riêng tài nguyên JavaScript khai báo trong HTML giảm từ 595.108 xuống 593.483 byte gzip. Đây là số đo trên fixture local, với Lighthouse 13.6.0 và Chrome Headless Shell.

### Tái lập số đo ngày 04/12

Chạy Lighthouse 13.6.0 ở chế độ mobile trên bản build `98223c6`, Vite Preview tại `127.0.0.1:4178` và gateway Docker local. Dùng tài khoản demo `AUDITOR`, Chromium headless với profile mới mỗi lần và giữ phiên đăng nhập khi đo. Cả ba lượt mở đúng `/audit/overview` và nhận HTTP 200 từ `/api/v1/audit/overview`.

| Lượt | Performance | LCP | TBT | CLS | JS truyền tải |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 48 | 1.685 ms | 10.254 ms | 0,250 | 712.204 B |
| 2 | 43 | 4.292 ms | 806 ms | 0,250 | 712.204 B |
| 3 | 41 | 4.470 ms | 835 ms | 0,250 | 712.204 B |
| Trung vị từng chỉ số | 43 | 4.292 ms | 835 ms | 0,250 | 712.204 B |

Lượt đầu có TBT cao hơn hai lượt sau. CLS xấp xỉ 0,25 qua cả ba lượt cho thấy bố cục còn dịch chuyển khi tải trang. Số liệu này mô tả bản build hiện tại với dữ liệu Docker local. Bảng trước đó dùng fixture cho phép đo nạp tĩnh và tải lười.

React Profiler trên cùng commit, Windows và Node v24.19.0 ghi 5 commit của `ActivityLogPage`, tổng `actualDuration` 2.986,34 ms và commit dài nhất 1.743,87 ms. Test benchmark trả cả 1.000 bản ghi giả lập trong một trang, còn API thật mặc định trả 20 mục mỗi trang. Con số đo thời gian render trong môi trường Vitest với DOM giả lập. Hai ca được chọn chạy đều đạt.

Từ repo web, chạy các lệnh sau để tái lập và lưu số đo Profiler.

```powershell
$env:PERF_PROFILER_OUT = '../btl-backend-audit/.data/tv6-dec04-audit-profiler.json'
pnpm.cmd exec vitest run src/features/perf/profiler.bench.test.tsx -t 'ActivityLogPage|ContractListPage' --pool=threads --maxWorkers=1
```

## Kịch bản trình bày TV6 trong 3 phút

| Thời lượng | Thao tác và điều cần giải thích |
| --- | --- |
| 45 giây | Đăng nhập kiểm toán viên, mở Tổng quan và Nhật ký. Chọn nguồn, mở một bản ghi và chỉ ra `requestId`, `hash`, `prevHash`. Tải CSV theo nguồn đang chọn. |
| 45 giây | Mở Toàn vẹn, bung đầu một chuỗi và bấm kiểm lại. Giải thích audit tính lại băm từng mục và so liên kết với mục trước. Trên stack có bản Audit ký neo, tạo neo bằng tài khoản quản trị hệ thống và dùng tài khoản kiểm toán viên đối chiếu `attestation: VERIFIED` qua API xác minh. |
| 45 giây | Đăng nhập quản trị hệ thống, mở DLQ. Giải thích ba lần thử và cách phát lại về queue gốc. Dùng queue thử riêng nếu cần demo phát lại. Nếu danh sách trống, dùng UUID và số liệu đã lưu trong sổ thí nghiệm. |
| 45 giây | Trình bày số liệu đối chứng và lượt dừng execution. Giải thích lý do hợp đồng ký vẫn lên `ACTIVE` khi consumer dừng, cách kiểm mất hợp đồng và cách đối chiếu tin lỗi theo UUID. Dùng số đo đúng nhãn trong bảng thí nghiệm. |

Ca phân quyền để chuẩn bị vấn đáp. Tài khoản `SYSTEM_ADMIN` có thể mở DLQ và bị chặn xuất nhật ký. `ADMIN_AUDITOR` đọc nhật ký theo tổ chức và bị chặn xác minh toàn hệ. `AUDITOR` đọc toàn hệ và xác minh chuỗi. Có thể tái lập lệnh HTTP với thư mục Postman `TV6 — Audit`.

## Nguồn để ghép báo cáo và demo

- Các PR Audit về sự kiện Decision/Payment, F4 với xác nhận thiết bị và ký neo đã merge. Repo cha
  có volume bền cho kho khóa Signing. [Audit #15](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/pull/15) · [Audit #16](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/pull/16) · [Audit #17](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/pull/17) · [Compose #39](https://github.com/Tunhoclaptrinh/smart-contract-services/pull/39)

- Kịch bản F4, số liệu chi tiết, chạy Postman và đối chiếu phiên bản nằm trong [sổ thí nghiệm TV6 của audit](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/blob/main/service/experiments/TV6.md).
- Kịch bản bấm thử, ảnh giao diện và kiểm tra phân quyền nằm trong [PR web #38](https://github.com/Tunhoclaptrinh/smart-contract-web/pull/38).
- Công cụ F4, ca mô phỏng và chứng cứ thông báo tranh chấp nằm trong [PR audit #10](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/pull/10).
- Consumer sự kiện nghiệp vụ và xuất CSV đã merge qua [PR audit #11](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/pull/11). Nút tải CSV đã merge qua [PR web #59](https://github.com/Tunhoclaptrinh/smart-contract-web/pull/59).
