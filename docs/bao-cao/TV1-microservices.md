# Báo cáo môn Kiến trúc Microservices: nháp phần Thành viên 1

Hệ thống Smart Contract Workflow (SCW). Số liệu và trạng thái mã lấy ngày 03/12/2026 từ nhánh `main`
của các repo (commit ở `TV1-ON-TAP.md` §0). Bảng theo dõi mục, số trang và danh sách hình: `TV1.md`.

Khi dàn trang: bỏ các dòng *Nguồn*, thay các thẻ `[HÌNH]`, xử lý hết các thẻ `[THIẾU]`.

---

## 1.3. Vai trò và luồng tổng thể

SCW là nền tảng cho hai phía của một hợp đồng trả tiền theo mốc: **bên mua** và **nhà cung cấp**, thêm
đơn vị vận hành nền tảng. Hệ thống có chín vai trò đăng nhập và một người dùng khách.

| Vai trò | Thuộc | Việc chính |
| --- | --- | --- |
| Khách | không đăng nhập | xác minh một văn bản bằng mã băm; nhận lời mời |
| `ORG_ADMIN` | công ty | quản trị tài khoản công ty mình, mời thành viên với các vai trò được cấp |
| `CONTRACT_OWNER` | bên mua | soạn hợp đồng và mốc, phê duyệt, mở và đóng tranh chấp |
| `LEGAL_REVIEWER` | bên mua | rà soát điều khoản, nộp chứng từ thuộc bên mua |
| `FINANCE_APPROVER` | bên mua | phê duyệt tài chính, lập lệnh chi |
| `SECONDARY_APPROVER` | bên mua | phê duyệt cấp hai |
| `SUPPLIER` | nhà cung cấp | rà soát, ký, nộp chứng từ và hoá đơn |
| `ADMIN_AUDITOR` | kiểm soát | xử lý ngoại lệ, đọc nhật ký trong tổ chức |
| `AUDITOR` | kiểm toán | chỉ đọc, kiểm chuỗi băm |
| `SYSTEM_ADMIN` | vận hành | cấu hình, tài khoản, ma trận quyền, hàng đợi lỗi |

Luồng tổng thể: bên mua soạn hợp đồng từ mẫu và chia thành các mốc; hai bên rà soát và cùng xác nhận
một phiên bản điều khoản; ký tuần tự và niêm phong văn bản; hợp đồng đã ký chuyển sang giai đoạn thực
hiện; các bên nộp chứng từ, phê duyệt, mở tranh chấp; hệ thống chấm từng mốc theo bộ luật đã thoả thuận
và đề xuất trả, giữ, phạt hoặc từ chối; kế toán lập và duyệt lệnh chi; mọi thao tác vào nhật ký chuỗi
băm.

Ba nguyên tắc tách nhiệm vụ được cưỡng chế ở máy chủ: kiểm soát viên xử lý ngoại lệ còn quản trị nền
tảng chỉ quản trị tài khoản và cấu hình (SoD-1); ngoại lệ phải do người khác người đề xuất duyệt
(SoD-2, đã thiết kế, chưa có mã ở service thực hiện); một người không vừa thực hiện vừa phê duyệt cùng
một mốc (BR-A07, đã có).

[HÌNH: MS-1-1-luong-theo-vai-tro, sơ đồ BPMN luồng tổng thể theo làn vai trò, thêm làn chỉ service thực
hiện từng bước; nhãn theo SCW]

*Nguồn: `docs/PHAN_TICH_THIET_KE.md` §2; `packages/contracts/permissions.json`;
`btl-backend-contract/service/src/contracts/members.ts`.*

---

## 2. Kiến trúc

### 2.1. Hiện trạng ban đầu và vì sao tách

**Hiện trạng ban đầu.** SCW kế thừa một phiên bản trước viết dưới dạng khối: một ứng dụng máy chủ
NestJS chia mô-đun, engine quyết định viết bằng Python chạy như tiến trình con của ứng dụng đó, và một
ứng dụng web. Tính đến hết ngày 26/11/2026 kho mã cũ có 263 commit. Bản nháp hợp đồng, văn bản ký và
hợp đồng đang thực hiện dùng chung một tệp kiểu dài 1.707 dòng và chung bảng dữ liệu.

[HÌNH: MS-2-1-kien-truc-cu, kiến trúc một khối trước khi tách]

**Bài toán và tải.** Mỗi lần chi một mốc, người phụ trách phải kiểm đủ chứng từ, đúng thẩm quyền, đủ
phê duyệt, không tranh chấp, số ngày trễ và tiền phạt, và chưa chi trước đó. Sai ở bất kỳ khâu nào dẫn
tới mất tiền hoặc tranh chấp pháp lý. Bộ dữ liệu mẫu của bài toán có 100 hợp đồng, 405 mốc, 1.134 sự
kiện, 65 bên. Nhóm ước lượng một doanh nghiệp vừa có vài nghìn hợp đồng mỗi năm và vài chục thao tác
ghi mỗi phút lúc cao điểm (ước lượng, không phải số đo). **Đây không phải bài toán tải lớn; một ứng
dụng một khối chia mô-đun đáp ứng được.** Vì vậy nhóm không lấy hiệu năng làm lý do tách.

**Lý do tách** đều đi ra từ phân tích bài toán:

1. **Ranh giới rủi ro khác nhau.** Chữ ký có hệ quả pháp lý, dòng tiền phải chống chi trùng, quyết định
   phải tái lập được, nhật ký phải độc lập với người bị kiểm toán. Tách ra thì mỗi phần có quyền truy
   cập dữ liệu riêng và một lỗi ở phần soạn thảo không chạm tới phần chi tiền.
2. **Ký và xác minh là chuỗi phụ thuộc ngoài dài nhất.** Nhà cung cấp ký số, kiểm thu hồi chứng thư,
   dấu thời gian, tra cứu hoá đơn điện tử, và ngân hàng ở phía chi tiền: mỗi hệ có thể chậm, đổi giao
   diện hoặc ngừng hoạt động.
