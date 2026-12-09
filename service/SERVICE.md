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
| `documents.service.ts` | Metadata/quyền tài liệu, kiểm SHA-256, vị trí theo trang, giới hạn PDF và đóng băng văn bản |
| `document-blob-store.ts` | Bytes bất biến ở file hoặc PostgreSQL bytea, pool riêng và vòng đời đóng store |
| `contract-pdf.ts` | Dựng PDF A4 có tiếng Việt từ snapshot, in release bộ luật và ghi tên hai bên/release trong metadata của PDF |
| `signing.controller.ts` | Chuẩn bị và tạo phiên, xem phiên, ký theo lượt và xác nhận thiết bị |
| `signing.service.ts` | Kiểm gói contract trước LOCK và khi kích hoạt, từ chối dữ liệu thiếu, lưu bù trừ S2 bền; điều phối Saga S1 + bù trừ ngược, ký theo thứ tự (BR-A09, A10), gọi simulator (3 s + circuit breaker), đối soát `PENDING_PROVIDER`, kích hoạt + phát `contract.activated` (S2) |
| `device-confirmation.ts` | Quy ước xác nhận cho ba thiết bị ký mô phỏng |
| `verifications.controller.ts` | `POST /verifications` (202), `GET /verifications/:id`, `GET /public/verify` (`@Public()`) |
| `verifications.service.ts` | Xác minh bất đồng bộ (chứng thư, thu hồi, dấu thời gian, hoá đơn mô phỏng), lưu bằng chứng (BR-A12), phát `evidence.verified` / `evidence.rejected` |
| `audit-attestations.controller.ts` | Xác thực nội bộ Audit bằng `x-audit-key` và kiểm đầu vào |
| `audit-attestations.service.ts` | Ký mã băm neo bằng Ed25519, lưu và tra lại khóa công khai theo ID |
| `simulator/main.ts` | Tiến trình nhà cung cấp ký mô phỏng độc lập (cổng 3200), hỗ trợ `SIMULATOR_DELAY_MS` và `SIMULATOR_FAIL_RATE` |

## Sơ đồ luồng

1. **Saga S1 (`POST /signing-sessions`)**: đọc `GET /contracts/{id}` và `/package`, kiểm đủ tên hai bên, ruleSet và phần dữ liệu bắt buộc **trước khi LOCK hoặc tạo tài liệu**. Tên và release lấy nguyên từ contract. Sau đó ghi hồ sơ khôi phục trước khi gửi `LOCK` (`AGREED → SIGNING`, body có version và `Idempotency-Key: <sagaId>:START_SIGNING`; 409 VERSION_CONFLICT thì đọc lại và thử tối đa một lần). Sau LOCK đọc lại và kiểm gói lần nữa, đóng băng tài liệu và hồ sơ khôi phục cùng giao dịch, rồi tạo phiên cùng sự kiện lượt ký. Lỗi sau LOCK hoàn tác tài liệu rồi gửi UNLOCK. Job khôi phục hồ sơ quá hạn; S1_RECOVERY_DELAY_MS mặc định 60 giây. Chưa xác nhận được bù trừ trả 503 SAGA_COMPENSATION_PENDING.
2. **Ký theo lượt**: kiểm quyền, thứ tự, toàn vẹn và proof như BR-A09/A10; simulator chậm trả 202 PENDING_PROVIDER để đối soát.
3. **Saga S2 (lượt ký cuối)**: ghi chữ ký, niêm phong và yêu cầu kích hoạt cùng giao dịch. Kiểm snapshot đã đóng băng, dựng gói từ dữ liệu đó, chỉ thêm schema/document/signatures; không nạp lại điều khoản mới hay điền dữ liệu thay. Gói hợp lệ mới gọi ACTIVATE (body action/version và Idempotency-Key), ghi contract.activated vào outbox và hoàn tất phiên. Lỗi hạ tầng khi kích hoạt vẫn được thử lại.
4. **Snapshot S2 hỏng**: lưu S2_BUILD_PACKAGE/FAILED (mã và đường dẫn trường), chuyển phiên CANCELLED, huỷ yêu cầu provider đang chờ, xoá yêu cầu kích hoạt và tạo COMPENSATE_S2/PENDING **cùng giao dịch**, kèm audit. Gửi UNLOCK qua route nội bộ bằng `x-signing-key`; thành công đánh COMPENSATED và xoá token, trả 409 CONTRACT_PACKAGE_INCOMPLETE. Nếu UNLOCK lỗi, trả 503 SAGA_COMPENSATION_PENDING; job thử lại nghĩa vụ này qua restart, không thử ACTIVATE lại, không coi là lỗi provider. Chữ ký và tài liệu đã niêm phong được giữ để kiểm toán, không sửa byte hay tự bỏ niêm phong. Khi contract đã AGREED thì hoàn tất nghĩa vụ S2 mà không gửi UNLOCK lần nữa.

