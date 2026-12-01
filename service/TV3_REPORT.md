# Báo cáo triển khai và kiểm tra TV3

## Rà soát phạm vi độc lập

- S1 có hồ sơ khôi phục trước khi gọi khoá hợp đồng. Test dừng tiến trình signing ngay sau khi TV2 giả đã khoá rồi chạy lại trên cùng kho dữ liệu. Hợp đồng được đưa về AGREED và tạo phiên mới được. F3 tiếp tục kiểm tình huống lỗi ở bước tạo phiên.
- Tra cứu SHA-256 kiểm các bản đã niêm phong của phiên hoàn tất. Khi nhiều bản còn nguyên vẹn cùng khớp, kết quả VALID kèm cờ nhiều bản khớp. Web hiển thị thông báo thay vì gắn một hợp đồng cụ thể.
- Web ký trực tiếp, có nút tải văn bản đã niêm phong. Phần tra cứu phiên trên trang chủ nằm trong feature signing và dùng locale VI/EN. Các màn ký và chuẩn bị dùng breadcrumb chung.
- Smoke test qua gateway và overlay Docker dùng riêng FAKE-C-SMOKE. Qua API đã kiểm ký sai lượt, ký hai bên, tải bằng tài khoản nhà cung cấp, tra cứu công khai theo byte tải xuống và xác minh chứng thư mô phỏng.
- Qua RabbitMQ, TV4 giả nhận `evidence.verified` cho chứng từ mẫu hợp lệ và `evidence.rejected` với `CERTIFICATE_REVOKED` cho chứng từ mẫu bị thu hồi.
- Mock TV2, TV4 và TV6 tiếp tục phục vụ demo. Khi tích hợp, TV2 cần xác nhận khoá và bù trừ theo sagaId, TV4 xác nhận gói và kết quả chứng từ, TV06 xác nhận nhận sự kiện. Xác thực job sau khi token người dùng hết hạn vẫn cần TV01 và TV02.
- Nhật ký triển khai bên dưới giữ kết quả của các mốc trước. Phần hướng dẫn hiện hành nằm tại `btl-backend/postman/TV3_DOCKER.md`.

## Kết quả cập nhật 29/11/2026

- Trên Chrome, đã dựng PDF tiếng Việt từ hợp đồng mock, xem trang bằng PDF.js, gắn hai vị trí, tạo phiên từ web, ký bên mua qua thiết bị mô phỏng, ký bên cung cấp và xác minh SHA-256 với người dùng chưa đăng nhập.
- Backend niêm phong trước khi gọi TV2 kích hoạt. Test giữ phiên đang xử lý lúc mock TV2 trả 503, sau đó xác nhận phiên hoàn tất và chỉ phát một sự kiện khi TV2 phục hồi.
- Trên Docker với PostgreSQL, RabbitMQ, Identity và gateway, đã gửi hai yêu cầu xác minh từ TV4 giả, nhận kết quả đạt và `CERTIFICATE_REVOKED` tại hai consumer mô phỏng. Bộ test BR-A12 còn kiểm sai chữ ký, chứng thư hết hạn, dấu thời gian sai và hóa đơn không tìm thấy.
- F3 đã đo 20 yêu cầu mỗi nhóm. Nhóm TV2 giả từ chối bù trừ có 20 hợp đồng còn ở `SIGNING`, nhóm cho phép bù trừ có 0. Bảng đo ở `btl-backend/docs/thi-nghiem/F3_SAGA_S1.md`.
- Hợp đồng, hai consumer nghiệp vụ và chứng thư dùng trong lần nghiệm thu này là mô phỏng. API setup, snapshot, quyền gọi transition và idempotency cần được TV2/TV4 xác nhận khi thay mock. DOCX vẫn tải và ký được theo lượt, giao diện đặt ô trực quan dùng PDF. Ô chữ ký hiển thị trên web và nằm trong dữ liệu ký.
- Chạy demo độc lập theo `btl-backend/postman/TV3_DOCKER.md`. Các mục bên dưới ghi lại trạng thái triển khai ngày 28/11 trước cập nhật này.


Ngày: 28/11/2026. Nhánh làm việc của backend signing và frontend: `feat/signing-tv3-completion`.

## Cập nhật: danh sách và dữ liệu mẫu trên Docker

### Bổ sung văn bản có thể đọc trước khi ký