3. **Phần quyết định phải thay được.** Luật thanh toán là thứ đổi nhiều nhất. Đặt engine sau một hợp
   đồng giao diện thì viết lại, đổi ngôn ngữ hay chạy nhiều engine không ảnh hưởng phần khác.
4. **Nhất quán chỉ cần trong từng vùng.** Chứng từ, phê duyệt, tranh chấp của một mốc phải nhất quán
   tức thì; nhật ký trung tâm hay việc hợp đồng đã ký tới phần thực hiện chậm vài giây không sai nghiệp
   vụ nào.
5. **Trách nhiệm trùng ranh giới.** Pháp chế, kế toán, kiểm toán là những người khác nhau với quyền khác
   nhau.

**Cái giá** nhóm chấp nhận: không còn giao dịch chung giữa các vùng nên phải dùng saga, outbox và
consumer idempotent; không join chéo nên phải chép dữ liệu có chủ đích; vận hành 9 repository, 7
database và 10 container thay vì một ứng dụng; lỗi ghép giữa hai service chỉ lộ khi chạy cả hệ.

*Nguồn: `docs/LUAN_CU_KIEN_TRUC.md` §1, §2.5; số commit đếm bằng `git log --all --until=2026-11-27`
ngày 03/12; số dòng `types.ts` và số bản ghi dữ liệu mẫu đếm trực tiếp từ tệp.*

### 2.2. Sơ đồ một trang, bảng service, dữ liệu, trách nhiệm

Hệ thống gồm **sáu service nghiệp vụ** (contract, signing, execution, decision, payment, audit), một
service định danh (identity), một gateway và một ứng dụng web. Mỗi service có repository, Dockerfile và
database PostgreSQL riêng.

[HÌNH: MS-2-2-toan-canh, sơ đồ một trang: web → gateway → 7 service; mỗi service một database;
RabbitMQ; vẽ nét liền cho đường đã có, nét đứt cho đường theo thiết kế chưa nối; vẽ lại từ
`docs/HE_THONG.md` §2 và sơ đồ ở `TV1-ON-TAP.md` §1.3]

| Service | Dữ liệu sở hữu | Trách nhiệm | Hiện trạng 03/12 |
| --- | --- | --- | --- |
| gateway | không | cửa vào duy nhất: định tuyến, kiểm token, giới hạn lưu lượng, CORS, mã truy vết, 503/504 | hoạt động |
| identity | tổ chức, người dùng, cấu hình, phiên, mã một lần, liên kết đăng nhập ngoài, hộp thư đi, phiên bản ma trận quyền | tài khoản, đăng nhập, phát token, mời thành viên, quản trị quyền | hoạt động |
| contract | bản nháp, mẫu hợp đồng, mẫu mốc, bình luận | soạn, chia mốc, thành viên, rà soát hai chiều, máy trạng thái | hoạt động |
| signing | văn bản, phiên ký, yêu cầu ký, xác minh, nhật ký saga | đóng băng văn bản, ký tuần tự, niêm phong, kích hoạt hợp đồng, xác minh | hoạt động; nhà ký từ xa là mô phỏng |
| execution | ảnh chụp hợp đồng, mốc, chứng từ, lịch sử | nhận hợp đồng đã ký, chứng từ, phê duyệt, tranh chấp, việc cần làm | một phần: chưa gọi decision; chưa có ngoại lệ, phụ lục, thanh lý |
| decision | lượt chấm, vết, bộ luật có phiên bản | chấm một mốc, lưu quyết định và vết, công bố bộ luật | hoạt động độc lập; chưa được execution gọi |
| payment | lệnh chi | lập lệnh từ quyết định trả tiền, chống chi trùng | một phần: có tạo và xem lệnh; chưa nối nguồn mốc nên tạo lệnh trả 503; chưa duyệt, chưa ngân hàng |
| audit | bản sao nhật ký, neo, thông báo, dấu đã xử lý | gom nhật ký, kiểm chuỗi băm, thông báo, hàng đợi lỗi | hoạt động |

Ba ranh giới dữ liệu được chốt:

1. **identity sở hữu tổ chức.** Service thực hiện chỉ giữ bản sao theo mã, đến cùng hợp đồng đã ký.
2. **Hợp đồng tồn tại ở hai nơi một cách chủ đích:** contract giữ bản đang thương lượng; execution giữ
   ảnh chụp bất biến của bản đã ký, kèm mã băm văn bản.
3. **decision không gọi ngược execution.** Bên gọi gửi trọn dữ kiện của một mốc, nên engine chạy, kiểm
   thử và thay thế được độc lập.

*Nguồn: `docs/HE_THONG.md` §1; `service/SERVICE.md` của từng repo; `compose.yaml`;
`infra/postgres-init.sql`.*

### 2.2a. Vì sao chia đúng sáu service

**Sáu tiêu chí.** Một ranh giới chỉ đáng giá khi hai bên khác nhau thật.

| Tiêu chí | Câu hỏi |
| --- | --- |
| T1 Ngôn ngữ nghiệp vụ | cùng một từ có nghĩa khác nhau ở hai bên không |
| T2 Dữ liệu và nhất quán | dữ liệu nào phải đổi trong cùng một giao dịch |
| T3 Nhịp thay đổi | hai phần có hay phải sửa cùng lúc không |
| T4 Rủi ro và quyền | lộ hoặc sai thì mất gì, ai được đụng |
| T5 Phụ thuộc ngoài | có gọi hệ thống bên ngoài hay đổi, hay ngừng không |
| T6 Cách hỏng và co giãn | phần còn lại có được chạy tiếp không; hình dạng tải có khác không |