## Dữ liệu sở hữu

| Collection | Ý nghĩa | Khai báo trong `packages/contracts/resources.json`? |
| --- | --- | --- |
| `documents` | Văn bản và tệp: phiên bản, mã băm SHA-256, niêm phong, mã băm các bản PDF xuất kèm bằng chứng ký | nội bộ service |
| `signing` | Phiên ký và các lượt ký theo thứ tự | nội bộ service |
| `signing-activations` | Yêu cầu kích hoạt S2 đang chờ sau khi đã lưu chữ ký cuối và niêm phong | nội bộ service |
| `signing-requests` | Yêu cầu gửi nhà cung cấp ký, trạng thái `PENDING_PROVIDER` để đối soát | nội bộ service |
| `verifications` | Kết quả xác minh chữ ký/chứng từ kèm bằng chứng (BR-A12) | nội bộ service |
| `saga-log` | Nhật ký S1/S2; lỗi S2_BUILD_PACKAGE, nghĩa vụ COMPENSATE_S2 và hồ sơ `S1_RECOVERY` gồm trạng thái, hạn đối soát và dữ liệu hoàn tác tài liệu. Không lưu JWT người dùng cho job nền | nội bộ service |
| `outbox` | Sự kiện chờ phát (`contract.activated`, `evidence.verified`, `evidence.rejected`) | chassis |
| `idempotency-keys` | Khoá idempotency cho lượt ký (`@Idempotent()`) | chassis |

## Endpoint

