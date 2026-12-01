# Service `signing`

Thẻ của service: AI và người đọc tệp này trước khi sửa mã. Chủ service cập nhật nó **trong cùng
commit** với mã theo luật ở mục 4 của `CLAUDE.md` (CI `pnpm check:docs` nhắc khi quên).

## Thông tin

| | |
| --- | --- |
| Chủ | TV3 |
| Cổng mặc định | 3004 (`bootstrapService({ port: 3004 })`; trong compose là 3000) |
| Database | `signing` (tài khoản `signing`, `infra/postgres-init.sql`), `PG_SCHEMA=signing` |
| Gọi qua gateway | `/api/v1/documents`, `/api/v1/signing-sessions`, `/api/v1/verifications`, `/api/v1/public/verify` (`gateway/routes.json` của repo cha) |
| Thẻ nhiệm vụ | `docs/nhiem-vu/TV3.md` |

## Sơ đồ mã

| Tệp | Làm gì |
| --- | --- |
| `audit.ts` | Tạo bản ghi audit đầy đủ metadata cho `Repository.mutate`/`transact` |
| `signing.dto.ts` | DTO có class-validator, kiểm kiểu, whitelist, người ký lồng nhau |
| `main.ts` | Đăng ký module, guard xác thực và phân quyền, khởi động service cổng 3004 |
| `crypto.ts` | Băm SHA-256, tạo và kiểm chứng chữ ký Ed25519 (`LocalSigningProvider`), canonical JSON |
| `multipart.ts` | Đọc `multipart/form-data` không phụ thuộc ngoài, kiểm giới hạn kích thước |
| `documents.controller.ts` | Tải tài liệu, đọc metadata và nội dung, lưu vị trí ký |
| `documents.service.ts` | Kho tệp SHA-256, lưu vị trí theo trang, kiểm giới hạn PDF, đóng băng văn bản |
| `contract-pdf.ts` | Dựng PDF A4 có tiếng Việt từ snapshot hợp đồng và các mốc thanh toán |
| `signing.controller.ts` | Chuẩn bị và tạo phiên, xem phiên, ký theo lượt và xác nhận thiết bị |
| `signing.service.ts` | Điều phối Saga S1 + bù trừ ngược, ký theo thứ tự (BR-A09, A10), gọi simulator (3 s + circuit breaker), đối soát `PENDING_PROVIDER`, kích hoạt + phát `contract.activated` (S2) |
| `verifications.controller.ts` | `POST /verifications` (202), `GET /verifications/:id`, `GET /public/verify` (`@Public()`) |
| `verifications.service.ts` | Xác minh bất đồng bộ (chứng thư, thu hồi, dấu thời gian, hoá đơn mô phỏng), lưu bằng chứng (BR-A12), phát `evidence.verified` / `evidence.rejected` |
| `simulator/main.ts` | Tiến trình nhà cung cấp ký mô phỏng độc lập (cổng 3200), hỗ trợ `SIMULATOR_DELAY_MS` và `SIMULATOR_FAIL_RATE` |

## Sơ đồ luồng