| Service | T1 "từ khoá" riêng | T2 Nhất quán bên trong | T4 Rủi ro | T5 Phụ thuộc ngoài | T6 Khi hỏng |
| --- | --- | --- | --- | --- | --- |
| identity | người dùng, phiên, vai trò | tài khoản, phiên | giả token; nơi duy nhất giữ khoá ký | GitHub, Google (tuỳ chọn) | không đăng nhập mới; token còn hạn vẫn dùng ở các service kiểm tại chỗ |
| contract | "hợp đồng" là bản đang thương lượng | bản nháp, mốc, thành viên | sửa điều khoản sau khi chốt | không | không soạn được; hợp đồng đang chạy không ảnh hưởng |
| signing | "văn bản" là bản đóng băng có mã băm | văn bản, phiên, lượt | ký sai người, đổi văn bản sau ký | nhà ký, kiểm thu hồi, tra cứu hoá đơn | không ký, không xác minh; phần khác chạy |
| execution | "hợp đồng" là cam kết đang chạy | mốc, chứng từ, phê duyệt, tranh chấp | chứng từ của bên không thẩm quyền | không | không nộp, không duyệt được |
| decision | luật, phiên bản, quyết định, vết | bộ luật, lượt chấm | sai số tiền; phải tái lập được | không | theo thiết kế: chứng từ vẫn nhận, mốc chờ chấm |
| payment | lệnh chi, đối soát | lệnh chi | chi sai, chi trùng | ngân hàng | lệnh mới chờ |
| audit | mục nhật ký, đầu chuỗi, neo | bản sao nhật ký | người bị kiểm toán sửa lịch sử | dấu thời gian (sau này) | thao tác vẫn chạy, nhật ký đến sau |

**Số đo từ lịch sử mã (T3).** Nhóm gán mỗi tệp thay đổi của mã một khối vào vùng nghiệp vụ sẽ thành
service. Trong 145 commit đụng vùng nghiệp vụ, 68 (47%) chỉ đụng một vùng và 105 (72%) đụng tối đa
hai vùng. Tỷ lệ "đổi một mình" trong các commit tập trung: identity 65%, decision 57%, signing 52%,
execution 42%, audit 27%, contract 20%; payment khi đó mới có khung. Không cặp vùng nào áp đảo (cặp
nhiều nhất execution–signing, 6 commit). Giới hạn: lịch sử chỉ năm tuần trên một khối mã, và phép gán
làm thủ công, nên đây là chỉ dấu chứ không phải bằng chứng cho tương lai.

[THIẾU: TV1 đưa script hoặc bảng gán tệp–vùng vào phụ lục để người đọc tái lập được số đo; hiện repo chỉ
có kết quả]

**So sánh bốn phương án** theo số lời gọi đồng bộ giữa các service trong thiết kế:

| Phương án | Phê duyệt | Lượt ký | Lệnh chi | Nhận xét |
| --- | --- | --- | --- | --- |
| Sáu service nghiệp vụ (chọn) | 1 | 0, lượt cuối 1 | 2 và ngân hàng | hai lời gọi nằm đúng đường tiền, nơi cần saga |
| Gộp thô ba service | 0 | 0 | 0 | thay engine hay lỗi ngân hàng kéo cả phần thực hiện; quyền chi tiền chung database với quyền nộp chứng từ |
| Mỗi thực thể một service | 3–4 | 1 | 3–4 | engine coi chứng từ, phê duyệt, tranh chấp là một dòng sự kiện của mốc; chia ra thì mất thời điểm nhất quán |
| Tách thêm tài liệu, thông báo, bộ luật | 1 | 1 | 2 | thêm ba database và ba đường triển khai mà không khác biệt đủ mạnh |

**Ranh giới yếu.** contract là ranh giới yếu nhất: bản nháp, văn bản và hợp đồng thực hiện vốn dùng
chung kiểu dữ liệu. Cách giảm: gói hợp đồng có phiên bản (`SCW_CONTRACT_PACKAGE_V1`) là hợp đồng duy
nhất giữa contract, signing và execution; không chia sẻ tệp kiểu. Rủi ro này đã xảy ra khi tích hợp:
lần chạy đầu–cuối đầu tiên dừng ở bước ký vì signing gọi một đường dẫn contract không có và gửi sai tên
thao tác; đã sửa ở phía signing và contract. Một khoảng trống còn lại: gói hợp đồng v1 chưa mang đủ dữ
kiện mà engine cần (phạm vi luật, điều kiện bắt buộc, số phê duyệt tối thiểu, hạn mức người duyệt…),
phải chốt trước khi nối execution với decision.

**Dấu hiệu để xem lại:** hai service bị sửa cùng nhau trong hơn nửa số thay đổi suốt hai tuần; lời gọi
chéo xuất hiện trên đường đọc; một service lỗi kéo service khác trong thí nghiệm.

*Nguồn: `docs/LUAN_CU_KIEN_TRUC.md` §2.1–§2.8; `docs/E2E_KET_QUA.md` §2.*

### 2.3. Gateway và xác thực ba lớp

**Gateway** là điểm vào duy nhất, viết bằng TypeScript trên `node:http`; toàn bộ mã nguồn 278 dòng,
6 ca kiểm thử. Gateway chỉ áp chính sách, không đọc thân request và không chứa luật nghiệp vụ.

| Chính sách | Cách làm |
| --- | --- |
| Định tuyến | tiền tố đường dẫn dài nhất, khớp trên ranh giới đoạn, khai báo ở `routes.json`; không khớp trả `404 ROUTE_NOT_FOUND` |
| Kiểm token (lớp 1) | mọi route ngoài danh sách công khai cần JWT RS256 hợp lệ; thiếu `401 AUTHENTICATION_REQUIRED`, sai `401 INVALID_SESSION` |
| Giới hạn lưu lượng | cửa sổ một phút theo địa chỉ, mặc định 600; vượt `429 TOO_MANY_REQUESTS` |
| Thời hạn | 10 giây; quá hạn `504 UPSTREAM_TIMEOUT`, không kết nối được `503 UPSTREAM_UNAVAILABLE` |
| Truy vết | sinh hoặc giữ `x-request-id`, chuyển xuống mọi service |
| CORS | chỉ các nguồn web được cấu hình |
| Sức khoẻ | `GET /api/v1/health` gộp trạng thái bảy service |

Nhóm tự viết gateway vì số chính sách cần ít và muốn giải thích được từng chính sách; Kong hay Traefik
mạnh hơn nhưng thêm một hệ thống phải vận hành.

