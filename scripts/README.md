# Kiểm tra script tích hợp

Các lệnh sống cần gateway của stack thử riêng, không dùng instance của người khác.

## RBAC nhiều lớp ở gateway và service

```sh
GATEWAY_PUBLISH_PORT=3010 RABBITMQ_UI_PORT=25681 docker compose -p scwb up --build --wait -d
node scripts/seed-demo.mjs http://127.0.0.1:3010/api/v1
node scripts/check-rbac.mjs http://127.0.0.1:3010/api/v1 --json /tmp/scwb-rbac.json
# Chỉ khi chính lượt kiểm này đã bật stack:
docker compose -p scwb down -v
```

Mật khẩu seed mặc định `Passw0rd!`; E2E đọc `E2E_PASSWORD` nếu đổi. Script đăng nhập demo theo email
đọc từ `/auth/demo-accounts`, không dựng JWT hay tin vai trò gửi trong body. Các role yêu cầu:
CONTRACT_OWNER, FINANCE_APPROVER, SUPPLIER, SYSTEM_ADMIN, ORG_ADMIN, ADMIN_AUDITOR, AUDITOR.

Lệnh mặc định tạo fixture ký/thực hiện qua `scripts/e2e.mjs`, trong thư mục tạm tự xoá. Không chụp
Docker logs của project mặc định: child E2E đặt `E2E_DOCKER_LOGS=0` để không đụng stack khác.
Bảng có 401 cho hai ca token trên mỗi route đọc/ghi; 403 cho role không được ma trận hiện hành cấp;
đọc hợp lệ là đối chứng. Chỉ lỗi HTTP thực tế đúng kỳ vọng được tính PASS. Timeout/lỗi mạng không
phải bằng chứng phân quyền.

Để dùng fixture đã tạo:

```sh
node scripts/check-rbac.mjs http://127.0.0.1:3010/api/v1 --fixtures /tmp/scwb-fixtures.json
```

JSON fixture chỉ chứa `contractId`, `sessionId`, `milestoneId`, `paymentOrderId` thực có, không token.
Có thể dùng kết quả E2E rồi bổ sung milestone/payment ID. Decision cần một evaluation đã lưu của
milestone, payment cần một order đã có; script không chấm facts giả hay tạo lệnh chi để lấp chỗ trống.
`--no-bootstrap` chỉ bỏ tạo fixture, **không** biến thiếu fixture thành PASS. Không đưa fixture vào Git.

Đối chứng BR-A01 đọc cùng bản ghi bằng actor trong tổ chức được 200 rồi mới kiểm actor khác tổ chức
nhưng **vẫn có quyền đọc**. Nhà cung cấp là bên hợp đồng hoặc người được gán ký không phải người lạ.
Cần một tài khoản seed ngoài cả hai tổ chức để kiểm các bản ghi hợp đồng/ký/thực hiện/quyết định/chi.
Nếu không có, dòng là BLOCKED và lệnh thoát 1. Seed directory tối thiểu có thể chưa có finance hoặc
buyer thứ ba; dùng bộ seed đã được nhóm chuẩn bị, không tự nâng quyền hay tạo token.

Audit dùng AUDITOR có scope all làm đối chứng, ADMIN_AUDITOR scope org để kiểm danh sách lọc.
Không coi một danh sách rỗng hoặc hai phản hồi 404 là bằng chứng chống đọc chéo tổ chức.
Identity kiểm ORG_ADMIN không đổi được mật khẩu user SUPPLIER khác tổ chức. **Đây là probe cuối**:
nếu service có lỗi và cho qua, mật khẩu demo có thể bị đổi; chỉ chạy trên stack `scwb` dùng một lần.
Script ghi FAIL và không sửa service hay che lỗi. Stack được huỷ bằng `down -v` sau khi lưu báo cáo.

Nguồn route là `service/openapi.yaml` từng sibling. Quyền dùng `x-permission`; nơi OpenAPI chưa ghi,
đọc decorator thật bằng AST TypeScript, đối chiếu khóa với `packages/contracts/permissions.json`.
Quyền có thể sửa lúc chạy nên kỳ vọng role lấy từ snapshot `/permissions/matrix`; header báo phiên bản.
Không sửa OpenAPI/controller của service khác. Snapshot commit và trạng thái dirty có trong báo cáo.

```sh
node scripts/check-rbac.mjs --plan       # xác nhận binding; không gọi HTTP, không phải live PASS
node --test scripts/check-rbac.test.mjs  # test harness/contract parser, không cần Docker
```

Stdout là bảng Markdown. `--json <path>` ghi metadata/bảng, không ghi access token, password hay body.
Chế độ live thoát 1 nếu có FAIL, BLOCKED hoặc NOT_RUN; `--plan` thoát 0 khi đối chiếu hợp đồng hợp lệ.
Dùng URL khác nếu cổng đã có người dùng. Script từ chối các cổng bị loại trong yêu cầu chạy riêng.
