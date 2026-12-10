# Rà soát tích hợp trước deploy — 09/12/2026

## Kết luận

Đã pull `main` của cả 9 repo, kiểm PR và CI trên GitHub. Tại lần rà này không còn PR mở;
CI mới nhất của main cả 9 repo đạt. Backend #53, web #103/#104, Execution #16 và Signing
#23/#24 đã merge. Gateway #52 được giữ nguyên, không cần revert vì lỗi lệch nền cũ.

Trạng thái “Merged” không đồng nghĩa mã đã có trên main của mọi repo. Web #89 đã vào base
sau lượt sync #103; main còn thiếu 4 commit. Payment #22 đã vào `feat/tv5-payment-payos`,
main còn thiếu 4 commit (harness F2 và báo cáo). Sáu service NestJS chưa đồng bộ chassis
TypeORM của base. Decision dùng Python, không kéo chassis NestJS.

Đã chuẩn bị và kiểm thử các nhánh tích hợp **cục bộ**, chưa push hoặc merge lên GitHub.
Các main gốc trên máy vẫn nguyên và sạch. Chưa tạo tài nguyên cloud thật.

## Hai lỗi cấu hình cloud đã sửa

1. Blueprint thiếu `EXECUTION_URL` cho Signing: API tải chứng từ cần gọi Execution để kiểm
   bên nộp, mốc và hợp đồng. Health xanh không phát hiện thiếu biến này. Đã tham chiếu URL
   công khai HTTPS của Execution trong cả generator và render.yaml.
2. Lệnh Payment của Blueprint gọi `createBankSimulator(config)` nên vẫn chọn RAM mặc định,
   dù Payment #20 đã có kho PostgreSQL. Đã chọn SIMULATOR/PostgreSQL rõ ràng, truyền repository,
   chờ `init()` trước khi mở API và đóng simulator khi dừng. Đã kiểm cú pháp lệnh và chạy thật
   trong image Payment; lỗi khởi tạo không đưa credential ra log.

## Kiểm chứng

| Phạm vi | Kết quả |
| --- | --- |
| Main mới nhất, database/broker tạm riêng | E2E 10/10: đăng nhập, tạo/sửa hợp đồng, thành viên, xác nhận hai bên, PDF, phiên ký, hai chữ ký, kích hoạt/Execution, audit chain |
| Sáu service sau sync TypeORM | Build Docker thành công; E2E 10/10, đọc lại được dữ liệu và audit của lượt main trước đó |
| Cấu hình Signing kiểu cloud | Không gắn volume; bytes PostgreSQL, master key và audit key cố định bằng env thử nghiệm; E2E 10/10 |
| Mất đĩa Signing | Tạo lại container: PDF gốc/chứng từ giữ SHA-256; tải PDF đã ký kiểm proof thành công; tải chứng từ có kiểm quyền Execution thành công |
| Payment simulator | Gửi giao dịch, restart container, tra theo idempotency key: giữ transferId, bankReference, số tiền và SETTLED |
| Web main | 794 test đạt, coverage và build đạt |
| Web sau sync #89 | 795 test đạt; coverage statements 87.52%, branches 79.60%, functions 87.66%, lines 88.83%; build đạt |
| Identity / Contract / Execution / Audit sau sync | Typecheck, lint, format, test và smoke đạt; test service lần lượt 48/193/32/11 đạt |
| Signing sau sync | 42 test đạt, 1 timeout ở lượt tải cao, 1 PG bỏ qua; ca timeout chạy lại riêng đúng thư mục service đạt |
| Payment sau sync | 299 test đạt, 3 timeout ở lượt tải cao, 7 PG bỏ qua; chạy lại ba tệp liên quan với concurrency=1 đạt |
| Chassis/scripts | Mỗi repo 97 đạt, 9 bỏ qua vì không cấu hình DB/broker test trực tiếp; PG của stack E2E là thật |
| Cổng phạm vi/tài liệu | check:base và check:docs cả sáu nhánh sync đạt |
| Core hosting sửa | Typecheck/lint/format/test/base/docs đạt; lượt helper cuối 7 đạt, 1 PG bỏ qua; schema Render chính thức đã lưu không lỗi |
| RBAC trên stack tạm bật demo-login | 119 PASS, 0 FAIL, 2 BLOCKED; không gọi đây là toàn bộ RBAC đạt |

Một lượt web chạy cùng Docker build và các suite khác bị 16 timeout; đã chạy lại toàn bộ
795 test bằng một worker và đạt. Không tăng timeout trong mã hoặc hạ ngưỡng coverage để vượt.

## Giới hạn kiểm chứng còn lại

- Hai ca RBAC bị BLOCKED: thiếu paymentOrderId hợp lệ cho đối chứng cùng tổ chức; Audit thiếu
  tập bản ghi đủ metadata và đối chứng scoped khác tổ chức. Chưa kết luận hai ca này đạt hoặc
  rò dữ liệu. Cần tạo thêm fixture nghiệp vụ và chạy lại khi nghiệm thu đầy đủ phân quyền.
- Checker RBAC cũ dùng demo-login. Lượt E2E/cloud và kiểm mất đĩa dùng DEMO_LOGIN=false;
  chỉ bật demo-login ở stack tạm riêng cho checker, rồi xóa toàn bộ stack. Blueprint giữ false.
- Guard Vercel từ chối `gateway.invalid` đúng thiết kế. Cần cấu hình URL gateway thật trước
  khi Vercel build; không bỏ guard, không điền URL của một deployment không thuộc dự án.
- Đây là kiểm thử local bằng các image thật. Chưa xác minh TLS/kết nối tới tài khoản
  Render/Neon/CloudAMQP/Vercel hoặc dashboard sau đăng nhập. Không coi đây là production đã deploy.
- Ngân hàng và chữ ký local vẫn là mô phỏng; provider thật, OAuth hoặc AI cần cấu hình riêng.

## Các nhánh cục bộ đã chuẩn bị

| Repo | Nhánh | Đích khi mở PR |
| --- | --- | --- |
| Backend cha | core/deploy-readiness-fixes | base, sau đó sync main |
| Web | core/deploy-web-sync-20261209 | main |
| Identity, Contract, Signing, Execution, Payment, Audit | sync/deploy-base-20261209 (riêng mỗi repo) | main |

Nhánh Payment bao gồm luôn phần F2 còn thiếu của #22. Xung đột lockfile ở Identity, Contract,
Signing được giải từ manifest đã merge và giữ dependency service; frozen install/build đã đạt.
README Identity giữ phần giới thiệu service trước tài liệu nền mới. Không sửa mã service/src
của sáu service trong lượt sync này.

Thứ tự tích hợp: core hosting vào base rồi sync backend main; sáu sync service và web vào
main của từng repo; kiểm CI lại ở đúng commit trước Apply Blueprint. Không merge main nghiệp vụ
ngược vào base. Main backend hiện đã chứa base trước hai sửa cấu hình mới của báo cáo này.

Bản chứng cứ local nằm ở `.deploy-review/20261209/` tại workspace, gồm revisions.json, ba
báo cáo E2E, SHA tài liệu/giao dịch trước và sau restart, kết quả RBAC. Credential thử nghiệm
không đưa vào Git. Container/volume thuộc project scw-deploy-review-20261209 được dọn sau kiểm.