**Token.** identity ký access token bằng khoá riêng RSA (RS256), hạn 15 phút, kèm `kid`; công bố khoá
công khai ở `/.well-known/jwks.json`. Token mang sẵn thông tin người gọi (mã, vai trò, tổ chức) nên bên
kiểm không phải tra cứu. Nếu dùng khoá đối xứng chung, lộ cấu hình ở bất kỳ service nào là giả được
token của mọi người. Refresh token hạn 14 ngày, chỉ lưu bản băm, mỗi lần dùng được đổi mới; gửi lại một
token đã dùng thì cả chuỗi phiên bị thu hồi (theo OAuth 2.0 Security Best Current Practice). Trình duyệt
giữ refresh token trong cookie `HttpOnly`, `SameSite=Strict`.

**Ba lớp kiểm** (đáp ứng cả yêu cầu JWT tại gateway):

1. Gateway kiểm chữ ký và hạn token.
2. Mỗi service kiểm lại token và quyền theo ma trận.
3. Service kiểm phạm vi dữ liệu: đúng tổ chức, đúng thành viên hợp đồng, đúng bên.

[HÌNH: MS-2-3-token-ba-lop, sơ đồ tuần tự đăng nhập, gọi API qua ba lớp, làm mới phiên; vẽ từ
`TV1-ON-TAP.md` §3.1]

**Giới hạn đã biết.** (1) Đăng xuất có hiệu lực ngay ở identity (và ở decision, do decision hỏi identity
quyền hiện hành mỗi request); gateway và các service NestJS khác còn chấp nhận access token cũ tối đa 15
phút. (2) Giới hạn lưu lượng ở gateway và identity lấy địa chỉ từ phần tử đầu của `X-Forwarded-For`;
trong cấu hình hiện tại không có proxy tin cậy phía trước nên client tự đặt được header này. Chính thí
nghiệm F4 dùng 50 địa chỉ giả để thực hiện 100 lượt đăng nhập.

*Nguồn: `gateway/src/gateway.ts`, `gateway/routes.json`, `gateway/README.md`;
`packages/nest-common/src/auth-token.ts`; `btl-backend-identity/service/src/auth.ts`, `throttle.ts`;
`docs/thi-nghiem/run-experiments.mjs`; số test gateway từ CI run `46880046139` (02/12).*

### 2.4. Đồng bộ, bất đồng bộ và đồ thị phụ thuộc

*(Mục do TV6 chủ trì theo kế hoạch; nháp để ghép.)*

**Nguyên tắc.** Gọi đồng bộ khi người dùng cần kết quả ngay và bên gọi không làm được gì nếu thiếu nó.
Dùng sự kiện khi bên phát không được phép phụ thuộc vào việc bên nhận đang hoạt động và kết quả đến
chậm vài giây vẫn đúng.

| Tương tác | Kiểu | Lý do | Hiện trạng |
| --- | --- | --- | --- |
| web → gateway → service | đồng bộ | người dùng chờ | có |
| signing → contract (khoá, mở khoá, kích hoạt) | đồng bộ, 2 s | phải chắc hợp đồng đã khoá trước khi ký | có |
| signing → nhà cung cấp ký | đồng bộ 3 s, quá hạn thì chờ đối soát | người ký chờ | có mã; cấu hình compose đang ký tại chỗ |
| decision → identity (quyền hiện hành) | đồng bộ 2 s | quyền phải mới nhất | có |
| signing → execution (hợp đồng đã ký) | sự kiện | execution ngừng không được làm hỏng lượt ký | có |
| mọi service → audit | sự kiện | nhật ký không được làm chậm thao tác | có (trừ decision) |
| identity → các service (quyền thay đổi) | sự kiện | nhiều bên nhận | có |
| execution → decision (chấm mốc) | đồng bộ, quá hạn thì chờ chấm | người duyệt cần thấy ngay | thiết kế |
| payment → execution, decision, ngân hàng | đồng bộ | các bước của saga chi tiền | thiết kế |
| xác minh chứng từ; chấm lại theo lô | sự kiện | chậm hoặc nhiều | thiết kế |

Đồ thị gọi đồng bộ không có vòng: signing → contract; decision → identity; theo thiết kế thêm execution
→ decision và payment → execution, decision. Đường đọc (danh sách, chi tiết, việc cần làm) chỉ đi tới
một service, trừ lời gọi lấy quyền của decision.

RabbitMQ được chọn vì có sẵn cơ chế hàng đợi thư lỗi, giao diện quản trị và nhẹ; Kafka cần cụm và vận
hành nặng hơn nhu cầu. Luồng tiền và luồng chấm mốc thường ngày cố ý không dùng hàng đợi.

[HÌNH: MS-2-4-do-thi-phu-thuoc, đồ thị phụ thuộc đồng bộ (nét liền) và sự kiện (nét đứt), đánh dấu
phần chưa nối; vẽ từ `docs/LUAN_CU_KIEN_TRUC.md` §5, thêm decision → identity]

*Nguồn: `docs/LUAN_CU_KIEN_TRUC.md` §3, §5, §6; `btl-backend-decision/app/auth.py`;
`btl-backend-signing/service/src/signing.service.ts`; `compose.yaml`.*

### 2.5. Các luồng chính

| Mã | Luồng | Đi qua | Hiện trạng 03/12 | Người viết chi tiết |
| --- | --- | --- | --- | --- |
| L1 | Đăng ký, đăng nhập, mời thành viên | identity | chạy | TV1 |
| L2 | Soạn và rà soát hợp đồng | contract | chạy | TV2 |
| L3 | Ký và kích hoạt (saga S1, S2) | signing, contract, execution | chạy đầu–cuối | TV3 |
| L4 | Nộp chứng từ, phê duyệt, chấm mốc | execution, decision | execution và decision chạy riêng, chưa nối | TV4, TV5 |
| L5 | Tranh chấp, ngoại lệ, phụ lục | execution | tranh chấp chạy; ngoại lệ, phụ lục chưa | TV4 |
| L6 | Lập và chi lệnh (saga S4) | payment, execution, decision | một phần | TV5 |
| L7 | Kiểm toán và xác minh | audit, signing | chạy | TV6, TV3 |
| L8 | Thanh lý | execution | chưa | TV4 |

