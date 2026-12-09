# Changelog — signing

## 2026-12-09

- **fix(signing): activate and unlock contracts only on the internal route** — `ACTIVATE` khi đủ chữ ký và `UNLOCK` khi bù trừ luôn gửi qua `/internal/signing/contracts/{id}/transitions` với `SIGNING_CONTRACT_KEY`, không chuyển tiếp token của người ký cuối; contract không còn nhận hai hành động này từ token của thành viên (trước đây chủ hợp đồng có thể tự kích hoạt hợp đồng chưa ký). `LOCK` vẫn đi bằng token của người mở phiên ký

## 2026-12-08 — Demo evidence routes

- Implement the evidence upload, bound receipt and content routes already used by Web and Execution. Authorize against Execution with the caller JWT; bind immutable contract/milestone/event/actor metadata and reuse file integrity/audit storage.
- Keep primary document upload permissions unchanged and authorize evidence downloads through milestone visibility.


## 2026-12-08

- Thêm tải bản PDF kèm bằng chứng ký mô phỏng và hỗ trợ đối chiếu mã băm của bản xuất với phiên ký đã hoàn tất.
- Recover missing display names on completed signing steps from the session's signing history and save the authenticated signer name when completing future steps.
- Add status-only, non-cacheable reads for desktop device polling. The simulated confirmation code stays in the device view.
- Use internal contract reads and ACTIVATE/UNLOCK routes with SIGNING_CONTRACT_KEY for background jobs and expired caller sessions; retain the saga idempotency key and single version retry.
- Stop persisting user JWTs in signing recovery, provider requests, activations and compensation; keep pending work when the pair key is unavailable.
- Notify the original verification.requested actor after evidence verification, including jobs resumed after restart.


## Chưa phát hành

- Lưu tên hiển thị của người ký từ danh bạ Identity khi lập phiên, để nhà cung cấp xem tên mà không cần quyền tra danh bạ.
- Thêm API nội bộ cho Audit ký mã băm neo bằng Ed25519 và tra khóa công khai cũ theo `keyId` sau khi xoay khóa.
- Gắn danh sách tài khoản đã ký vào `data.recipientIds` của `contract.activated` để Audit gửi thông báo khi hợp đồng có hiệu lực.
- Bổ sung `data.recipientIds` cho `signing.step_ready` để Audit gửi thông báo cho người được phân công ở lượt ký vừa mở.
- Bắt buộc xác nhận thiết bị cho ba phương thức ký số. USB Token dùng PIN demo, SmartCA duyệt yêu cầu và MySign dùng OTP qua hộp tin nhắn mô phỏng.

## Chưa phát hành — bỏ dữ liệu thay thế trong gói ký

- Bỏ normalizeSnapshot, tên bên dùng ID và ruleSet mặc định; lấy nguyên dữ liệu gói từ contract#17.
  Kiểm gói trước PDF/LOCK, kiểm lại sau LOCK; 409 CONTRACT_PACKAGE_INCOMPLETE có errors[].field.
  Trả nguyên PARTY_NAME_UNAVAILABLE/RULE_SET_UNAVAILABLE từ contract. Bỏ client contractSnapshot.
- S2 từ chối snapshot thiếu/hỏng thay vì dựng hợp đồng/mốc/thành viên hoặc thời điểm ký mẫu.
  Ghi saga lỗi + audit, huỷ kích hoạt, giữ nghĩa vụ UNLOCK qua restart; chỉ báo bù xong khi upstream
  xác nhận. Không phát contract.activated và không biến lỗi bù S2 thành PENDING_PROVIDER.
- PDF in release bộ luật và giữ tên hai bên/release trong metadata. Cập nhật mock /package có tên
  và R_GOODS_STD 1.0.0; bổ sung kiểm thử HTTP, dữ liệu thiếu và khôi phục bù trừ S1/S2.

## Contract API Alignment (E2E)

- Chuyển `fetchSetup` trong `signing.service.ts` từ `GET /contracts/:id/signing-setup` sang gọi `GET /contracts/:id` và `GET /contracts/:id/package` để dựng `ContractSigningSetup { title, status, documentId, signers, snapshot }` (từ `signers` hoặc `members` có quyền ký hai bên).
- Ánh xạ `transitionContract` sang hợp đồng thật `POST /contracts/:id/transitions`: `START_SIGNING → LOCK`, `COMPENSATE_SIGNING → UNLOCK`, `ACTIVATE → ACTIVATE`; đọc `GET /contracts/:id` lấy `version` hiện tại trước khi gửi `{ action, version }` (bỏ `sagaId`/`sealedDocumentId`/`documentSha256` khỏi body, giữ `sagaId` trong `Idempotency-Key`), thử lại tối đa 1 lần khi gặp `409 VERSION_CONFLICT`, và nạp lại `snapshot`/`signers` sau `LOCK`.
- Dữ liệu tên bên và ruleSet đã chuyển sang lấy trực tiếp từ contract#17; khoản bù của bản alignment đã được gỡ ở mục Chưa phát hành.
- Cập nhật mock TV2 (`mock-contract.mjs`, `signing.test.mjs`), `openapi.yaml`, `SERVICE.md` và bổ sung test cho `LOCK`/`UNLOCK`/`ACTIVATE`, thử lại `409 VERSION_CONFLICT`, và `getSetup`.