| Phương thức, đường dẫn | Quyền | Lỗi nghiệp vụ |
| --- | --- | --- |
| `GET /signing-sessions` | `signing:verify`; tổ chức sở hữu hoặc người được gán ký | 403 khi thiếu quyền; chỉ trả tóm tắt, không trả proof |
| `GET /signing-sessions/contracts/{id}/setup` | `signing:sign` | 404 `CONTRACT_NOT_FOUND`; 409 `CONTRACT_PACKAGE_INCOMPLETE`, `PARTY_NAME_UNAVAILABLE`, `RULE_SET_UNAVAILABLE` |
| `POST /signing-sessions/contracts/{id}/document` | `documents:upload` | 404 `CONTRACT_NOT_FOUND`, 409 `CONTRACT_PACKAGE_REQUIRED` / `CONTRACT_PACKAGE_INCOMPLETE`; lỗi dữ liệu contract được trả nguyên |
| `PUT /documents/{id}/signature-positions` | `documents:upload` và cùng tổ chức | 400 `INVALID_SIGNATURE_POSITIONS`, `INVALID_PDF`, `SLOT_OVERLAP`, 409 `DOCUMENT_FROZEN` |
| `GET /signing-sessions/{id}/steps/{n}/challenge` | `signing:sign` và đúng người được gán | Trang web dùng `view=status` để đọc trạng thái không kèm mã. Phản hồi có `Cache-Control: no-store`. 403 `NOT_ASSIGNED_SIGNER`, 404 `DEVICE_CHALLENGE_NOT_FOUND` |
| `POST /signing-sessions/{id}/steps/{n}/challenge` | `signing:sign` và đúng người được gán | 409 `DEVICE_CHALLENGE_EXPIRED`, 422 `DEVICE_CODE_INVALID` |
| `POST /documents` | `documents:upload` | 415 `UNSUPPORTED_MEDIA_TYPE`, 413 `FILE_TOO_LARGE` (BR-A11) |
| `GET /documents/{id}` | `documents:read` và cùng tổ chức hoặc được gán ký | 403 `DOCUMENT_ACCESS_DENIED`, 404 `DOCUMENT_NOT_FOUND` |
| `GET /documents/{id}/content` | `documents:download` và cùng tổ chức hoặc được gán ký | 404 `DOCUMENT_NOT_FOUND`, 409 `DOCUMENT_CHANGED` (BR-A10) |
| `GET /documents/{id}/signed-content` | `documents:download` và cùng tổ chức hoặc được gán ký | PDF đã hoàn tất ký có thêm trang bằng chứng mô phỏng và JSON đính kèm. 409 nếu chưa ký đủ, nội dung thay đổi hoặc bằng chứng sai. 415 nếu tệp gốc không phải PDF. |
| `POST /signing-sessions` | `signing:sign` và được TV2 cho phép khoá hợp đồng | 409 `CONTRACT_NOT_AGREED`, 409 `SIGNING_ALREADY_EXISTS` / `CONTRACT_PACKAGE_INCOMPLETE`, 503 `SAGA_COMPENSATED` hoặc `SAGA_COMPENSATION_PENDING` |
| `GET /signing-sessions/{id}` | `signing:verify` và cùng tổ chức hoặc được gán ký | Tên còn thiếu của lượt đã ký được đối chiếu với nhật ký `SIGN_STEP` trong cùng phiên. 404 `SIGNING_NOT_FOUND` |
| `POST /signing-sessions/{id}/steps/{n}/sign` | người được gán (`Idempotency-Key`) | 403 `NOT_ASSIGNED_SIGNER`, 409 `NOT_YOUR_TURN`, `ALREADY_SIGNED`, `DOCUMENT_CHANGED` hoặc `INVALID_SIGNATURE_PROOF` (BR-A09, A10), `CONTRACT_PACKAGE_INCOMPLETE`; 503 `SAGA_COMPENSATION_PENDING` khi chưa UNLOCK được snapshot hỏng |
| `POST /signing-sessions/{id}/steps/{n}/reject` | người đang đến lượt thứ 2 trở đi, trừ người tạo phiên (`Idempotency-Key`) | 400 lý do thiếu hoặc quá 500 ký tự, 403 `NOT_ASSIGNED_SIGNER` hoặc `SIGNING_REJECTION_NOT_ALLOWED`, 409 `NOT_YOUR_TURN` hoặc `ALREADY_SIGNED` |
| `POST /signing-sessions/{id}/correct` | người tạo phiên (`Idempotency-Key`) | 400 nếu PDF không hợp lệ hoặc thiếu trang có vị trí ký, 403 khác người tạo, 409 nếu lượt hiện tại chưa bị từ chối hoặc PDF không thay đổi |
| `POST /verifications` | `signing:verify` và có quyền đọc văn bản hoặc phiên | 404 nếu văn bản hoặc phiên chưa tồn tại, 422 `NOTHING_TO_VERIFY` |
| `GET /verifications/{id}` | `signing:verify` và cùng tổ chức yêu cầu xác minh | 404 `VERIFICATION_NOT_FOUND` |
| `GET /public/verify?hash=` | `@Public()` | 400 `INVALID_HASH`. Hash khớp nhiều bản đã niêm phong, toàn vẹn và có proof tin cậy trả `VALID` kèm `multipleMatches: true` |
| `POST /internal/audit/attestations` | `x-audit-key` qua mạng nội bộ | Ký `digestSha256`, trả `signature`, `algorithm`, `keyId`. 400 mã băm sai, 401 khóa gọi sai, 503 thiếu cấu hình hoặc khóa ký |
| `GET /internal/audit/attestations/keys/{keyId}` | `x-audit-key` qua mạng nội bộ | Trả khóa công khai đã lưu theo `keyId`, kể cả sau khi xoay khóa. 404 nếu khóa chưa từng được lưu |

## Sự kiện

Từ chối ký lưu lý do và thời điểm, ghi audit, đóng toàn bộ yêu cầu đang chờ và chuyển phiên sang `CHANGES_REQUIRED`. Chữ ký của phiên mất hiệu lực và được giữ để xem lịch sử. API từ chối ký tiếp, từ chối lần nữa hoặc nhận kết quả ký đến muộn cho phiên đang yêu cầu sửa. API xác minh chữ ký trả `SIGNING_SIGNATURES_VOID` cho bản đã bị từ chối hoặc thay thế.
Người tạo phiên được ghi bằng `createdByUserId`. Phiên cũ tra lại người tạo từ audit `CREATE_SIGNING_SESSION`. Người ký từ lượt thứ 2 trở đi, đang đến lượt và khác người tạo phiên được từ chối.