**L1. Đăng ký, đăng nhập, mời thành viên.** Người đại diện đăng ký công ty và trở thành quản trị công ty.
Quản trị công ty mời thành viên, chỉ được chọn trong các vai trò được cấp; lời mời là mã một lần hạn 7
ngày, người được mời tự đặt mật khẩu. Đăng nhập sai năm lần trong 15 phút thì tài khoản bị khoá 15 phút;
email không tồn tại vẫn được so với một bản băm giả để thời gian trả lời không tiết lộ tài khoản. Quên
mật khẩu luôn trả cùng một câu trả lời. Có đăng nhập qua GitHub, Google theo Authorization Code kèm
PKCE khi được cấu hình. Thư được ghi vào hộp thư đi mô phỏng. Không có lời gọi chéo; mọi thao tác phát
mục nhật ký sang audit.

**L3. Ký và kích hoạt** (tóm tắt, TV3 viết chi tiết). signing ghi hồ sơ khôi phục, khoá hợp đồng ở
contract, đóng băng văn bản và mở phiên ký; lỗi sau khi khoá thì bù trừ theo thứ tự ngược. Sau chữ ký
cuối, văn bản được niêm phong, contract chuyển `ACTIVE`, signing phát `contract.activated` kèm gói hợp
đồng qua outbox; execution nhập một cách idempotent.

[HÌNH: MS-2-5-L3, sơ đồ tuần tự ký và kích hoạt; vẽ từ `TV1-ON-TAP.md` §3.3]

[HÌNH: MS-2-5-L4, sơ đồ tuần tự nộp chứng từ và chấm mốc, đánh dấu đoạn chưa nối; `TV1-ON-TAP.md` §3.4]

[THIẾU: TV2 (L2), TV3 (L3), TV4 (L4, L5, L8), TV5 (L6), TV6 (L7) viết đoạn luồng của mình kèm ảnh màn]

*Nguồn: `docs/LUAN_CU_KIEN_TRUC.md` §8; `btl-backend-identity/service/SERVICE.md`.*

---

## 3.1. Chassis dùng chung

Sáu service TypeScript (identity, contract, signing, execution, payment, audit) dùng chung thư viện nền
`@sc/nest-common` để hành xử giống nhau.

| Thành phần | Vấn đề | Cách giải |
| --- | --- | --- |
| Khởi động | mỗi service một kiểu cấu hình | một hàm khởi động: tiền tố `/api/v1`, mã truy vết, pipe, filter, interceptor, Swagger, `/health` |
| Lỗi | web không đọc được lỗi khác nhau | RFC 9457 `application/problem+json`, mã `UPPER_SNAKE_CASE`, `errors[]` theo trường |
| Đầu vào | trường lạ lọt vào database | DTO với `ValidationPipe` toàn cục: whitelist, từ chối trường lạ |
| Kho dữ liệu | ghi dữ liệu và nhật ký lệch nhau | mỗi lần ghi và mục nhật ký chuỗi băm trong cùng giao dịch; khoá lạc quan theo `version` |
| CRUD chung | lọc, phân trang, nhập, xuất viết lại ở mỗi nơi | `/resources/:resource` theo định nghĩa tài nguyên |
| Outbox, bus | mất sự kiện khi tiến trình chết | outbox cùng giao dịch, relay, RabbitMQ, consumer idempotent, thử 3 lần rồi vào hàng đợi lỗi |
| Gọi service | treo vô hạn, thử lại sai chỗ | timeout, chỉ thử lại lỗi hạ tầng với lời gọi idempotent, giữ nguyên 4xx; circuit breaker, bulkhead |
| Idempotency | gửi lại tạo hai lần | `Idempotency-Key`: cùng khoá cùng nội dung trả kết quả cũ |
| Tiền | số thực sai lệch | chuỗi số nguyên đồng, tính bằng `BigInt` |

Chassis được phân phối bằng git: repo service gộp nhánh nền của repo cha; CI chặn việc sửa phần nền
trong repo service. Bộ kiểm của chassis có 83 ca (82 đạt, 1 bỏ qua), chạy lại trong CI của từng repo
Node. decision viết bằng Python nên tự cài đặt phần tương ứng (kiểm token, lỗi, outbox).

*Nguồn: `packages/nest-common/MODULES.md`; CI run `46880046139`.*

## 3.x. Service identity

| Thuộc tính | Giá trị |
| --- | --- |
| Dữ liệu | organizations, users, settings, refresh-tokens, one-time-tokens, oauth-states, oauth-links, mail-outbox, permission-versions |
| Giao diện | đăng ký, đăng nhập, làm mới, đăng xuất, đổi và đặt lại mật khẩu, lời mời, JWKS, đăng nhập ngoài, ma trận quyền; mô tả trong `openapi.yaml` (30 thao tác chưa kể `/health`, gồm cả route do chassis cung cấp) |
| Quy tắc | BR-I01 chỉ mời vai trò được cấp (`403 ROLE_NOT_ASSIGNABLE`); BR-I02 năm lần sai khoá 15 phút (`429 ACCOUNT_TEMPORARILY_LOCKED`) |
| Mật khẩu | tối thiểu 12 ký tự, chặn mật khẩu phổ biến và mật khẩu chứa email (theo hướng NIST SP 800-63B) |
| Kiểm thử | 43/43 đạt |

Quản trị quyền lúc chạy: `SYSTEM_ADMIN` sửa từng ô ma trận kèm lý do và số phiên bản; hệ thống chặn tự
nâng quyền, chặn thu hồi quyền quản trị cuối cùng, chặn vượt phạm vi tối đa của vai trò; ghi nhật ký
từng ô và phát `permissions.changed` để các service nạp lại mà không khởi động lại.