- Thêm FAKE-C-004, tên `[Mẫu] Thiết kế website — văn bản đầy đủ`. PDF tiếng Việt ở `service/test/fixtures/FAKE-C-004.pdf`, có các bên, phạm vi, giá trị 1.000.000 đồng, tiến độ, điều kiện chi, trách nhiệm và thứ tự ký. Đây là văn bản minh họa được ghi rõ là dữ liệu thử.
- Tạo lại PDF bằng `python service/test/generate-demo-document.py` (cần reportlab và font Unicode; mặc định Times New Roman Windows, có thể đặt TV3_PDF_FONT). PDF đã có sẵn nên chạy seed không cần Python.
- Frontend thêm `SigningDocument`: bấm Xem tài liệu để tải qua endpoint có kiểm quyền và kiểm hash, xem PDF bằng iframe blob URL, mở tab mới hoặc tải xuống. Token chỉ đi qua header, không nằm trong URL. Định dạng khác có nút tải thay cho iframe.
- Bổ sung grants SUPPLIER=assigned cho documents:read/download trong ma trận service signing; DocumentsService vẫn kiểm người được gán ký, không cho nhà cung cấp ngoài phiên đọc tệp.
- Mock TV2 lưu trạng thái vào volume khi dùng Docker, tránh mất trạng thái khóa khi restart. Đã chuyển trạng thái fixture đang có sang volume trước khi nạp mẫu mới.
- Kiểm tra: 13 test màn ký/xem tài liệu đạt; 7 nhóm test backend đạt, bao gồm supplier được gán tải được tệp và supplier ngoài phiên bị 403; lint/build frontend đạt. API qua web 5175 trả PDF 62.382 byte cho cả hai tài khoản và SHA-256 khớp session. Chưa kiểm chứng PDF bằng trình duyệt tự động.

- Bổ sung `GET /signing-sessions`: chỉ trả tóm tắt các phiên thuộc tổ chức người gọi hoặc có người gọi được gán ký, không trả proof.
- Trang chủ sử dụng feature `SigningHomePage` và widget `SigningSessionList`; có nút mở phiên, trạng thái chờ, trạng thái rỗng và lỗi tải. Không cần nhớ ID để mở ký nữa.
- Thêm `service/test/seed-demo.mjs`, tạo ba fixture FAKE-C-001/002/003 bằng API thật; FAKE-C-002 cho nhà cung cấp ký trước. Chạy lại không thêm phiên trùng.
- Docker dùng overlay `btl-backend/postman/compose.tv3.yaml`: chỉ signing trỏ sang mock TV2, tài liệu lưu vào volume signing-demo-data. Đây là chế độ test tường minh, không phải tích hợp TV2 thật.
- Đã build và khởi động overlay trong bộ Docker cổng 3400, nạp ba hợp đồng. Xác nhận qua proxy frontend cổng 5175: buyer và supplier đều nhận HTTP 200, mỗi bên thấy ba phiên và đúng lượt của mình.
- Kiểm tra thay đổi này: 7 nhóm test backend và 5 test widget danh sách đều đạt; typecheck/build frontend và lint phần sửa đạt. Chạy seed lần hai xác nhận không tạo trùng. Chưa kiểm tra bằng trình duyệt tự động.
- Lệnh chạy lại và seed: xem `btl-backend/postman/TV3_DOCKER.md`. Khi chỉ chạy compose.yaml gốc, signing quay về service contract thật; cần giữ overlay để ký fixture FAKE-*.

## 1. Phạm vi và kết luận

Đã sửa và kiểm tra phần backend ký/tài liệu, hai màn web ký và xác minh, cùng công cụ mock để làm độc lập với TV2. **Chưa đủ điều kiện tuyên bố hoàn thành toàn bộ TV3.** Kiểm thử với mock không chứng minh tích hợp thành công với TV2, TV4, TV6 hoặc stack PostgreSQL/RabbitMQ thật.

Trước khi bắt đầu, repo đã có nhiều tệp TV3 chưa commit: backend signing/simulator/test/OpenAPI, frontend signing/router/HomePage, compose và Postman. Giữ các thay đổi đó, hoàn thiện tiếp; không coi toàn bộ các tệp này là mới được viết trong phiên này. Không commit, push hay sửa mã CodeCash.

## 2. Công việc độc lập đã thực hiện