Sửa và gửi lại yêu cầu PDF chính có SHA-256 khác với bản đang sửa và các bản đã bị thay thế. Một giao dịch đóng băng PDF mới, khóa phiên cũ, tạo phiên mới với danh sách người ký, thứ tự và vị trí giữ nguyên, rồi phát `signing.step_ready` cho lượt đầu. Hai phiên liên kết qua `previousSessionId` và `supersededBySessionId`. Saga kích hoạt tiếp tục dùng hợp đồng đang ở `SIGNING`.

| Phát | Nhận |
| --- | --- |
| `contract.activated` kèm `ContractPackageV1` và `data.recipientIds` gồm các tài khoản đã ký trong phiên hoàn tất, khử trùng theo ID | `verification.requested` |
| `signing.step_ready` cho lượt đầu của phiên mới và khi mở lượt tiếp theo, với `data.recipientIds` chứa ID tài khoản được phân công ở lượt đó | |
| `evidence.verified`, `evidence.rejected` | |

## Rà soát nghiệp vụ

- BR-A10 vẫn xác minh nội dung theo SHA-256. Bản PDF xuất kèm bằng chứng có mã SHA-256 riêng, được đối chiếu về tệp gốc đã niêm phong và bằng chứng ký của phiên hoàn tất. Khi cùng byte xuất hiện trong nhiều văn bản còn nguyên vẹn, tra cứu công khai trả kết quả chung và ẩn trường định danh hợp đồng để tránh gán nhầm.
- Khi ký và xác minh lại, chữ ký cục bộ đối chiếu với kho khóa người ký trong `TRUST_DIR`. Tra cứu khóa trong lúc xác minh chỉ đọc. Chữ ký `REMOTE_CA` phải khớp `SIGNER_KEY_FINGERPRINT` do người vận hành cấu hình độc lập. Thiếu khóa tin cậy hoặc proof dùng khóa khác thì trả `INVALID_SIGNATURE_PROOF`.
- Route có `RequirePermission`; metadata và nội dung tài liệu giới hạn theo tổ chức hoặc người được gán ký, kết hợp quyền của ma trận nền. Quyền đọc/tải của vai trò `SUPPLIER` cần đồng bộ qua nhánh nền. Kết quả xác minh giới hạn theo tổ chức yêu cầu.
- Khi bù trừ gọi contract thất bại, lưu saga-log `PENDING`, trả `SAGA_COMPENSATION_PENDING`, job thử lại; không báo đã bù trừ thành công khi TV2 chưa xác nhận.
- Job xác minh còn `VERIFYING` được tiếp tục sau restart. Cấp phát sự kiện được chặn nếu job đã hoàn tất.

### Cấu hình tích hợp và dữ liệu mô phỏng

- Khi có `IDENTITY_URL`, Signing dùng quyền soạn hợp đồng của người gọi để lấy tên từ `GET /directory/people` khi chuẩn bị và tạo phiên. Tên của người ký được lưu trên từng lượt của phiên. Khi nhà cung cấp mở phiên, API trả tên đã lưu và không gọi danh bạ. Phiên đã tạo trước khi có tên vẫn đọc được theo dữ liệu đã lưu.
- Audit gọi trực tiếp hai route dưới `SIGNING_URL/api/v1/internal/audit/attestations`. TV1 cấu hình cùng giá trị `AUDIT_SIGNING_KEY` cho Audit và Signing. Signing đọc header `x-audit-key`. Hai route dùng mạng nội bộ và nằm ngoài Gateway công khai.
- Audit chuẩn hóa `{ id, createdAt, heads }`, chuyển `createdAt` sang UTC, sắp `heads` theo `source` rồi tính SHA-256 của JSON UTF-8 từ hàm `canonical` của chassis. Signing nhận `digestSha256` và ký 32 byte giải mã từ hex. Khi kiểm lại, Audit tính lại mã băm của neo, tra khóa theo `keyId` và kiểm chữ ký Base64 bằng Ed25519.
- `AUDIT_ATTESTATION_PRIVATE_KEY_FILE` trỏ đến tệp PEM Ed25519 riêng cho ký neo do người vận hành cấp. Signing lấy `keyId` bằng SHA-256 của khóa công khai SPKI DER và lưu PEM công khai trước khi trả chữ ký. Giữ `AUDIT_ATTESTATION_PUBLIC_KEY_DIR` trên volume bền và dùng chung nếu chạy nhiều bản Signing. Nếu không cấu hình thư mục này, dùng `audit-attestation-keys` dưới `TRUST_DIR`, `DATA_DIR` hoặc `.data` theo thứ tự. Khi xoay khóa, thay tệp khóa ký đang cấu hình và giữ lại các PEM đã lưu. Mẫu trao đổi có chữ ký kiểm được nằm trong [audit-attestation.example.json](test/fixtures/audit-attestation.example.json).
- Mẫu dùng khóa thử nghiệm riêng và chứa khóa công khai để chạy kiểm thử độc lập. Khóa của môi trường triển khai lấy qua route tra khóa nội bộ.