[HÌNH: MS-3-1-ERD-identity, sơ đồ dữ liệu identity; vẽ mới từ bảng "Dữ liệu sở hữu" trong
`btl-backend-identity/service/SERVICE.md`]

*Nguồn: `btl-backend-identity/service/SERVICE.md`, `openapi.yaml`; CI run `46638201673` (01/12).*

---

## 4.5. Phân loại lỗi trả cho người dùng

Mọi lỗi theo RFC 9457, gồm `type`, `title`, `status`, `detail`, `instance`, `code`, `traceId` và
`errors[]` khi lỗi theo trường.

| Nhóm | Mã HTTP | Ý nghĩa | Ví dụ mã | Client làm gì |
| --- | --- | --- | --- | --- |
| Đầu vào | 400, 413, 415 | sai hình dạng, quá lớn, sai loại tệp | `INVALID_FILTER`, `FILE_TOO_LARGE` | sửa rồi gửi lại |
| Xác thực, quyền | 401, 403 | chưa đăng nhập; không có quyền | `INVALID_SESSION`, `PERMISSION_DENIED` | web làm mới phiên một lần; 403 không thử lại |
| Phạm vi | 404 | không tồn tại hoặc ngoài phạm vi (cố ý không phân biệt) | `RECORD_NOT_FOUND` | không thử lại |
| Xung đột | 409 | sai trạng thái, phiên bản cũ, trùng | `INVALID_TRANSITION`, `VERSION_CONFLICT`, `NOT_YOUR_TURN` | tải lại rồi quyết định |
| Luật nghiệp vụ | 422 | đúng hình dạng, sai luật | `PENALTY_CAP_EXCEEDS_LEGAL_LIMIT`, `PAYMENT_SPLIT_INVALID` | sửa nội dung |
| Giới hạn | 429 | quá tần suất, tài khoản tạm khoá | `TOO_MANY_REQUESTS` | chờ |
| Hạ tầng | 502, 503, 504 | phụ thuộc lỗi, không tới được, quá hạn, mạch đang mở | `UPSTREAM_ERROR`, `UPSTREAM_CIRCUIT_OPEN`, `SAGA_COMPENSATED` | thử lại sau |
| Chưa biết kết quả | 202 | đã nhận, đang đối soát | `PENDING_PROVIDER` | không gửi lại như yêu cầu mới |

Quy tắc giữa các service: câu trả lời nghiệp vụ 4xx của service đích được chuyển nguyên cho người dùng và
không bao giờ thử lại; chỉ lỗi hạ tầng mới được thử lại, và chỉ với lời gọi idempotent.

*Nguồn: `packages/nest-common/src/problem.ts`, `service-client.ts`, `filters/all-exceptions.filter.ts`.*

---

## 5. Triển khai và kiểm thử

### 5.1. Docker, compose, chạy trên máy sạch

Mỗi service có một Dockerfile nhiều tầng trên `node:24-bookworm-slim` (decision dùng image Python), chạy
bằng người dùng không đặc quyền và có kiểm tra sức khoẻ. Tệp `compose.yaml` ở repo cha dựng 10 container:
PostgreSQL 17.6, RabbitMQ 3.13, bảy service và gateway.

| Thành phần cấu hình | Vai trò |
| --- | --- |
| `infra/postgres-init.sql` | tạo 7 database và 7 tài khoản, thu quyền kết nối chéo |
| `infra/rabbitmq/definitions.json` | khai báo sẵn exchange, hàng đợi `audit.all` và hàng đợi lỗi của nó, để nhật ký không mất khi audit chưa chạy |
| `depends_on` kèm `healthcheck` | service chờ database và broker khoẻ; gateway chờ mọi service khoẻ |
| volume | dữ liệu PostgreSQL, RabbitMQ, khoá ký của identity |
| cổng | chỉ gateway (3000) và giao diện quản trị RabbitMQ (15672), đều gắn `127.0.0.1` |

Chạy trên máy sạch: cài Docker; đặt repo cha và bảy repo service cạnh nhau; trong repo cha chạy:

```bash
docker compose up --build --wait
npx newman run postman/smart-contract.postman_collection.json -e postman/local.postman_environment.json
node scripts/e2e.mjs --out e2e-results.json
```

Cấu hình đi qua biến môi trường (địa chỉ service `<TÊN>_URL`, khoá ký, mật khẩu). Các giá trị mặc định
trong `compose.yaml` chỉ dành cho trình diễn: mật khẩu database cố định, khoá ký sinh một lần trên
volume, bật đăng nhập mẫu. Triển khai thật phải thay toàn bộ.

[HÌNH: MS-5-1-trien-khai-compose, sơ đồ triển khai: container, mạng `backend`, volume, cổng mở; vẽ mới từ
`compose.yaml`]

[HÌNH: MS-5-2-compose-ps, ảnh `docker compose ps` với mọi container healthy; chụp trên máy demo]

[THIẾU: TV1 dựng lại từ đầu trên một máy sạch (hoặc xoá volume) với các repo ở commit mới nhất, ghi thời
gian dựng và cấu hình máy]

*Nguồn: `compose.yaml`, `service/Dockerfile`, `gateway/Dockerfile`, `docs/HE_THONG.md` §6.*

### 5.2. CI: các bước và vì sao GitHub Actions

| Job | Làm gì | Chặn lỗi gì |
| --- | --- | --- |
| `verify` | kiểm không sửa phần nền; kiểm tài liệu đi cùng mã; typecheck, lint, format, test với PostgreSQL 17.6 thật; khởi động thử API | sửa nhầm phần dùng chung, tài liệu lỗi thời, lỗi kiểu, sai luật |
| `image` | build image và chạy ở chế độ production với PostgreSQL | thiếu biến môi trường, thiếu tệp trong image |
| `stack` (repo cha) | tải mọi repo service, `docker compose up`, kiểm hàng đợi khai báo sẵn, Newman qua gateway, kiểm sự kiện lên bus, kiểm hàng đợi lỗi trên RabbitMQ thật, chạy đầu–cuối 10 bước, thí nghiệm F1–F4 | service chạy riêng thì được nhưng ghép lại hỏng |