## Fix align reviewed stack

- Đồng bộ toàn bộ mã nguồn, tài liệu và kiểm thử trong `service/` theo chuỗi nhánh đã rà soát (`feat/signing-test-fixtures`) trên nền `main` mới nhất (giữ nguyên `packages/` của `main`).
- Xoá các tệp nháp đã yêu cầu gỡ bỏ (`service/TV3_REPORT.md`, `service/signing-flow.drawio`, `service/test/generate-demo-document.py`).
- Xác nhận cơ chế ghim khóa tin cậy (`verifyLocalProof`, `verifySignerProof`, bắt buộc `SIGNER_KEY_FINGERPRINT` cho `REMOTE_CA`, cùng kiểm thử `verification-trust.test.mjs`).

## Rà soát TV3

- Bắt buộc đối chiếu khóa người ký hoặc fingerprint CA tin cậy khi hoàn tất lượt ký, xác minh bằng chứng và tra cứu công khai.
- Lưu hồ sơ khôi phục S1 trước khi khoá hợp đồng. Ghi nhận khoá tệp và hoàn tất phiên theo giao dịch để có thể khôi phục khi service dừng.
- Tra cứu SHA-256 báo nhiều bản khớp khi nội dung thuộc nhiều văn bản đã niêm phong.
- Mock TV2 đối soát và bù trừ theo mã saga. Thêm kiểm thử dừng tiến trình ngay sau khi TV2 nhận yêu cầu khoá.

## TV3 — Chuẩn bị, ký và xác minh

- Lượt bị từ chối chuyển phiên sang Yêu cầu sửa lại và vô hiệu chữ ký của phiên. Muốn ký lại phải gửi PDF đã sửa để bắt đầu phiên mới.

- Thêm Sửa và gửi lại sau khi có lượt bị từ chối, giữ người ký và vị trí trong phiên mới và lưu lịch sử phiên cũ.

- Cho người đang đến lượt từ chối ký trên web với lý do bắt buộc, đóng yêu cầu đang chờ và giữ lượt để có thể ký lại.

- Dựng PDF tiếng Việt từ snapshot, lưu vị trí ký và đưa vị trí vào payload chữ ký.
- Thêm xác nhận thiết bị mô phỏng và phục hồi giao dịch khi simulator khởi động lại.
- Niêm phong trước khi kích hoạt và lưu yêu cầu S2 để thử lại. Chỉ công bố phiên sau khi kích hoạt thành công.
- Nhận yêu cầu xác minh từ RabbitMQ, phân biệt kết quả kiểm toàn vẹn và kiểm chứng từ mô phỏng.

## 2026-11-28

- Thêm hợp đồng FAKE-C-004 với PDF tiếng Việt có nội dung đầy đủ để đọc trước khi ký; script seed giữ nguyên các mẫu đã tồn tại.
- Giới hạn đọc và tải tài liệu theo quyền trong ma trận nền, tổ chức và người được gán ký.
- Lưu trạng thái mock TV2 trên volume để giữ tiến trình ký qua restart.

- Thêm GET /signing-sessions trả danh sách được giới hạn theo tổ chức/người ký cho trang chủ.
- Thêm seed-demo.mjs tạo ba hợp đồng mẫu có PDF qua API, chạy lại không tạo phiên trùng; mock TV2 hỗ trợ profile Docker và ba mã hợp đồng.

- Sửa audit theo giao diện Repository, bổ sung DTO và phân quyền các API TV3.
- Sửa đường dẫn simulator và xác minh Ed25519 từ xa, kiểm toàn vẹn khi hoàn tất và tra cứu công khai.
- Bổ sung trạng thái chờ bù trừ S1 và tiếp tục job xác minh còn pending.
- Thêm kiểm thử provider outage/recovery, proof bị sửa, API đọc sai ID và mock TV2 để thử độc lập.
- Tách gói hợp đồng và PDF giả vào cấu hình mô phỏng.

- Thêm kho bytes PostgreSQL tùy chọn cho tài liệu và khóa ổn định qua environment để chạy Render Free/Neon; giữ kiểm tra SHA-256 và provider mô phỏng.