- Khi đặt `SIGNER_URL`, cần đặt `SIGNER_KEY_FINGERPRINT` bằng SHA-256 dạng hex chữ thường của khóa công khai SPKI PEM đã xác nhận. Cấu hình simulator với `SIMULATOR_PRIVATE_KEY_FILE` trỏ tới khóa Ed25519 được tạo riêng để khóa không đổi sau restart. Khóa riêng được cấp cho simulator qua tệp. Giữ kho `TRUST_DIR` qua restart để kiểm lại chữ ký cục bộ đã lưu.
- `CONTRACT_URL` trỏ đến TV2. `signing` đọc hợp đồng qua `GET /contracts/{id}` (lấy `title`, `state`, `version`, `organizationId`, `supplierId`, `signers`/`members`) và `GET /contracts/{id}/package` (lấy `ContractPackage` terms khi ở `AGREED`/`SIGNING`/`ACTIVE`). Chuyển trạng thái gọi `POST /contracts/{id}/transitions` với body đúng `{ action: "LOCK" | "UNLOCK" | "ACTIVATE", version }` và header `Idempotency-Key`; nếu gặp `409 VERSION_CONFLICT`, `signing` đọc lại `version` và thử lại tối đa 1 lần.
- Bước TV2 tải hợp đồng gọi `POST /documents` rồi chuyển đến `/contracts/:contractId/sign-positions?documentId=...`. Người dùng có thể lưu vị trí trên bản nháp. TV3 chỉ tạo phiên khi hợp đồng đã chốt. Vị trí dùng tỉ lệ chuẩn hóa gốc trên-trái, lưu với văn bản và được đưa vào payload khi ký. PDF hiển thị ô trên web, còn nút tải tệp gốc trả nguyên byte đã băm. Khi đã ký đủ, người dùng có thể tải riêng bản PDF có trang bằng chứng. DOCX tải và ký theo lượt, muốn đặt vị trí trực quan thì dùng bản PDF.
- Nếu đã có tệp chính, S1 dùng tệp đó. Nếu chưa gắn tệp và snapshot hợp lệ, service dựng PDF từ điều khoản đã chốt. Kể cả SIGNING_DEMO_MODE=1 cũng không được thiếu snapshot; client không gửi contractSnapshot để thay thế dữ liệu contract.
- Signing luôn yêu cầu xác nhận thiết bị cho ba phương thức ký số. USB Token dùng PIN demo `1234`, SmartCA duyệt yêu cầu trên ứng dụng mô phỏng, và MySign dùng OTP bốn chữ số trong hộp tin nhắn mô phỏng. Xác nhận mới phải kèm mã giao dịch. Yêu cầu hết hạn sau 5 phút và từ chối khi nhập sai mã 5 lần. Nút từ chối trên thiết bị hủy giao dịch xác nhận hiện tại. Thao tác từ chối hợp đồng dùng luồng rà soát riêng.
- Khi chưa đặt `SIGNER_URL`, Signing lưu yêu cầu mô phỏng và đối soát sau khi người ký duyệt để tạo bằng chứng Ed25519. Khi đã đặt `SIGNER_URL`, bộ mô phỏng nhà cung cấp thực hiện xác nhận và tạo bằng chứng. Signing chỉ ghi nhận lượt đã ký sau khi kiểm tra bằng chứng và bản PDF.
- Mock TV2 kiểm tra đúng schema `GET /contracts/{id}`, `GET /contracts/{id}/package`, `POST /contracts/{id}/transitions` (bắt buộc `version`, từ chối trường lạ như `sagaId`, lưu dấu `Idempotency-Key` cho khôi phục/bù trừ). Job dùng hai route nội bộ đã chốt trong HE_THONG.md §3.1.
- Với `BUS_URL`, queue `signing.verifications` nhận `verification.requested` từ execution. Khóa theo ID sự kiện trong bản ghi job giúp nhận lại cùng message mà không tạo job thứ hai.
- Yêu cầu `SIGNATURE` hoặc `CERTIFICATE` chỉ có `documentId` sẽ tự liên kết phiên ký của văn bản nếu người gọi có quyền. Overlay bật `SIGNING_VERIFY_SIMULATED_SESSIONS=1` để đối chiếu vân tay khóa với danh sách thu hồi mô phỏng `SIGNING_SIMULATED_REVOKED_KEYS_JSON` (mặc định trống) và kiểm thời điểm yêu cầu ký trong payload đã ký với thời điểm ký/niêm phong. Kết quả trả `timestampAt` trong chế độ `SIMULATED`. Chứng thư ngoài tiếp tục dùng bằng chứng riêng.
- `VERIFICATION_FIXTURES_JSON` là bộ kết quả mô phỏng có khóa SHA-256, phục vụ kiểm thử chữ ký sai, hết hạn, thu hồi, dấu thời gian không hợp lệ và hóa đơn không tìm thấy. Khi thiếu bằng chứng xác minh, yêu cầu kiểm chữ ký/chứng thư/hóa đơn bị từ chối theo kết quả nghiệp vụ. Kết quả demo được đánh dấu `SIMULATED`. Kiểm toàn vẹn tệp được đánh dấu `CONTENT_ONLY`.
- Bộ test HTTP chạy với TV2 và nhà ký mô phỏng. Chạy `pnpm test` để kiểm F3, khôi phục S1 sau khi dừng tiến trình, đối soát nhà ký và ca proof dùng khóa lạ.
- Khi triển khai nhiều tiến trình signing, các tiến trình dùng chung kho khóa người ký đáng tin cậy để kiểm lại proof nhất quán.
- Tra cứu công khai kiểm cả proof của các lượt ký. Nếu tệp còn nguyên vẹn nhưng proof dùng khóa không tin cậy, kết quả là `INVALID` với lý do `INVALID_SIGNATURE_PROOF`.
- Sau khi build, có thể chạy simulator riêng bằng `node service/dist/simulator/main.js` ở thư mục gốc repo. Bộ test tạo khóa Ed25519 tạm và dùng cùng khóa khi khởi động lại simulator.