1. **Saga S1 (`POST /signing-sessions`)**: ghi hồ sơ khôi phục trước khi đọc `version` (`GET /contracts/{id}`) và gửi chuyển trạng thái `LOCK` (`AGREED → SIGNING`, kèm `version` và header `Idempotency-Key: <sagaId>:START_SIGNING`; nếu `409 VERSION_CONFLICT` thì đọc lại `version` và thử lại tối đa 1 lần). Sau `LOCK`, gọi `GET /contracts/{id}` và `GET /contracts/{id}/package` để lấy `signers` và `snapshot`. Đóng băng tài liệu và cập nhật hồ sơ khôi phục trong một giao dịch. Tạo phiên và đánh dấu hồ sơ hoàn tất trong một giao dịch khác. Nếu gặp lỗi hoặc tiến trình dừng giữa các bước, signing hoàn tác khoá tệp, rồi đọc lại `version` và gửi `UNLOCK` (`Idempotency-Key: <sagaId>:COMPENSATE_SIGNING`). Job thử lại hồ sơ quá hạn. Thời gian chờ khôi phục mặc định là 60 giây, cấu hình qua `S1_RECOVERY_DELAY_MS`. Khi TV2 chưa xác nhận bù trừ, API trả `503 SAGA_COMPENSATION_PENDING`.
2. **Ký theo lượt (`POST /signing-sessions/{id}/steps/{n}/sign`)**: Kiểm tra `Idempotency-Key`, quyền người ký (`403 NOT_ASSIGNED_SIGNER`), thứ tự lượt (`409 NOT_YOUR_TURN`), toàn vẹn văn bản (`409 DOCUMENT_CHANGED`). Gọi `simulator` với timeout 3s + circuit breaker; nếu chậm/tắt thì trả `202 PENDING_PROVIDER` để job đối soát hoàn tất sau.
3. **Saga S2 (lượt ký cuối)**: Ghi chữ ký cuối, niêm phong và lưu yêu cầu kích hoạt trong cùng giao dịch → đọc `version` (`GET /contracts/{id}`) và gọi `contract` (`ACTIVATE`: `SIGNING → ACTIVE`, chỉ truyền `{ action: "ACTIVATE", version }` cùng `Idempotency-Key: <sagaId>:ACTIVATE`, thử lại tối đa 1 lần khi `409 VERSION_CONFLICT`) → ghi `contract.activated` (`SCW_CONTRACT_PACKAGE_V1`, bổ sung `parties.*.name` fallback và `ruleSet`) vào outbox và hoàn tất phiên. Job thử lại yêu cầu kích hoạt đang chờ với cùng khóa chuyển trạng thái.

## Dữ liệu sở hữu

| Collection | Ý nghĩa | Khai báo trong `packages/contracts/resources.json`? |
| --- | --- | --- |
| `documents` | Văn bản và tệp: phiên bản, mã băm SHA-256, niêm phong | nội bộ service |
| `signing` | Phiên ký và các lượt ký theo thứ tự | nội bộ service |
| `signing-activations` | Yêu cầu kích hoạt S2 đang chờ sau khi đã lưu chữ ký cuối và niêm phong | nội bộ service |
| `signing-requests` | Yêu cầu gửi nhà cung cấp ký, trạng thái `PENDING_PROVIDER` để đối soát | nội bộ service |
| `verifications` | Kết quả xác minh chữ ký/chứng từ kèm bằng chứng (BR-A12) | nội bộ service |
| `saga-log` | Nhật ký S1 và hồ sơ `S1_RECOVERY` gồm trạng thái, hạn đối soát và dữ liệu hoàn tác tài liệu. Token chuyển tiếp được xoá khi hoàn tất | nội bộ service |
| `outbox` | Sự kiện chờ phát (`contract.activated`, `evidence.verified`, `evidence.rejected`) | chassis |
| `idempotency-keys` | Khoá idempotency cho lượt ký (`@Idempotent()`) | chassis |

## Endpoint