Lần chạy trên `main` của repo cha ngày 02/12/2026 (run `46880046139`): ba job đều đạt; Newman 72 request
và 127 assertion không lỗi; đầu–cuối 10/10; 140 sự kiện trên bus, trong đó 11 sự kiện đăng nhập; F1–F4
đạt. Job `stack` lấy nhánh `main` của các service tại thời điểm chạy, nên lần này **chưa gồm** các thay
đổi gộp sau đó ở decision (ba giai đoạn engine) và contract.

[THIẾU: TV1 chạy lại job `stack` sau khi các PR còn mở được gộp, cập nhật số liệu của mục 5.2, 5.4]

Vì sao GitHub Actions: repository công khai nên dùng runner chuẩn miễn phí; kết quả gắn thẳng với bảo vệ
nhánh; runner có sẵn Docker và service container PostgreSQL. CircleCI gói miễn phí giới hạn theo tín
dụng; Jenkins cần máy chủ tự nuôi; GitLab CI đòi chuyển kho mã. Nhánh `main` của repo cha yêu cầu check
`verify`, một lượt duyệt gồm chủ mã, cấm ép đẩy; `image` và `stack` chưa là check bắt buộc.

Nhóm chưa làm triển khai tự động vì chưa có môi trường chạy thường trực.

[HÌNH: MS-5-3-actions, ảnh trang GitHub Actions của run mới nhất với ba job xanh; chụp trên GitHub]

*Nguồn: `.github/workflows/ci.yml`; log run `46880046139` tải bằng `gh run view` ngày 03/12; cấu hình bảo
vệ nhánh đọc bằng GitHub API ngày 03/12; `docs/LUAN_CU_KIEN_TRUC.md` §7.*

### 5.3. Kiểm thử (số của TV1 và tổng quan)

| Phạm vi | Kết quả | Run CI |
| --- | --- | --- |
| Chassis | 83 ca: 82 đạt, 1 bỏ qua | `46880046139` |
| Gateway | 6 ca | `46880046139` |
| identity | 43/43 | `46638201673` |
| contract; signing; execution; payment; audit | 107/107; 29/29; 22/22; 108/108; 6/6 | `46925614499`; `46639728998`; `46810088215`; `46639796918`; `46640838008` |
| decision | 211 đạt, 35 bỏ qua | `46933437819` |
| Postman (Newman, qua gateway) | 72 request, 127 assertion | `46880046139` |

Độ phủ mã phía máy chủ chưa được đo.

[THIẾU: mỗi chủ service bổ sung ca tiêu biểu; ai nhận việc bật đo độ phủ cho backend]

[HÌNH: MS-5-4-newman, ảnh bảng tổng kết Newman; chụp từ log job `stack` hoặc chạy cục bộ]

---

## 6.1. Đối chiếu yêu cầu đề

| Mã | Yêu cầu | Đáp ứng | Mức |
| --- | --- | --- | --- |
| MS-R1 | ít nhất 5 quy tắc nghiệp vụ | bảng 27 quy tắc có mã lỗi; 26 quy tắc có mã lỗi tương ứng xuất hiện trong tệp kiểm thử; BR-B12 chưa cài đặt | đạt |
| MS-R2 | chia service, database riêng | 6 service nghiệp vụ, identity, gateway; 7 database, 7 tài khoản | đạt |
| MS-R3 | mỗi service ít nhất 4 endpoint REST, lỗi 4xx, OpenAPI | mọi service có `openapi.yaml` và mã lỗi; payment mới có 3 endpoint nghiệp vụ, chỉ đủ 4 khi tính `/health` | đạt, payment sát ngưỡng |
| MS-R4 | gateway là điểm vào duy nhất | gateway; service không mở cổng ra ngoài | đạt |
| MS-R5 | timeout, thử lại, 503/504, health, cấu hình môi trường | chassis `ServiceClient`; đang dùng ở signing; gateway trả 503/504; mọi service có `/health` | đạt |
| MS-R6 | ít nhất một luồng qua ít nhất 2 service, có hoàn tác ngược hoặc trạng thái chờ | S1 (signing–contract) hoàn tác ngược; S2 (signing–execution) qua sự kiện; ký có trạng thái chờ nhà ký; S3, S4 mới thiết kế | đạt mức tối thiểu |
| MS-R7 | Docker, một lệnh `docker compose up` | `compose.yaml`; kiểm trong CI | đạt |
| MS-R8 | Postman ít nhất 10 request; ít nhất 2 tình huống lỗi (tắt hoặc làm chậm service) kèm số liệu trước và sau khi xử lý | 72 request chạy trong CI; F1 (tắt payment, upstream chậm) và F4 (tắt audit) có số đo khi cơ chế đang bật, chưa có số đo "trước" | một phần |
| MS-B1 | hàng đợi, consumer idempotent, hàng đợi lỗi | outbox, RabbitMQ, `consume()`, hàng đợi lỗi; audit xem và phát lại | đạt |
| MS-B2 | JWT tại gateway | RS256 và JWKS | đạt |
| MS-B3 | circuit breaker hoặc bulkhead | circuit breaker áp ở lời gọi signing → nhà ký; thí nghiệm F3 kiểm thư viện; bulkhead mới có trong thư viện; cấu hình compose chưa bật nhà ký từ xa | một phần |
| MS-B4 | kiểm thử tự động trong CI | CI mỗi repo và job `stack` | đạt |

Điểm cộng theo đề (tối đa 1,0): hàng đợi có consumer idempotent và hàng đợi lỗi (0,5), JWT tại gateway
(0,25), circuit breaker hoặc bulkhead (0,25), CI chạy kiểm thử hoặc giám sát tập trung (0,25).

[THIẾU: TV3 đến TV6 đo số liệu trước và sau cho ít nhất hai tình huống lỗi (cùng kịch bản, tắt cơ chế
rồi bật), vì đề chấm cả phần "trước"]