## Nguồn gói sau contract#17

GET /contracts/{id}/package là nguồn duy nhất của contract, parties, milestones, members và ruleSet.
Kiểu response là Pick<ContractPackageV1, ...>; đã bỏ normalizeSnapshot và bộ lọc/kiểu chuyển tiếp
paymentTermDays, latePaymentRatePct, milestone.name. Các trường hiển thị này ở packageMetadata
của GET chi tiết contract, không phải phần gói của signing.

Tên hai bên và ruleSet được giữ nguyên, kể cả các trường tùy chọn taxCode, approvalLimitVnd,
sha256 của ruleSet. Không lấy ID tổ chức làm name và không chọn release default. Chuỗi thiếu/rỗng,
tên bằng ID (snapshot bù cũ), hoặc ruleSet.id=default trả 409 CONTRACT_PACKAGE_INCOMPLETE với
errors[] gồm field/code; ví dụ ruleSet hoặc parties.buyer.name. Lỗi 409 PARTY_NAME_UNAVAILABLE và
RULE_SET_UNAVAILABLE từ contract được trả nguyên, không bị nuốt để tiếp tục tạo phiên.

Tại S2 không còn dựng hợp đồng/mốc/thành viên mẫu khi snapshot thiếu, cũng không lấy thời điểm
niêm phong thay cho signedAt bị thiếu. Không tự lấy gói mới từ contract để sửa snapshot đã ký.
Phiên hỏng cần được kiểm tra và tạo lại từ gói contract hợp lệ; dữ liệu proof/niêm phong cũ giữ nguyên.
Các nghĩa vụ COMPENSATE_S2 còn PENDING là việc cần đối soát, không báo contract đã mở khoá khi upstream
chưa xác nhận. Kiểu CANCELLED đã có từ luồng sửa và gửi lại, được dùng để giữ lịch sử phiên lỗi.

## Kiểm thử và phần mô phỏng còn lại