| Phương thức, đường dẫn | Quyền | Lỗi nghiệp vụ |
| --- | --- | --- |
| `GET /signing-sessions` | `signing:verify`; tổ chức sở hữu hoặc người được gán ký | 403 khi thiếu quyền; chỉ trả tóm tắt, không trả proof |
| `GET /signing-sessions/contracts/{id}/setup` | `signing:sign` | 404 `CONTRACT_NOT_FOUND` |
| `POST /signing-sessions/contracts/{id}/document` | `documents:upload` | 404 `CONTRACT_NOT_FOUND`, 409 `CONTRACT_PACKAGE_REQUIRED` |
| `PUT /documents/{id}/signature-positions` | `documents:upload` và cùng tổ chức | 400 `INVALID_SIGNATURE_POSITIONS`, `INVALID_PDF`, `SLOT_OVERLAP`, 409 `DOCUMENT_FROZEN` |
| `GET /signing-sessions/{id}/steps/{n}/challenge` | `signing:sign` và đúng người được gán | 403 `NOT_ASSIGNED_SIGNER`, 404 `DEVICE_CHALLENGE_NOT_FOUND` |
| `POST /signing-sessions/{id}/steps/{n}/challenge` | `signing:sign` và đúng người được gán | 409 `DEVICE_CHALLENGE_EXPIRED`, 422 `DEVICE_CODE_INVALID` |
| `POST /documents` | `documents:upload` | 415 `UNSUPPORTED_MEDIA_TYPE`, 413 `FILE_TOO_LARGE` (BR-A11) |
| `GET /documents/{id}` | `documents:read` và cùng tổ chức hoặc được gán ký | 403 `DOCUMENT_ACCESS_DENIED`, 404 `DOCUMENT_NOT_FOUND` |
| `GET /documents/{id}/content` | `documents:download` và cùng tổ chức hoặc được gán ký | 404 `DOCUMENT_NOT_FOUND`, 409 `DOCUMENT_CHANGED` (BR-A10) |
| `POST /signing-sessions` | `signing:sign` và được TV2 cho phép khoá hợp đồng | 409 `CONTRACT_NOT_AGREED`, 409 `SIGNING_ALREADY_EXISTS`, 503 `SAGA_COMPENSATED` hoặc `SAGA_COMPENSATION_PENDING` |
| `GET /signing-sessions/{id}` | `signing:verify` và cùng tổ chức hoặc được gán ký | 404 `SIGNING_NOT_FOUND` |
| `POST /signing-sessions/{id}/steps/{n}/sign` | người được gán (`Idempotency-Key`) | 403 `NOT_ASSIGNED_SIGNER`, 409 `NOT_YOUR_TURN`, `ALREADY_SIGNED`, `DOCUMENT_CHANGED` hoặc `INVALID_SIGNATURE_PROOF` (BR-A09, A10) |
| `POST /signing-sessions/{id}/steps/{n}/reject` | người đang đến lượt thứ 2 trở đi, trừ người tạo phiên (`Idempotency-Key`) | 400 lý do thiếu hoặc quá 500 ký tự, 403 `NOT_ASSIGNED_SIGNER` hoặc `SIGNING_REJECTION_NOT_ALLOWED`, 409 `NOT_YOUR_TURN` hoặc `ALREADY_SIGNED` |
| `POST /signing-sessions/{id}/correct` | người tạo phiên (`Idempotency-Key`) | 400 nếu PDF không hợp lệ hoặc thiếu trang có vị trí ký, 403 khác người tạo, 409 nếu lượt hiện tại chưa bị từ chối hoặc PDF không thay đổi |
| `POST /verifications` | `signing:verify` và có quyền đọc văn bản hoặc phiên | 404 nếu văn bản hoặc phiên chưa tồn tại, 422 `NOTHING_TO_VERIFY` |
| `GET /verifications/{id}` | `signing:verify` và cùng tổ chức yêu cầu xác minh | 404 `VERIFICATION_NOT_FOUND` |
| `GET /public/verify?hash=` | `@Public()` | 400 `INVALID_HASH`. Hash khớp nhiều bản đã niêm phong, toàn vẹn và có proof tin cậy trả `VALID` kèm `multipleMatches: true` |

## Sự kiện

Từ chối ký lưu lý do và thời điểm, ghi audit, đóng toàn bộ yêu cầu đang chờ và chuyển phiên sang `CHANGES_REQUIRED`. Chữ ký của phiên mất hiệu lực và được giữ để xem lịch sử. API từ chối ký tiếp, từ chối lần nữa hoặc nhận kết quả ký đến muộn cho phiên đang yêu cầu sửa. API xác minh chữ ký trả `SIGNING_SIGNATURES_VOID` cho bản đã bị từ chối hoặc thay thế.
Người tạo phiên được ghi bằng `createdByUserId`. Phiên cũ tra lại người tạo từ audit `CREATE_SIGNING_SESSION`. Người ký từ lượt thứ 2 trở đi, đang đến lượt và khác người tạo phiên được từ chối.