*Nguồn: đề bài `docs/de-bai/` (thư mục làm việc chung) §2, §3; `docs/PHAN_TICH_THIET_KE.md` §10.1 (cột
trạng thái ở đó đã cũ, bảng trên đối chiếu lại với mã);
tìm mã lỗi BR trong thư mục test của từng repo ngày 03/12; `openapi.yaml` các repo.*

---

## 7. Hạn chế và hướng phát triển

| Hạn chế | Lý do | Hướng làm |
| --- | --- | --- |
| execution chưa gọi decision (S3) | người nộp chứng từ thường không có quyền chấm; job chấm lại không có token người dùng; gói hợp đồng thiếu dữ kiện cho engine | cấp danh tính cho service; chốt ánh xạ hoặc tăng phiên bản gói; thêm trạng thái chờ chấm và job chấm lại |
| payment chưa nối execution và decision; chưa duyệt, chưa ngân hàng (S4) | hợp đồng khoá mốc và xác nhận quyết định chưa chốt; quy tắc mã mốc chưa xác nhận | chốt giao diện, viết adapter, ngân hàng mô phỏng có PENDING, đối soát, nhật ký saga |
| Chưa có danh tính giữa các service | token đang dùng là token người dùng chuyển tiếp; job thử lại của signing hỏng khi token hết hạn | token máy–máy do identity cấp, phạm vi hẹp |
| Kích hoạt và khoá hợp đồng chưa chịu được mất phản hồi | contract không coi thao tác lặp là thành công (phát hiện khi đọc mã, chưa tái hiện bằng kiểm thử) | contract nhận `Idempotency-Key`; signing đọc trạng thái trước khi kết luận; thêm kiểm thử với contract thật |
| Ngoại lệ, phụ lục, thanh lý chưa có ở service thực hiện | thiếu thời gian | chuyển tiếp từ bản mô phỏng đã có giao diện |
| Nhiều phần web về quyết định, phê duyệt còn hiện "chưa khả dụng"; hộp việc, khung xem chứng từ, hành trình mốc còn là bản đơn giản | chưa có mô hình đọc tương ứng ở máy chủ; ba phần sau chưa chuyển đầy đủ | bổ sung endpoint đọc, mở dần từng phần; chuyển đủ ba phần còn lại |
| Đăng xuất chưa có hiệu lực ngay ở mọi nơi | service kiểm token tại chỗ | chấp nhận hạn 15 phút; sau này phát sự kiện vô hiệu tài khoản |
| Giới hạn lưu lượng né được bằng header địa chỉ | không có proxy tin cậy trước gateway | chỉ tin `X-Forwarded-For` từ proxy cấu hình |
| decision chưa ghi nhật ký chuỗi băm; nhiều sự kiện chưa chỉ người nhận thông báo | engine Python chưa cài phần nhật ký; service phát chưa gửi `recipientIds` | thêm phát `audit.entry`; bổ sung người nhận |
| Neo chuỗi băm nằm trong database audit | chưa có dịch vụ neo ngoài | ký đầu chuỗi bằng signing, lưu ngoài; dấu thời gian của đơn vị được cấp phép |
| Hàng đợi ngoài `audit.all` chỉ tồn tại sau khi consumer chạy lần đầu | mới khai báo sẵn một hàng đợi | khai báo sẵn mọi hàng đợi nghiệp vụ |
| Trần giá trị hợp đồng không thống nhất (engine 100 tỷ, phần nền 1.000 tỷ) | quyết định mới chỉ áp ở engine | dùng một cấu hình chung |
| Chữ ký là mô phỏng; không giữ tiền; hoá đơn không tra cứu cơ quan thuế | ngoài phạm vi; cần tổ chức được cấp phép | thay adapter ở signing, payment |
| Một máy PostgreSQL; ghi tuần tự trong mỗi service | đủ cho tải của bài toán | tách máy; chuyển collection lớn sang bảng quan hệ |
| Đo hiệu năng và thí nghiệm lỗi chưa đủ | F1–F4 hiện đo ở gateway, thư viện và outbox, chỉ khi cơ chế đang bật; chưa có k6 trước/sau cho S1–S4 | chạy `PHAN_TICH_THIET_KE.md` §9 sau khi nối xong |
| Chưa có số đo độ phủ phía máy chủ, giám sát tập trung, truy vết phân tán | ưu tiên chức năng | bật coverage trong CI; thêm khi có môi trường chạy thật |

Hướng phát triển: thay engine bằng cách chạy bóng song song và so trên bộ kiểm hồi quy; thêm nhà cung
cấp ký và ngân hàng qua adapter; đăng nhập một lần cho doanh nghiệp lớn; đẩy sự kiện sang hệ kế toán của
khách hàng.

*Nguồn: `service/SERVICE.md` các repo; `docs/LUAN_CU_KIEN_TRUC.md` §2.1b, §9, §10; chi tiết từng điểm kèm
đường dẫn mã ở `TV1-ON-TAP.md` phụ lục A.*

---

## Phụ lục: khai báo sử dụng công cụ AI

Đề bài cho phép dùng công cụ AI để lập trình và làm slide nhưng phải khai báo trong báo cáo, và mọi
thành viên phải giải thích được phần mã của nhóm.

[THIẾU: nhóm trưởng và từng thành viên khai công cụ đã dùng, dùng vào việc gì (viết mã, kiểm thử, tài
liệu), ai rà soát; không để trống mục này]

---

## Tài liệu tham khảo (phần các mục trên dùng tới)

1. RFC 9457, *Problem Details for HTTP APIs*.
2. RFC 7517 (JSON Web Key), RFC 7638 (JWK Thumbprint).
3. RFC 9700, *Best Current Practice for OAuth 2.0 Security*.
4. NIST SP 800-63B, *Digital Identity Guidelines: Authentication*.
5. Luật Thương mại 2005, Điều 301; Luật Giao dịch điện tử 2023.
6. Tài liệu chính thức của NestJS, RabbitMQ, Docker Compose, GitHub Actions.

[THIẾU: TV1 kiểm số hiệu, tiêu đề và ngày truy cập của từng tài liệu trước khi ghép]