- `service/test/package-integrity.test.mjs`: thiếu tên/rule/version hoặc placeholder cũ bị chặn
  trước PDF/LOCK; PDF và gói kích hoạt giữ đúng tên/release; lỗi xuất hiện sau LOCK được bù S1;
  snapshot S2 hỏng ghi lỗi, không phát sự kiện, UNLOCK; UNLOCK lỗi giữ nghĩa vụ qua restart;
  lỗi bù S2 ở đường provider không trở thành PENDING_PROVIDER.
- `service/test/signing.test.mjs`: mock /package có tên thật và R_GOODS_STD 1.0.0, kiểm HTTP 409
  kèm đường dẫn trường và không LOCK/tạo PDF; giữ mã lỗi dữ liệu từ contract. Các test S1/F3,
  dừng tiến trình, từ chối/sửa ký, thiết bị và thử lại kích hoạt vẫn được chạy.
- `service/test/mock-contract.mjs`: gói đúng hình dạng contract#17, metadata thanh toán/tên mốc
  đặt ở GET chi tiết. Không dùng package thiếu tên/rule làm dữ liệu thành công.

Những cơ chế mô phỏng giữ nguyên, không phải nguồn dữ liệu thay thế cho contract:

- Nhà cung cấp simulator và chế độ ký cục bộ dùng Ed25519; gói vẫn ghi level SIMULATED,
  không nhận là chữ ký số CA thật. Xác nhận thiết bị và bằng chứng verification fixtures là mô phỏng.
- SIGNING_DEMO_MODE còn hỗ trợ lựa chọn người ký/chính sách ký trong test; không bỏ kiểm gói.
  Tên hiển thị người ký có thể dùng userId khi contract không cung cấp hồ sơ người dùng.
- Renderer PDF khi được gọi trực tiếp không có snapshot còn nhãn tài liệu/bên mẫu. API signing
  hiện kiểm gói trước khi gọi renderer nên không đi vào nhánh đó trong luồng hợp đồng thật.
- Các mock/seed FAKE-C-*, mock execution/audit/notifications phục vụ test/dev và vẫn là dữ liệu giả.

Phiên làm việc không có Docker/daemon: chỉ kiểm thử và commit local, không push, không mở PR,
không khẳng định lại E2E 10/10 hoặc trạng thái ruleSet tại execution. TV1 chạy stack/E2E từ máy có Docker.

## Job nền không dùng JWT

`signing.service.ts`: `contractCall` chuyển tiếp JWT cho lời gọi trực tiếp; khi không có JWT hoặc contract trả 401, đọc `GET /internal/signing/contracts/{id}` qua `CONTRACT_URL` với `x-signing-key: SIGNING_CONTRACT_KEY`. `LOCK` (mở phiên ký) đi bằng JWT của người mở phiên; `ACTIVATE` (đủ chữ ký) và `UNLOCK` (bù trừ) **luôn** đi `POST /internal/signing/contracts/{id}/transitions` bằng khóa, kể cả khi có JWT, vì contract từ chối hai hành động này trên route công khai (403 `SIGNING_ACTION_FORBIDDEN`): chỉ signing biết mọi chữ ký đã đủ. Giữ Idempotency-Key `${sagaId}:${action}` và đọc lại version, thử tối đa một lần khi VERSION_CONFLICT.

`signing-requests`, `signing-activations`, S1_RECOVERY và COMPENSATE_S2 không lưu JWT. Các job bỏ qua token cũ trên bản ghi, chỉ dùng khóa; thiếu khóa hoặc khóa ngắn hơn 32 ký tự trả SIGNING_KEY_NOT_CONFIGURED, giữ activation/compensation PENDING để thử lại sau cấu hình hoặc restart. Phần snapshot và dữ liệu audit vẫn được giữ nguyên.

`verifications.service.ts`: khi nhận `verification.requested`, lưu `requestedByUserId` từ `actor.id` của sự kiện (không lấy người nhận từ data). Job khôi phục phát `evidence.verified`/`evidence.rejected` với `data.recipientIds` là `[requestedByUserId]`, thiếu người nộp thì `[]`. Message lặp không đổi người nộp đã lưu.

Kiểm thử `background-transitions.test.mjs` kiểm route/key, fallback 401, giới hạn retry, saga key, thông báo cả hai kết quả và actor vắng; `package-integrity.test.mjs` kiểm thiếu khóa giữ activation qua restart và không ghi token.