Sửa và gửi lại yêu cầu PDF chính có SHA-256 khác với bản đang sửa và các bản đã bị thay thế. Một giao dịch đóng băng PDF mới, khóa phiên cũ, tạo phiên mới với danh sách người ký, thứ tự và vị trí giữ nguyên, rồi phát `signing.step_ready` cho lượt đầu. Hai phiên liên kết qua `previousSessionId` và `supersededBySessionId`. Saga kích hoạt tiếp tục dùng hợp đồng đang ở `SIGNING`.

| Phát | Nhận |
| --- | --- |
| `contract.activated` (kèm `ContractPackageV1`) | `verification.requested` |
| `signing.step_ready` cho lượt đầu của phiên mới và khi mở lượt tiếp theo | |
| `evidence.verified`, `evidence.rejected` | |

## Rà soát nghiệp vụ

- BR-A10 vẫn xác minh nội dung theo SHA-256. Khi cùng byte xuất hiện trong nhiều văn bản còn nguyên vẹn, tra cứu công khai trả kết quả chung và ẩn trường định danh hợp đồng để tránh gán nhầm.
- Khi ký và xác minh lại, chữ ký cục bộ đối chiếu với kho khóa người ký trong `TRUST_DIR`. Tra cứu khóa trong lúc xác minh chỉ đọc. Chữ ký `REMOTE_CA` phải khớp `SIGNER_KEY_FINGERPRINT` do người vận hành cấu hình độc lập. Thiếu khóa tin cậy hoặc proof dùng khóa khác thì trả `INVALID_SIGNATURE_PROOF`.
- Route có `RequirePermission`; metadata và nội dung tài liệu giới hạn theo tổ chức hoặc người được gán ký, kết hợp quyền của ma trận nền. Quyền đọc/tải của vai trò `SUPPLIER` cần đồng bộ qua nhánh nền. Kết quả xác minh giới hạn theo tổ chức yêu cầu.
- Khi bù trừ gọi contract thất bại, lưu saga-log `PENDING`, trả `SAGA_COMPENSATION_PENDING`, job thử lại; không báo đã bù trừ thành công khi TV2 chưa xác nhận.
- Job xác minh còn `VERIFYING` được tiếp tục sau restart. Cấp phát sự kiện được chặn nếu job đã hoàn tất.

### Cấu hình tích hợp và dữ liệu mô phỏng