| Phần | Thay đổi trong phiên này | Kết quả mong đợi |
| --- | --- | --- |
| Build backend | Sửa các lời gọi Repository dùng đối tượng audit sai kiểu; thêm `src/audit.ts` | Build TypeScript được; audit vẫn đi qua chuỗi băm của Repository |
| DTO | Thêm `signing.dto.ts`, class-validator/class-transformer và DTO cho body ký/xác minh | Sai kiểu và trường thừa bị ValidationPipe từ chối |
| Phân quyền | Gắn RequirePermission; giới hạn đọc tài liệu theo tổ chức/người ký, phiên ký theo tổ chức/người ký, kết quả xác minh theo tổ chức | Người dùng không thể đọc tuỳ ý bằng cách đoán ID |
| BR-A09 | Kiểm tra thứ tự step liên tục; giữ đúng người, đúng lượt, chống ký lại; chặn IMAGE khi bắt buộc ký số hoặc ở lượt cuối | 403 NOT_ASSIGNED_SIGNER; 409 NOT_YOUR_TURN/ALREADY_SIGNED/IMAGE_NOT_ALLOWED |
| Simulator | Sửa đường dẫn client và route tương thích `/api/v1/signatures` | Không còn 404 khi service gọi simulator |
| Chữ ký | Kiểm Ed25519 thật trên digest payload của simulator; pin fingerprint tuỳ chọn; kiểm proof trước hoàn tất lượt | Chữ ký giả hoặc payload bị sửa bị từ chối |
| BR-A10 | Xác minh tệp trước hoàn tất lượt; public verify đọc lại nội dung | Đổi byte tệp không còn được báo VALID; trả INVALID |
| Xác minh phiên | Kiểm phiên hoàn tất, documentId khớp phiên, SHA-256 và proof khớp người/lượt/tài liệu | Không xác minh đạt một phiên chưa hoàn tất hoặc gắn nhầm tài liệu |
| Chờ nhà ký | Trả lại request đang pending cho cùng lượt; kiểm thử tắt/bật simulator | 202 PENDING_PROVIDER; đối soát hoàn tất sau khi simulator phục hồi |
| Khôi phục xác minh | Quét lại job VERIFYING, chặn hoàn tất hai lần | Job tồn tại có thể tiếp tục sau restart; không phát sự kiện hoàn tất hai lần |
| Web ký | TanStack Query/Mutation, polling, giữ khóa idempotency khi thử lại, chỉ hiện nút ký cho người đến lượt; withPermission | Không phải tải lại trang để cập nhật lượt, không cho người khác bấm ký |
| Web xác minh | Poll kết quả VERIFYING; ẩn thao tác cần đăng nhập với khách; thêm trạng thái INVALID | Khách tra cứu hash được, kết quả bất đồng bộ tiếp tục cập nhật |
| Ngôn ngữ/test | Namespace signing vi/en, renderWithApp, userEvent, helper kiểm hash/IMAGE | Có thể đổi ngôn ngữ và chạy test theo nền của frontend |

Các phép kiểm chứng thư/thu hồi/dấu thời gian/hoá đơn hiện vẫn là mô phỏng có sẵn. Chưa có adapter chứng thư, OCSP/CRL, TSA hay cơ quan thuế thật; bằng chứng SIMULATED không chứng minh tính hợp lệ pháp lý.

## 3. Phần phụ thuộc đã chuẩn bị

1. **TV2:** mock HTTP `service/test/mock-contract.mjs` với hợp đồng `FAKE-C-001` ở AGREED và `FAKE-C-DRAFT` ở DRAFT; khóa, kích hoạt, bù trừ qua transitions. Đề xuất START_SIGNING trả snapshot gói v1. Ngoài chế độ demo, không tự điền số tiền/hợp đồng giả khi thiếu snapshot.
2. **Saga S1:** giữ bù trừ ngược. Nếu gọi mở khóa TV2 thất bại, ghi PENDING và đối soát lại; trả SAGA_COMPENSATION_PENDING thay vì tuyên bố đã bù trừ. Token chuyển tiếp hiện được giữ trong bản ghi pending; cần thống nhất xác thực nội bộ và xử lý token hết hạn với TV1/TV2.
3. **TV4/TV6:** kiểm tra sự kiện contract.activated được ghi vào outbox với schema SCW_CONTRACT_PACKAGE_V1. Chưa có bằng chứng TV4 nhập thành công hoặc TV6 nhận trên RabbitMQ thật.
4. **Postman repo cha:** thêm file multipart, tự lưu documentId/hash/sessionId, thêm tài khoản supplier và lượt ký 2. Ca sai lượt dùng token supplier để nhận đúng 409 thay vì lỗi người ký hoặc step không tồn tại.