## Tệp chứng từ qua Signing (sửa chặn demo 10/12)

Web và Execution đã dùng ba route dưới đây, nhưng Signing trước đây chưa triển khai nên nộp tệp trả 404. `documents.controller.ts` và `documents.service.ts` nối lại đúng các route này, dùng lại kho tệp, kiểm magic bytes, SHA-256 và audit hiện có.

| Endpoint | Quyền và kiểm tra |
| --- | --- |
| `POST /documents/evidence` multipart `file`, `milestoneId`, `eventType` | `evidence:submit`; chuyển JWT người gọi tới `EXECUTION_URL/api/v1/milestones/{id}/evidence-upload/{eventType}` để kiểm thành viên, bên nộp, mốc còn mở và chứng từ đang chờ trước khi ghi tệp; 400 INVALID_EVIDENCE_SCOPE/FILE_REQUIRED, 403 NOT_AUTHORIZED_PARTY, 409 MILESTONE_LOCKED, 503 khi thiếu/upstream lỗi |
| `GET /documents/{id}/evidence-upload` | `evidence:submit`; chỉ EVIDENCE do đúng actor đã nộp, để Execution đối chiếu receipt khi nhận chứng từ; 403/404 DOCUMENT_NOT_FOUND |
| `GET /documents/{id}/evidence-content` | `contracts:read`; chuyển JWT tới GET mốc ở Execution để kiểm quyền xem cả bên mua/bán, khớp contractId đã đóng băng; kiểm SHA-256 trước khi trả bytes; 403/404, 409 DOCUMENT_CHANGED |

`documents.evidence` giữ `{milestoneId, eventType, signerId}` cùng bản ghi upload và audit. `contractId` lấy từ Execution, `signerId` lấy từ actor; bỏ qua dữ kiện tự khai về người, bên, mục đích tài liệu. Luôn EVIDENCE, không thay quyền tải PRIMARY/APPENDIX. Không lưu JWT. `EXECUTION_URL` do compose cấp; không gọi database của Execution.

Nguồn đối chiếu: CodeCash `evidence-documents.ts`/`evidence-store.ts` kiểm scope trước gắn chứng từ và kiểm lại băm khi đọc (BR-A10, BR-B03); BTL tách bước tải tệp và gắn sự kiện nên receipt ghim thêm mốc, loại và actor. Test HTTP `evidence-documents.test.mjs` kiểm thành công, giả mạo body, sai mốc/người/bên, đọc giữa hai bên và không mở quyền upload hợp đồng chính.

## Triển khai không có ổ đĩa bền vững

`DOCUMENT_STORAGE_DRIVER=postgres` lưu bytes bất biến trong `PG_SCHEMA.document_blobs`
(`bytea`, cùng database Signing); mặc định `file` giữ cách lưu local/volume hiện có.
`document-blob-store.ts` phụ trách put/get/đóng pool; `DocumentsService` vẫn kiểm quyền và SHA-256
trước khi dùng tài liệu (BR-A11). Bản ghi metadata và bytes được ghi thành hai bước như kho file;
lỗi metadata có thể để lại blob mồ côi, chưa có tác vụ GC. Không dùng kho bytea này cho thư viện
tệp lớn; trên Neon Free cần theo dõi dung lượng database.

`SIGNING_LOCAL_MASTER_KEY` là 32 byte ngẫu nhiên, base64, cấu hình một lần và giữ qua redeploy.
HMAC có domain/subject riêng dẫn xuất seed Ed25519 khác nhau cho từng chủ thể. Đây vẫn là
provider ký mô phỏng `LOCAL_ED25519`; không đổi thành chữ ký CA thương mại. Không cấu hình
biến này thì giữ kho khóa file hiện có.

`AUDIT_ATTESTATION_PRIVATE_KEY` nhận PEM Ed25519 (hỗ trợ `\n`), dùng thay tệp khóa trên cloud.
Public key của khóa đang cấu hình có thể tra lại khi cache đĩa mất. Cần giữ và sao lưu khóa;
xoay khóa cần giữ các public key lịch sử ở kho bền vững trước khi bỏ khóa cũ.

Kiểm thử `service/test/cloud-storage.test.mjs`: file bất biến/path traversal, khóa theo signer
sống qua đĩa rỗng, attest qua cache mất và PostgreSQL thật qua đóng/mở lại store.