- Khi đặt `SIGNER_URL`, cần đặt `SIGNER_KEY_FINGERPRINT` bằng SHA-256 dạng hex chữ thường của khóa công khai SPKI PEM đã xác nhận. Cấu hình simulator với `SIMULATOR_PRIVATE_KEY_FILE` trỏ tới khóa Ed25519 được tạo riêng để khóa không đổi sau restart. Khóa riêng được cấp cho simulator qua tệp. Giữ kho `TRUST_DIR` qua restart để kiểm lại chữ ký cục bộ đã lưu.
- `CONTRACT_URL` trỏ đến TV2. `signing` đọc hợp đồng qua `GET /contracts/{id}` (lấy `title`, `state`, `version`, `organizationId`, `supplierId`, `signers`/`members`) và `GET /contracts/{id}/package` (lấy `ContractPackage` terms khi ở `AGREED`/`SIGNING`/`ACTIVE`). Chuyển trạng thái gọi `POST /contracts/{id}/transitions` với body đúng `{ action: "LOCK" | "UNLOCK" | "ACTIVATE", version }` và header `Idempotency-Key`; nếu gặp `409 VERSION_CONFLICT`, `signing` đọc lại `version` và thử lại tối đa 1 lần.
- Bước TV2 tải hợp đồng gọi `POST /documents` rồi chuyển đến `/contracts/:contractId/sign-positions?documentId=...`. Người dùng có thể lưu vị trí trên bản nháp. TV3 chỉ tạo phiên khi hợp đồng đã chốt. Vị trí dùng tỉ lệ chuẩn hóa gốc trên-trái, lưu với văn bản và được đưa vào payload khi ký. PDF hiển thị ô trên web, còn tệp tải xuống giữ nguyên byte đã băm. DOCX tải và ký theo lượt, muốn đặt vị trí trực quan thì dùng bản PDF.
- Nếu đã có tệp chính, S1 dùng tệp đó. Nếu chưa gắn tệp và snapshot hợp lệ, service dựng PDF từ điều khoản đã chốt. `SIGNING_DEMO_MODE=1` chỉ cho phép thiếu snapshot trong test.
- Web ký trực tiếp. API simulator vẫn hỗ trợ `deviceApproval: true` cho ca kiểm thử xác nhận bằng mã, với hạn 5 phút và tối đa 5 lần sai.
- Mock TV2 kiểm tra đúng schema `GET /contracts/{id}`, `GET /contracts/{id}/package`, `POST /contracts/{id}/transitions` (bắt buộc `version`, từ chối trường lạ như `sagaId`, lưu dấu `Idempotency-Key` cho khôi phục/bù trừ). TV1 và TV2 cần chốt xác thực nội bộ cho job thử lại sau khi token người dùng hết hạn.
- Với `BUS_URL`, queue `signing.verifications` nhận `verification.requested` từ execution. Khóa theo ID sự kiện trong bản ghi job giúp nhận lại cùng message mà không tạo job thứ hai.
- Yêu cầu `SIGNATURE` hoặc `CERTIFICATE` chỉ có `documentId` sẽ tự liên kết phiên ký của văn bản nếu người gọi có quyền. Overlay bật `SIGNING_VERIFY_SIMULATED_SESSIONS=1` để đối chiếu vân tay khóa với danh sách thu hồi mô phỏng `SIGNING_SIMULATED_REVOKED_KEYS_JSON` (mặc định trống) và kiểm thời điểm yêu cầu ký trong payload đã ký với thời điểm ký/niêm phong. Kết quả trả `timestampAt` trong chế độ `SIMULATED`. Chứng thư ngoài tiếp tục dùng bằng chứng riêng.
- `VERIFICATION_FIXTURES_JSON` là bộ kết quả mô phỏng có khóa SHA-256, phục vụ kiểm thử chữ ký sai, hết hạn, thu hồi, dấu thời gian không hợp lệ và hóa đơn không tìm thấy. Khi thiếu bằng chứng xác minh, yêu cầu kiểm chữ ký/chứng thư/hóa đơn bị từ chối theo kết quả nghiệp vụ. Kết quả demo được đánh dấu `SIMULATED`. Kiểm toàn vẹn tệp được đánh dấu `CONTENT_ONLY`.
- Bộ test HTTP chạy với TV2 và nhà ký mô phỏng. Chạy `pnpm test` để kiểm F3, khôi phục S1 sau khi dừng tiến trình, đối soát nhà ký và ca proof dùng khóa lạ.
- Khi triển khai nhiều tiến trình signing, các tiến trình dùng chung kho khóa người ký đáng tin cậy để kiểm lại proof nhất quán.
- Tra cứu công khai kiểm cả proof của các lượt ký. Nếu tệp còn nguyên vẹn nhưng proof dùng khóa không tin cậy, kết quả là `INVALID` với lý do `INVALID_SIGNATURE_PROOF`.
- Sau khi build, có thể chạy simulator riêng bằng `node service/dist/simulator/main.js` ở thư mục gốc repo. Bộ test tạo khóa Ed25519 tạm và dùng cùng khóa khi khởi động lại simulator.