## 4. Đối chiếu đủ 12 công việc trong thẻ TV3

| # | Yêu cầu | Mức đáp ứng hiện tại |
| --- | --- | --- |
| 1 | Đọc nguồn, xác định phạm vi, nhánh | Đã đọc hướng dẫn, thẻ TV3, mã ký cũ, BR-A09…A12; đã tạo nhánh |
| 2 | OpenAPI/SERVICE, gói v1 được TV2/TV4 duyệt | Tài liệu có; giao kèo snapshot mới là đề xuất, chưa được duyệt |
| 3 | Kho tài liệu, dựng PDF, 415/413 | Upload/hash/magic bytes và 415/413 có test; chưa dựng văn bản đầy đủ từ điều khoản; demo chỉ là PDF stub |
| 4 | Phiên ký, thứ tự, idempotency | Có kiểm thử HTTP cho đúng người/lượt, replay, ký lại; chưa kiểm thử cạnh tranh nhiều instance |
| 5 | Simulator, timeout 3s, pending, đối soát | Có simulator, timeout/breaker và kiểm thử outage/recovery; chưa đo ca delay thực tế 5s |
| 6 | Saga S1 và bù trừ | Kiểm thử lỗi bước 3 về AGREED với mock; đã thêm chờ bù trừ, chưa kiểm thử TV2 thật/restart nhiều instance |
| 7 | Niêm phong, kích hoạt, sự kiện S2 | Có test trạng thái ACTIVE và outbox; TV4 nhập gói thật chưa xác nhận |
| 8 | BR-A12, xác minh và sự kiện | Kiểm toàn vẹn/proof được cải thiện; chứng thư/thu hồi/TSA/hoá đơn còn mô phỏng đơn giản; chưa consumer verification.requested |
| 9 | Khách tra cứu không đăng nhập | Có route public, test VALID/UNKNOWN/INVALID và hash sai; gateway đã có cấu hình route public |
| 10 | Web ký/xác minh, ≥5 test/màn | Hai màn có test; chưa có màn thiết lập vị trí ký, tạo phiên/chọn người ký, preview PDF và thiết bị điện thoại đầy đủ |
| 11 | Compose/gateway/Postman/stack | Compose/gateway có cấu hình sẵn; đã sửa Postman thành 7 request; chưa chạy job stack toàn hệ thống |
| 12 | Thí nghiệm F3, bảng số liệu | Có một ca lỗi bước 3 với mock; chưa có benchmark nhiều hợp đồng trước/sau |

Một ca F3 kiểm tra trạng thái quan sát: trước S1 = AGREED, sau khóa = SIGNING, sau lỗi/bù trừ = AGREED; hợp đồng kẹt sau bù trừ trong ca này = 0/1. Đây là kiểm thử chức năng một mẫu, không phải kết quả thí nghiệm thống kê.

## 5. Cách dùng fake data để test độc lập

### Cách A — kiểm thử tự động, không cần thành viên khác

Trong `D:\btl\btl-backend-signing`:

```powershell
corepack pnpm typecheck
corepack pnpm test
```

Test dùng data/trust tạm, fake TV2 HTTP và simulator riêng; không dùng .data CodeCash. Test service bật SIGNING_DEMO_MODE=1 để dữ liệu giả chỉ tồn tại trong môi trường kiểm thử. Kiểm thử outage dừng simulator rồi khởi động lại và đợi phiên COMPLETED.

### Cách B — fake TV2 để thử bằng Postman

Terminal 1, từ repo signing sau khi build:

```powershell
node service/test/mock-contract.mjs
```

Terminal 2:

```powershell
$env:API_PORT = '3004'
$env:CONTRACT_URL = 'http://127.0.0.1:3902'
$env:STORAGE_DRIVER = 'file'
$env:DATA_DIR = '.data-tv3-fake'
corepack pnpm --filter ./service dev
```

Không cần bật SIGNING_DEMO_MODE nếu upload tài liệu trước: mock đã trả snapshot. Nếu có JWKS_URL/.env cấu hình khóa khác, cần dùng cùng khóa local hoặc đăng nhập identity test tương ứng; không chép khóa production sang mock. Tắt BUS_URL trong profile thử độc lập nếu chưa có RabbitMQ.

- GET `http://127.0.0.1:3902/__fixtures` lấy tokens.buyer/tokens.supplier; đây là token local chỉ dành cho test.
- Import `btl-backend/postman/signing.postman_collection.json`; đặt baseUrl=`http://127.0.0.1:3004/api/v1`, contractId=`FAKE-C-001`, token=buyer, supplierToken=supplier, buyerUserId=`fake-buyer`, supplierUserId=`fake-supplier`.
- Chọn một PDF test ở request upload. Chạy tạo phiên, ký sai lượt, ký buyer, ký supplier, xác minh rồi tra cứu hash.
- GET lại __fixtures để xem transitions và ACTIVE. Khởi động lại mock sẽ đưa fixture về AGREED; dữ liệu signing còn phiên cũ thì dùng DATA_DIR mới cho lượt thử mới.
- Muốn thử simulator của service: terminal khác đặt SIGNER_PORT=3903 rồi `node service/dist/simulator/main.js`; đặt SIGNER_URL=`http://127.0.0.1:3903` ở terminal chạy signing trước khởi động. SIMULATOR_DELAY_MS=5000 tạo timeout; SIMULATOR_FAIL_RATE=1 tạo lỗi; SIMULATOR_MODE=async tạo phản hồi pending.
- Khi không đặt SIGNER_URL, chữ ký local Ed25519 chỉ là mô phỏng. Không suy ra đã gọi được SmartCA/MySign thật.

### Cách C — giả backend cho giao diện

Các test MSW trong `src/features/signing/pages/*.test.tsx` trả session/hash/verification theo API. Thêm fixture cho VERIFYING → VERIFIED/REJECTED, lỗi 403/409 và timeout. MSW chỉ được bật trong test hoặc profile demo rõ ràng; không trả fake thành công trong API client production.

### Cách D — thay TV4/TV6 bằng consumer kiểm chứng

Trước mắt kiểm file `DATA_DIR/records.json`, trường outbox, event.type và event.data.package. Không sửa/xóa outbox/audit bằng tay. Khi RabbitMQ có sẵn, dùng queue test riêng nhận contract.activated/evidence.verified/evidence.rejected, lưu eventId để kiểm tra nhận lặp, rồi thay consumer giả bằng execution/audit thật. Cách D là hướng dẫn phối hợp, chưa phải một consumer được triển khai trong phiên này.

## 6. Kiểm tra và giới hạn nghiệm thu

- Backend: typecheck/build, bộ test chassis, test service, smoke HTTP; kết quả cuối ghi ở phần cập nhật bên dưới.
- Frontend: lint/typecheck, test với coverage và build production. Coverage nền toàn repo đã đạt ngưỡng 50%; không dùng số coverage này để tuyên bố từng dòng signing đều đã được kiểm tra.
- `pnpm check` frontend dừng ở format:check vì nhiều tệp nền chưa đúng định dạng; không tự sửa phần nền bị cấm. Các bước coverage/build được chạy riêng để vẫn có bằng chứng kiểm tra.
- Backend format:check cũng báo nhiều tệp nền có sẵn; chỉ format service thuộc phạm vi TV3.
- check:docs/check:base phụ thuộc Git fetch và cách script tính diff. Các tệp mới chưa commit có thể không nằm trong diff của script; phải review cả git status.
- Chưa chạy PostgreSQL/RabbitMQ full stack, kiểm thử trình duyệt thật, CA thật, kiểm chứng consumer TV4/TV6 hoặc nhờ người TV2/TV4 duyệt.

## 7. Việc tiếp theo cần phối hợp

1. TV2 xác nhận endpoint transitions, snapshot, cách kiểm người được tạo phiên và danh sách người ký hợp lệ; quyết định cơ chế xác thực job khi token người dùng hết hạn.
2. TV4 xác nhận ContractPackageV1 bằng dữ liệu thật và nhận sự kiện evidence.*; kiểm ảnh hưởng VERIFYING/REJECTED tới quyết định nghiệp vụ.
3. TV6 thống nhất verification.requested, inbox idempotency và các queue; kiểm relay/outbox qua broker thật.
4. TV3 còn cần hoàn thiện dựng PDF/preview, vị trí ký, luồng tạo phiên trên web, adapter mô phỏng BR-A12 có đầy đủ ca âm, test cạnh tranh/restart, thí nghiệm F3 nhiều mẫu và job stack trước nghiệm thu toàn bộ.
