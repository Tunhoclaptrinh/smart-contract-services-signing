# TV1: tài liệu ôn tập thiết kế và chuẩn bị bảo vệ

Người đọc: TV1. Mục đích: hiểu lại toàn bộ hệ thống từ gốc đến ngọn để trả lời được câu hỏi của giảng
viên. Đây **không** phải phần chép vào báo cáo; bản nháp báo cáo ở `TV1-microservices.md` và
`TV1-ltwnc.md`.

## Mục lục

- [0. Cách đọc và bản chụp mã](#0-cách-đọc-và-bản-chụp-mã)
- [1. Bức tranh tổng thể](#1-bức-tranh-tổng-thể)
- [2. Vì sao chia như vậy](#2-vì-sao-chia-như-vậy)
- [3. Luồng gọi theo từng nghiệp vụ](#3-luồng-gọi-theo-từng-nghiệp-vụ)
  - [3.1. Đăng nhập và token ba lớp](#31-đăng-nhập-và-token-ba-lớp)
  - [3.2. Soạn và duyệt hợp đồng](#32-soạn-và-duyệt-hợp-đồng)
  - [3.3. Ký và kích hoạt hợp đồng](#33-ký-và-kích-hoạt-hợp-đồng)
  - [3.4. Nộp bằng chứng và chấm mốc](#34-nộp-bằng-chứng-và-chấm-mốc)
  - [3.5. Duyệt chi và thanh toán](#35-duyệt-chi-và-thanh-toán)
  - [3.6. Tranh chấp và ngoại lệ](#36-tranh-chấp-và-ngoại-lệ)
  - [3.7. Nhật ký kiểm toán và chuỗi băm](#37-nhật-ký-kiểm-toán-và-chuỗi-băm)
  - [3.8. Đổi quyền lan sang các service](#38-đổi-quyền-lan-sang-các-service)
- [4. Các kỹ thuật cốt lõi](#4-các-kỹ-thuật-cốt-lõi)
- [5. Bản đồ mã](#5-bản-đồ-mã)
- [6. Câu hỏi khi bảo vệ và gợi ý trả lời](#6-câu-hỏi-khi-bảo-vệ-và-gợi-ý-trả-lời)
- [7. Thuật ngữ](#7-thuật-ngữ)
- [8. Tự kiểm](#8-tự-kiểm)
- [Phụ lục A. Chỗ tài liệu lệch mã](#phụ-lục-a-chỗ-tài-liệu-lệch-mã)
- [Phụ lục B. Số liệu đã kiểm](#phụ-lục-b-số-liệu-đã-kiểm)

## 0. Cách đọc và bản chụp mã

Mọi khẳng định kỹ thuật trong tệp này đối chiếu với `origin/main` ngày **03/12/2026** (giờ Việt Nam):

| Repo | Commit |
| --- | --- |
| `btl-backend` (repo cha) | `fc42d7d` |
| `btl-backend-identity` | `1022412` |
| `btl-backend-contract` | `5d5461b` |
| `btl-backend-signing` | `a271b7e` |
| `btl-backend-execution` | `afe3001` |
| `btl-backend-decision` | `f4b4188` |
| `btl-backend-payment` | `25e66ba` |
| `btl-backend-audit` | `8f51bb1` |
| `btl-frontend` | `a312d7d` |

PR còn mở lúc chụp (chưa tính là đã có): web #53, #54, #55; contract #19, #21; audit #10.

Đường dẫn: `packages/…`, `gateway/…`, `docs/…` tính từ repo cha. Mã của service ghi
`<service>:service/src/…`, nghĩa là tệp trong repo `../btl-backend-<service>/`. Số dòng theo bản chụp
trên; sửa mã thì số dòng lệch, tìm theo tên hàm.

Mỗi chỗ ghi trạng thái:

- **CÓ**: mã chạy được ở bản chụp.
- **MỘT PHẦN**: có một nửa, nửa còn lại chưa nối.
- **THIẾT KẾ**: mới nằm trong tài liệu, chưa có mã.
- **SUY TỪ MÃ**: kết luận do đọc mã, chưa có ca kiểm tái hiện. Nói đúng như vậy nếu bị hỏi.

### Ba điều phải nhớ trước khi bảo vệ

1. **Nửa đầu vòng đời chạy thật đầu–cuối**: đăng nhập → soạn → rà soát → ký → execution nhận hợp đồng →
   nhật ký. E2E 10/10 trên CI ngày 02/12 (run `46880046139`).
2. **Nửa sau chưa nối**: execution ghi chứng từ nhưng **chưa gọi decision**; decision chấm và lưu được
   nhưng chưa ai gọi trong luồng; payment tạo lệnh luôn trả **503** vì chưa có adapter. S3 và S4 mới là
   thiết kế.
3. Lần chạy `stack` gần nhất của repo cha (12:20 UTC 02/12) **trước** khi engine decision giai đoạn
   1–3 (PR #5–#10) và contract#20 được gộp. Chúng có CI riêng xanh nhưng chưa được chạy lại cùng cả
   hệ.

## 1. Bức tranh tổng thể

### 1.1. Hệ thống làm gì

Bên mua và nhà cung cấp ký hợp đồng trả tiền theo **mốc** (ký xong trả 20%, giao hàng trả 50%,
nghiệm thu trả 30%…). Trước khi chi một mốc phải trả lời: đủ biên bản, hoá đơn chưa; đúng người có
thẩm quyền duyệt chưa; có tranh chấp đang mở không; trễ mấy ngày sau ân hạn và phạt bao nhiêu; đã chi
mốc này chưa. Hệ thống biến các câu đó thành **luật có phiên bản**, ghi mọi thao tác vào **nhật ký
chuỗi băm**, và đặt mục tiêu **không chi hai lần**.

Vòng đời đầy đủ (theo thiết kế):

```
soạn (contract) → rà soát hai bên → ký tuần tự (signing) → kích hoạt
→ nộp chứng từ, phê duyệt, tranh chấp (execution) → chấm mốc (decision)
→ lập và duyệt lệnh chi (payment) → thanh lý (execution)
mọi bước → nhật ký (audit)
```

### 1.2. Bảng một trang

| Thành phần | Cổng | Ngôn ngữ | Dữ liệu sở hữu (collection hoặc bảng) | Trách nhiệm | Chủ | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- |
| web (`btl-frontend`) | 5173 (dev) | React 19, TypeScript | không (token ở trình duyệt) | giao diện; ẩn nút theo quyền | TV1 nền, mỗi người màn của mình | CÓ, nhiều màn quyết định còn khoá |
| gateway | 3000 | TypeScript, `node:http` | không | cửa vào duy nhất: định tuyến, kiểm token lớp 1, giới hạn, CORS, request id, 503/504 | TV1 | CÓ |
| identity | 3001 | NestJS | organizations, users, settings, refresh-tokens, one-time-tokens, oauth-states, oauth-links, mail-outbox, permission-versions | tài khoản, phiên, JWKS, mời thành viên, SSO, ma trận quyền lúc chạy | TV1 | CÓ |
| contract | 3002 | NestJS | contract-drafts, contract-templates, milestone-templates, comments | hợp đồng **đang thương lượng**: soạn, mốc, thành viên, rà soát, máy trạng thái, gói điều khoản | TV2 | CÓ |
| signing | 3004 | NestJS | documents, signing, signing-requests, signing-activations, verifications, saga-log | văn bản đóng băng có mã băm, phiên ký, saga S1/S2, xác minh | TV3 | CÓ (nhà ký từ xa là mô phỏng, compose chưa bật) |
| execution | 3005 | NestJS | contracts (ảnh chụp), milestones, events, parties… | hợp đồng **đang chạy**: nhập gói đã ký, mốc, chứng từ, phê duyệt, tranh chấp, việc cần làm | TV4 | MỘT PHẦN (chưa gọi decision; ngoại lệ, phụ lục, thanh lý chưa có) |
| decision | 3006 | Python 3.12, FastAPI | bảng evaluations, traces, outbox, rule_sets | engine chấm mốc, lưu quyết định và vết, quản lý bộ luật có phiên bản | TV5 | CÓ (chưa ai gọi trong luồng) |
| payment | 3007 | NestJS | payments, idempotency-keys, outbox | lệnh chi, chống chi trùng, saga S4 | TV5 | MỘT PHẦN (tạo lệnh trả 503; chưa duyệt, chưa ngân hàng) |
| audit | 3008 | NestJS | audit-copies, audit, anchor-jobs, notifications, processed-messages | gom nhật ký mọi service, kiểm chuỗi, neo, thông báo, DLQ | TV6 | CÓ |

Hạ tầng trong `compose.yaml`: 1 PostgreSQL 17.6 chứa **7 database với 7 tài khoản** riêng
(`infra/postgres-init.sql`), 1 RabbitMQ 3.13, 7 service, 1 gateway: **10 container**. Chỉ gateway
(cổng 3000) và giao diện quản trị RabbitMQ (15672, chỉ `127.0.0.1`) mở ra ngoài. Trong compose mọi
service nghe cổng 3000 bên trong mạng `backend`; 3001–3008 là cổng khi chạy lẻ trên máy dev.

Không có service số 3003: tài liệu ban đầu dự kiến tách `document`, sau gộp vào signing
(`docs/LUAN_CU_KIEN_TRUC.md` §2.5, §2.6).

### 1.3. Sơ đồ (theo mã hiện tại)

Khác với sơ đồ trong `docs/HE_THONG.md` §2 (vẽ cả đường dự kiến), sơ đồ này chỉ vẽ đường **đang có
trong mã**; đường chấm là chưa nối.

```mermaid
flowchart LR
  web["Web React"] -->|"HTTP /api/v1"| gw["gateway :3000"]
  gw --> idn["identity"] & ctr["contract"] & sig["signing"] & exe["execution"] & dec["decision"] & pay["payment"] & aud["audit"]
  sig -->|"đồng bộ: đọc, LOCK, UNLOCK, ACTIVATE"| ctr
  dec -->|"đồng bộ: GET /permissions/effective mỗi request"| idn
  exe -. "chấm mốc: CHƯA NỐI" .-> dec
  pay -. "khoá mốc, xác nhận: CHƯA NỐI" .-> exe & dec
  idn & ctr & sig & exe & dec & pay -- "outbox" --> mq{{"RabbitMQ scw.events"}}
  mq -->|"mọi sự kiện → audit.all"| aud
  mq -->|"contract.activated → execution.contracts"| exe
  mq -->|"verification.requested → signing.verifications (chưa ai phát)"| sig
  mq -->|"permissions.changed → queue quyền của từng service"| ctr & sig & exe & pay & aud
  pg[("PostgreSQL: 7 database")]
  idn & ctr & sig & exe & dec & pay & aud --- pg
```

Giải thích từng loại đường:

- **Nét liền từ web**: mọi thao tác người dùng. Gateway chỉ chuyển tiếp, không đọc body.
- **signing → contract**: lời gọi đồng bộ nghiệp vụ duy nhất đang chạy giữa hai service nghiệp vụ.
- **decision → identity**: decision viết bằng Python, không dùng chassis, nên mỗi request nó hỏi
  identity quyền hiện hành (`decision:app/auth.py:133`). Điểm này **khác** câu "service khác không gọi
  identity" trong tài liệu; xem Phụ lục A.
- **Đường qua RabbitMQ**: bất đồng bộ, bên phát không chờ.

## 2. Vì sao chia như vậy

### 2.1. Điểm xuất phát: hệ thống là một khối

Hệ thống là bài dự thi trước đó: một API NestJS chia mô-đun, engine Python chạy như **tiến trình
con**, một web. Số đo kiểm lại ngày 03/12: 263 commit tính tới hết
26/11/2026 (`git log --all --until=2026-11-27`), tệp kiểu dùng chung `apps/api/src/domain/types.ts`
dài 1.707 dòng. Bộ dữ liệu mẫu của bài toán gốc: 100 hợp đồng, 405 mốc, 1.134 sự kiện, 65 bên, 128
luật (đếm từ 5 tệp CSV).

### 2.2. Câu trả lời trung thực về tải

Một doanh nghiệp vừa có vài nghìn hợp đồng mỗi năm, vài chục thao tác ghi mỗi phút lúc cao điểm
(ước lượng trong `docs/LUAN_CU_KIEN_TRUC.md` §1, không phải số đo). **Monolith chạy thừa sức**. Nếu
nói "tách để chịu tải" là sai và giảng viên bẻ được ngay.

Năm lý do thật, kèm ví dụ:

| Lý do | Ví dụ cụ thể trong dự án |
| --- | --- |
| Ranh giới rủi ro khác nhau | Lỗ hổng ở màn soạn hợp đồng cho đọc database thì chỉ đọc được database `contract`. Mật khẩu băm ở `identity`, lệnh chi ở `payment`, mỗi nơi một tài khoản database (`infra/postgres-init.sql` thu quyền `CONNECT` của `PUBLIC`) |
| Ký và xác minh là chuỗi phụ thuộc ngoài dài nhất | Nhà cung cấp ký, kiểm thu hồi chứng thư, dấu thời gian, tra cứu hoá đơn: mỗi cái chậm hoặc sập theo cách riêng. signing cô lập chúng; ký chậm thì trả `202 PENDING_PROVIDER` |
| Engine phải thay được | Luật phạt đổi nhiều nhất. Đặt sau `POST /evaluations`: nhận gói dữ kiện, trả quyết định kèm vết. Thực tế đã xảy ra: engine được chuyển sang service trong ba giai đoạn (PR decision #5–#10) mà không sửa service khác |
| Nhất quán chỉ cần trong từng vùng | Chứng từ, phê duyệt, tranh chấp của một mốc phải đổi cùng giao dịch (đều ở execution). Còn nhật ký trung tâm đến chậm vài giây không sai nghiệp vụ nào |
| Trách nhiệm và quyền riêng | Pháp chế lo điều khoản (contract), kế toán lo chi (payment), kiểm toán độc lập (audit) |

Câu nên nói: *"Với tải này monolith là đủ. Nhóm chọn microservices vì ranh giới rủi ro và phụ thuộc
ngoài, và đã trả giá bằng saga, outbox, idempotency."* (`docs/LUAN_CU_KIEN_TRUC.md` §1).

### 2.3. Sáu tiêu chí chia

Một ranh giới đáng giá khi hai bên **khác nhau thật**. Sáu câu hỏi (`docs/LUAN_CU_KIEN_TRUC.md` §2.1):

| Tiêu chí | Câu hỏi | Ví dụ dùng để trả lời |
| --- | --- | --- |
| T1 Ngôn ngữ nghiệp vụ | cùng một từ có nghĩa khác không | "hợp đồng" ở contract là bản đang thương lượng, sửa được; ở execution là cam kết đã ký, bất biến; ở signing là "văn bản" có mã băm |
| T2 Nhất quán | cái gì phải đổi cùng một giao dịch | chứng từ, trạng thái mốc, nhật ký, sự kiện: một `transact` trong execution |
| T3 Nhịp thay đổi | có hay sửa cùng lúc không | đo từ lịch sử hệ thống, xem dưới |
| T4 Rủi ro và quyền | lộ hay sai thì mất gì | khoá ký JWT chỉ identity giữ; khoá ngân hàng (sau này) chỉ payment |
| T5 Phụ thuộc ngoài | gọi hệ ngoài không | signing (nhà ký), payment (ngân hàng), identity (GitHub, Google OAuth) |
| T6 Cách hỏng | hỏng thì phần khác có chạy tiếp không | audit sập: thao tác vẫn chạy, nhật ký chờ trong hàng đợi (thí nghiệm F4: 100/100 mục không mất) |

**Số đo lịch sử mã** (`docs/LUAN_CU_KIEN_TRUC.md` §2.2): trong 145 commit đụng vùng nghiệp vụ, 68
(47%) chỉ đụng một vùng, 105 (72%) tối đa hai vùng. Tỷ lệ "đổi một mình": identity 65%, decision 57%,
signing 52%, execution 42%, audit 27%, contract 20%. **Giới hạn phải nói**: lịch sử 5 tuần, mã một
khối; cách gán tệp vào vùng làm thủ công, repo không có script tái lập, nên coi là chỉ dấu, không phải
bằng chứng chắc.

### 2.4. Phương án đã cân nhắc

Cách so: đếm lời gọi đồng bộ giữa service trên ba luồng hay chạy nhất (theo **thiết kế**).

| Phương án | Phê duyệt | Lượt ký | Lệnh chi | Vì sao chọn hoặc loại |
| --- | --- | --- | --- | --- |
| **6 service nghiệp vụ (chọn)** | 1 (execution → decision) | 0 (lượt cuối: 1 sang contract) | 2 + ngân hàng | một lời gọi chéo trên đường phê duyệt; hai lời gọi ở đường tiền, đúng chỗ cần saga |
| Gộp thô 3 service (soạn+ký, thực hiện+quyết định+chi, kiểm toán) | 0 | 0 | 0 | rẻ hơn, nhưng thay engine hay ngân hàng lỗi kéo cả phần thực hiện; quyền chi tiền và quyền nộp chứng từ chung một database |
| Mỗi thực thể một service (mốc, chứng từ, phê duyệt, tranh chấp…) | 3–4 | 1 | 3–4 | engine coi chứng từ, phê duyệt, tranh chấp là **một dòng sự kiện của mốc**; chia ra thì không còn thời điểm nhất quán để chấm |
| Tách thêm tài liệu, thông báo, bộ luật | 1 | 1 | 2 | thêm 3 database và 3 đường triển khai mà không tiêu chí nào khác đủ mạnh |

Lưu ý: bảng đếm theo thiết kế. Ở mã hiện tại đường phê duyệt có **0** lời gọi chéo (vì chưa nối
decision), đừng khoe đó là ưu điểm.

### 2.5. Ranh giới yếu còn lại

1. **contract ↔ execution, contract ↔ signing** (contract chỉ đổi một mình 20%). Giảm bằng: gói hợp
   đồng `SCW_CONTRACT_PACKAGE_V1` (`packages/contracts/schemas/contract-package.v1.json`) là hợp đồng
   duy nhất; không chép `types.ts` chung. Thực tế đã lộ đúng điểm yếu này: E2E lần đầu gãy ở bước 6–7
   vì signing gọi endpoint contract không có và dùng sai tên action (`docs/E2E_KET_QUA.md` §2).
2. **audit ↔ mọi service**: mỗi tính năng thêm loại mục nhật ký. Giảm bằng phong bì sự kiện chung.
3. **execution ↔ signing**: chung kho tài liệu. Chốt: một kho ở signing, execution giữ mã.
4. **execution ↔ decision** (phát hiện khi đối chiếu mã): gói dữ kiện `SCW_MILESTONE_FACTS_V1` cần
   nhiều trường mà gói hợp đồng v1 **không có** (`ruleScope`, `conditionLogic`, `requiredCondition`,
   `invoiceRequired`, `approvalQuorum`, `holdOnOpenDispute`, `signedOn`, `autoReleaseAllowed`, và danh
   sách người duyệt với hạn mức). So `contract:service/src/contracts/package.ts` với
   `decision:app/domain/facts.py`. Phải chốt cách suy hoặc tăng phiên bản gói trước khi nối.

### 2.6. Ba ranh giới dữ liệu đã chốt (`docs/LUAN_CU_KIEN_TRUC.md` §2.9)

1. **identity sở hữu tổ chức.** execution chỉ giữ bản sao theo mã, đến qua gói đã ký.
2. **Hợp đồng nằm hai nơi là cố ý**, như "đơn hàng" và "giao hàng": contract giữ bản soạn, execution
   giữ ảnh chụp đã ký. Ký xong sửa bằng phụ lục (chưa làm), không sửa bản nháp.
3. **decision không gọi ngược execution**: execution gửi trọn dữ kiện của mốc. Nhờ vậy decision test
   và chạy lại được độc lập.

### 2.7. Cái giá phải trả, bằng ví dụ

| Giá | Ví dụ trong dự án |
| --- | --- |
| Nhất quán dần | Sau chữ ký cuối, execution thấy hợp đồng sau một nhịp relay (mặc định 1 s) cộng thời gian xử lý. `E2E_KET_QUA.md` §2.4: gọi `/audit/verify` trong 1,5 s sau loạt đăng nhập có thể thấy chuỗi `ok:false` thoáng qua |
| Không join chéo | Muốn tên công ty trên màn execution thì gói đã ký phải mang tên (contract#17). Lần đầu thiếu, signing phải bù bằng mã công ty |
| Không giao dịch xuyên database | Signing phải tự ghi hồ sơ khôi phục và bù trừ; vẫn còn cửa sổ lỗi (§3.3) |
| Độ trễ | Một lượt ký tạo nhiều lời gọi signing → contract (đọc, đọc gói, chuyển trạng thái) thay vì gọi hàm |
| Vận hành | 9 repository, 7 database, 10 container; mỗi lần sửa chassis phải gộp `base` vào 7 repo service |
| Phối hợp nhóm | Lệch hợp đồng giữa hai service chỉ lộ khi chạy cả hệ (E2E), không lộ ở test riêng dùng mock |

### 2.8. Khi nào gộp lại hay tách thêm (`docs/LUAN_CU_KIEN_TRUC.md` §2.8)

Hai service bị sửa cùng PR quá nửa số thay đổi trong 2 tuần → xem lại ranh giới. Lời gọi chéo xuất
hiện trên đường đọc → thiếu ảnh chụp dữ liệu. Một service lỗi kéo service khác trong thí nghiệm →
thiếu timeout, PENDING hoặc hàng đợi.

## 3. Luồng gọi theo từng nghiệp vụ

Quy ước sơ đồ: mũi tên `->>` gọi đồng bộ; `--)` gửi sự kiện qua outbox và hàng đợi.

### 3.1. Đăng nhập và token ba lớp

Trạng thái: **CÓ**.

```mermaid
sequenceDiagram
  participant W as Web
  participant G as gateway (lớp 1)
  participant I as identity
  participant S as service (lớp 2, 3)
  W->>G: POST /api/v1/auth/login {email, password}
  G->>I: chuyển tiếp (route công khai)
  I->>I: giới hạn theo IP, tài khoản đang khoá?, bcrypt.compare
  I->>I: ghi audit LOGIN, lưu SHA-256 refresh token (họ mới)
  I-->>W: access token RS256 15 phút + cookie sc_refresh
  W->>G: GET /api/v1/contracts, Authorization Bearer
  G->>I: chỉ khi kid lạ: GET /.well-known/jwks.json
  G->>G: lớp 1: chữ ký RS256, iss, aud, hạn
  G->>S: chuyển tiếp nguyên token + x-request-id
  S->>S: lớp 2: JwtAuthGuard (kiểm lại token) + @RequirePermission
  S->>S: lớp 3: phạm vi dữ liệu (tổ chức, thành viên)
  S-->>W: {success, data, requestId} hoặc problem+json
  Note over W,S: access token hết hạn → 401
  W->>G: POST /api/v1/auth/refresh (cookie)
  G->>I: chuyển tiếp
  I->>I: đánh dấu token cũ usedAt, cấp token mới cùng familyId
  I-->>W: cặp token mới
```

Giải thích từng bước:

1. **Đăng nhập** (đồng bộ). identity (`identity:service/src/auth.ts:229`):
   - giới hạn theo địa chỉ cho nhóm route nhạy cảm: `AUTH_RATE_LIMIT`, mặc định trong mã **10**/phút,
     compose đặt **30** (`auth.ts:980-982`, `compose.yaml`);
   - tài khoản đang khoá → `429 ACCOUNT_TEMPORARILY_LOCKED`;
   - email không tồn tại vẫn so bcrypt với một hash giả, để thời gian trả lời không lộ email nào có
     thật;
   - sai 5 lần trong 15 phút → khoá 15 phút, ghi `ACCOUNT_LOCKED`.
2. **Cấp token**. Access token chứa luôn người gọi: `sub, tv, role, org, chip, party, name, email,
   title` (`packages/nest-common/src/auth-token.ts:179`), ký RS256, `iss=sc-identity`, `aud=sc-web`,
   `kid` là dấu vân tay RFC 7638 của khoá công khai. Refresh token là 32 byte ngẫu nhiên, database chỉ
   lưu **SHA-256**; sống 14 ngày (`identity:service/src/credentials.ts`).
3. **Trình duyệt** giữ access token trong `localStorage` (`scw.accessToken`), refresh token trong cookie
   `HttpOnly; SameSite=Strict; Path=/api/v1/auth` (thêm `Secure` ở production). Web:
   `btl-frontend/src/shared/api/platform.ts`.
4. **Lớp 1, gateway** (`gateway/src/gateway.ts:189`): route không công khai thiếu `Bearer` → `401
   AUTHENTICATION_REQUIRED`; sai chữ ký, hết hạn → `401 INVALID_SESSION`.
5. **Lớp 2, service**: kiểm lại chữ ký (không tin gateway), rồi `RolesGuard` so quyền
   (`403 PERMISSION_DENIED`).
6. **Lớp 3**: ví dụ contract chỉ cho thành viên hợp đồng, bên bán chỉ thấy sau lần gửi rà soát đầu, người
   ngoài nhận **404** để không lộ tồn tại (`contract:service/src/contracts/contracts.service.ts`,
   `canSee`).
7. **JWKS và xoay khoá**: bên kiểm giữ khoá công khai trong bộ nhớ; gặp `kid` lạ thì tải lại, **tối đa
   30 giây một lần**, các lời gọi đồng thời dùng chung một lượt tải (`auth-token.ts:121`). Hệ quả
   (SUY TỪ MÃ): đổi khoá ngay sau một lượt tải thì tối đa 30 giây token mới có thể bị 401.
8. **Refresh xoay vòng** (`auth.ts:289`): trong một giao dịch, token chưa dùng thì đánh `usedAt` và
   cấp token mới cùng `familyId`. Token **đã dùng** bị gửi lại → thu hồi cả họ, ghi
   `REFRESH_TOKEN_REUSED`, trả 401 (OAuth 2.0 Security BCP).
   - Web gộp các lượt refresh đồng thời **trong một tab**. Hai tab cùng refresh một cookie đúng một
     thời điểm có thể bị coi là dùng lại (SUY TỪ MÃ, chưa có ca kiểm).
9. **Đăng xuất, đổi mật khẩu**: `tokenVersion + 1` và thu hồi mọi refresh token (`revokeAll`). identity
   so `tv` ở mỗi request nên chặn ngay. Gateway và service Node **không** so, nên access token cũ còn
   dùng được ở đó **tối đa 15 phút**.

Nếu lỗi: identity sập thì không đăng nhập, không refresh; người đã có token vẫn thao tác ở các service
Node tới khi hết hạn (miễn service đã có khoá công khai). decision thì **không** chạy được (§3.4).

Ngoài ra identity có đăng ký công ty (`ORG_ADMIN`), mời thành viên (mã 7 ngày), quên mật khẩu (mã 30
phút, luôn trả 202), SSO GitHub/Google theo Authorization Code + PKCE (`identity:service/src/oauth.ts`,
chỉ bật khi cấu hình). Email là **hộp thư đi mô phỏng**, chưa có máy chủ thư.

### 3.2. Soạn và duyệt hợp đồng

Trạng thái: **CÓ** (contract).

```mermaid
sequenceDiagram
  participant B as Bên mua
  participant S as contract
  participant D as DB contract
  participant Q as RabbitMQ
  participant N as Nhà cung cấp
  B->>S: GET /templates
  B->>S: POST /contracts (mẫu, loại, giá trị, thời hạn)
  S->>S: kiểm điều khoản, trần phạt, ghim bộ luật, cắt mốc
  S->>D: contract-drafts DRAFT version 1 + audit
  B->>S: PATCH /contracts/{id}, PUT /milestones, PUT /members (kèm version)
  B->>S: POST /transitions SUBMIT_REVIEW
  S->>S: reviewProblems: mốc, nhiệm vụ, 1–4 người ký
  S->>D: một giao dịch: IN_REVIEW + outbox + audit
  S--)Q: contract.review_requested
  N->>S: bình luận, REQUEST_CHANGES hoặc CONFIRM (version)
  B->>S: CONFIRM (cùng version)
  S->>D: đủ hai bên → AGREED + outbox
  S--)Q: contract.agreed
```

Giải thích:

- Toàn bộ là **đồng bộ trong một service**, không gọi chéo. Đây là lý do nửa đầu vòng đời nhanh và dễ
  hiểu.
- **Máy trạng thái** viết một lần (`contract:service/src/contracts/transitions.ts:42`): `DRAFT →
  IN_REVIEW → (CHANGES_REQUESTED ↔ IN_REVIEW) → AGREED → SIGNING → ACTIVE`, `CANCELLED` từ bốn trạng
  thái đầu. Chuyển sai: `409 INVALID_TRANSITION`.
- **Ai được làm**: bên của người gọi suy từ **công ty trong token**, không tin trường client gửi.
  `LOCK/UNLOCK/ACTIVATE` do signing gọi bằng token của một thành viên có `signing:sign` hoặc
  `signing:cancel`.
- **Phiên bản**: sửa điều khoản tăng `version` và **xoá mọi xác nhận** (BR-A08). Xác nhận với version cũ →
  `409 CONFIRMATION_RESET`; sửa với version cũ → `409 VERSION_CONFLICT`. Chuyển trạng thái **không**
  tăng version (version đánh dấu bản điều khoản).
- **Tiền**: chia mốc theo phần trăm, mỗi mốc làm tròn xuống đồng, **mốc cuối nhận phần dư**, nên tổng
  luôn bằng giá trị hợp đồng. Ví dụ 100.000.000 đồng chia 33,33 / 33,33 / 33,34 %: 33.330.000,
  33.330.000, 33.340.000.
- **Pháp lý**: cả 4 loại hợp đồng đang dùng hồ sơ thương mại, trần phạt 8% (Điều 301 Luật Thương mại
  2005, `contracts/legal.ts`); vượt → `422 PENALTY_CAP_EXCEEDS_LEGAL_LIMIT`.
- **Phân tách nhiệm vụ** BR-A07: một người không vừa thực hiện vừa phê duyệt cùng mốc → `422
  SOD_CONFLICT`.

Nếu lỗi: kiểm tra trượt thì không ghi gì; sự kiện chỉ tồn tại khi bước chuyển ghi thành công (cùng giao
dịch). RabbitMQ sập thì bước vẫn thành công, sự kiện nằm chờ trong outbox.

**Lệch cần biết**: danh mục `events.json` nói hai sự kiện này mang `recipientIds` để audit tạo thông
báo, nhưng mã contract không gửi trường đó (`contracts/events.ts`), nên **không có thông báo nào được
tạo** cho bước rà soát.

### 3.3. Ký và kích hoạt hợp đồng

Trạng thái: **CÓ**, đây là saga đầy đủ nhất của hệ (S1, S2), điều phối ở signing.

```mermaid
sequenceDiagram
  participant W as Web
  participant SG as signing
  participant C as contract
  participant Q as RabbitMQ
  participant E as execution
  participant A as audit
  W->>SG: POST /signing-sessions {contractId}
  SG->>C: GET hợp đồng + gói, phải AGREED
  SG->>SG: ghi saga-log S1_RECOVERY (token, hạn 60 s)
  SG->>C: LOCK: AGREED → SIGNING
  SG->>C: đọc lại gói
  SG->>SG: đóng băng văn bản, SHA-256
  SG->>SG: một giao dịch: phiên + lượt 1 CURRENT + outbox step_ready + saga DONE
  Note over SG,C: lỗi sau LOCK → bỏ đóng băng, gọi UNLOCK (bù trừ ngược)
  SG-->>W: 201 phiên ký
  loop từng người ký đúng thứ tự
    W->>SG: POST /steps/{n}/sign + Idempotency-Key
    SG->>SG: đúng người, đúng lượt, văn bản không đổi
    alt có SIGNER_URL (nhà ký mô phỏng từ xa)
      SG->>SG: gọi 3 s, lỗi hạ tầng → 202 PENDING_PROVIDER
    else không (compose hiện tại)
      SG->>SG: ký Ed25519 tại chỗ
    end
  end
  SG->>SG: lượt cuối: một giao dịch niêm phong + yêu cầu kích hoạt
  SG->>C: ACTIVATE: SIGNING → ACTIVE
  SG->>SG: một giao dịch: phiên COMPLETED + outbox contract.activated
  SG--)Q: contract.activated (kèm gói v1)
  Q--)E: queue execution.contracts → nhập ảnh chụp + mốc
  Q--)A: audit.all
```

Từng bước và chuyện gì xảy ra khi lỗi:

| Bước | Đồng bộ? | Ghi ở đâu | Nếu lỗi |
| --- | --- | --- | --- |
| Đọc hợp đồng và gói | đồng bộ, timeout 2 s, thử lại 2 | không | chưa ghi gì; 4xx của contract trả nguyên. Gói thiếu tên bên hoặc bộ luật → `409 CONTRACT_PACKAGE_INCOMPLETE`, **trước** khi khoá |
| Ghi `S1_RECOVERY` | cục bộ | saga-log | ghi **trước** khi gọi ra ngoài, để nếu tiến trình chết thì job biết phải dọn |
| `LOCK` | đồng bộ | contract | 4xx (trừ 408, 429): đóng hồ sơ, trả lỗi. Lỗi khác: bù trừ |
| Đóng băng văn bản | cục bộ | documents | bù trừ: bỏ đóng băng, `UNLOCK`; sau đó lỗi 4xx trả nguyên, lỗi khác trả `503 SAGA_COMPENSATED`; `UNLOCK` cũng lỗi → `503 SAGA_COMPENSATION_PENDING`, job thử lại mỗi 2 s |
| Tạo phiên | cục bộ, một giao dịch | signing, outbox, saga-log | như trên. Biến `SIMULATE_S1_FAIL_STEP=3` cố ý gây lỗi ở đây cho thí nghiệm |
| Ký một lượt | đồng bộ | signing, signing-requests | sai người `403 NOT_ASSIGNED_SIGNER`; sai lượt `409 NOT_YOUR_TURN`; đã ký `409 ALREADY_SIGNED`; đổi 1 byte `409 DOCUMENT_CHANGED` |
| Nhà ký từ xa | đồng bộ 3 s, **không** thử lại, circuit breaker 3 lỗi/10 s | signing-requests | `202 PENDING_PROVIDER`; job đối soát hỏi lại theo mã giao dịch, hoặc gửi lại cùng `Idempotency-Key` |
| Lượt cuối | một giao dịch | signing, documents, signing-activations | chữ ký và niêm phong đã lưu, kể cả khi bước sau lỗi |
| `ACTIVATE` | đồng bộ | contract | lỗi thì giữ yêu cầu kích hoạt, job thử lại (xem hai cửa sổ lỗi dưới) |
| Phát `contract.activated` | bất đồng bộ qua outbox | outbox | RabbitMQ sập: nằm trong outbox, gửi khi có lại |
| execution nhập | bất đồng bộ | contracts, milestones, audit | gói sai → thử 3 lần → `execution.contracts.dlq`. Gói trùng y hệt → bỏ qua; cùng mã nhưng khác nội dung → `ALREADY_IMPORTED` → DLQ |

Chi tiết đáng nhớ:

- **Chuỗi giữa các chữ ký**: mỗi lượt ký đưa vào payload mã băm chữ ký trước (`previousSignatureHash`),
  nên không chèn hay bỏ lượt mà không lộ.
- **Chữ ký là mô phỏng** (mức `SIMULATED`): khoá do máy chủ giữ trong `TRUST_DIR`. Muốn tương đương chữ
  ký tay phải dùng chữ ký số của tổ chức được cấp phép (`docs/DINH_VI_SAN_PHAM.md` P4).
- **Compose không đặt `SIGNER_URL`**, nên khi demo cả hệ, đường `PENDING_PROVIDER` và circuit breaker
  **không chạy**; chúng chạy trong test của signing với tiến trình mô phỏng riêng.

Ba hạn chế của saga (nói trước còn hơn bị phát hiện):

1. **Token người dùng dùng cho job thử lại.** Hồ sơ khôi phục và yêu cầu kích hoạt lưu token người ký.
   Token sống 15 phút; contract sập lâu hơn thì job thử lại bị 401 mãi. Chưa có danh tính giữa service
   (`signing:service/SERVICE.md` mục cấu hình đã ghi).
2. **`ACTIVATE` không idempotent ở contract thật** (SUY TỪ MÃ, chưa tái hiện). signing gửi
   `Idempotency-Key`, nhưng contract không đọc header đó; `ACTIVATE` chỉ cho từ `SIGNING`. Nếu contract
   đã chuyển `ACTIVE` mà signing mất câu trả lời (quá 2 s, hoặc tiến trình chết trước giao dịch cục
   bộ), mọi lần thử lại nhận `409 INVALID_TRANSITION`, phiên không bao giờ hoàn tất và
   `contract.activated` không được phát. Contract mô phỏng trong test của signing
   (`signing:service/test/mock-contract.mjs`) coi `ACTIVATE` lặp là thành công, nên test vẫn xanh.
3. **`LOCK` cũng vậy** (SUY TỪ MÃ): contract đã khoá nhưng câu trả lời mất, lượt thử lại nhận `409`
   khác `VERSION_CONFLICT`; signing coi là "chưa khoá", đóng hồ sơ khôi phục, hợp đồng kẹt `SIGNING`.

Hướng sửa: contract coi lặp action đã đạt (cùng `Idempotency-Key`) là thành công, hoặc signing đọc
trạng thái trước khi kết luận (đường bù trừ S2 đã làm đúng cách này: `retryCompensation` kiểm
`AGREED`).

Thêm một lệch nữa: `contract.activated` và `signing.step_ready` không mang `recipientIds`, nên audit
không tạo thông báo "đến lượt bạn ký".

### 3.4. Nộp bằng chứng và chấm mốc

Trạng thái: **MỘT PHẦN**. Hai nửa đều chạy, đường nối chưa có.

**Nửa 1, execution hiện tại (CÓ):**

```mermaid
sequenceDiagram
  participant N as Người nộp
  participant E as execution
  participant D as DB execution
  participant Q as RabbitMQ
  N->>E: POST /milestones/{id}/evidence
  E->>E: một giao dịch: quyền theo hợp đồng, mốc chưa khoá
  E->>E: đúng bên (BR-B03), không trùng (B08), hoá đơn đúng (B13)
  E->>D: events + trạng thái mốc + outbox + audit
  E-->>N: 201 {id, milestoneId, status}
  E--)Q: evidence.submitted
  N->>E: POST /milestones/{id}/approvals (vai trò bên mua)
  E->>D: đủ phê duyệt → PENDING_EVALUATION
  E--)Q: approval.recorded
  Note over E: dừng ở đây. Chưa có lời gọi sang decision
```

- Trạng thái mốc tính từ "việc còn lại": thiếu chứng từ `WAITING_EVIDENCE` → thiếu duyệt
  `WAITING_APPROVAL` → đủ thì `PENDING_EVALUATION`. Mã ghi rõ ý đồ: *"Decision owns payment
  eligibility"* (`execution:service/src/executions/milestone-actions.service.ts:133`). execution không
  tự bịa RELEASE hay PENALTY.
- Chứng từ lưu `verificationStatus: UNVERIFIED`; chưa gửi `verification.requested` sang signing.
- Hoá đơn: tiền trước thuế + thuế = tổng, tổng phải bằng giá trị mốc (đồng nguyên, `BigInt`); mã số
  thuế bên bán khớp gói nếu gói có; trùng ký hiệu + số → `409 INVOICE_DUPLICATE`.
- **Lỗi múi giờ** (SUY TỪ MÃ): kiểm "ngày hoá đơn không ở tương lai" dùng ngày **UTC**
  (`toISOString().slice(0,10)`), trong khi quyết định đã chốt là `Asia/Ho_Chi_Minh`. Từ 00:00 đến 07:00
  giờ Việt Nam, hoá đơn ghi ngày hôm nay bị từ chối `INVOICE_DATE_FUTURE`.

**Nửa 2, decision hiện tại (CÓ):**

```mermaid
sequenceDiagram
  participant C as Người gọi (token người dùng)
  participant D as decision
  participant I as identity
  participant P as DB decision
  participant Q as RabbitMQ
  C->>D: POST /evaluations {SCW_MILESTONE_FACTS_V1}
  D->>I: GET /permissions/effective (token người gọi, 2 s)
  D->>D: kiểm token, quyền engine:evaluate
  D->>D: DTO chặt, kiểm tham chiếu, trần 100 tỷ
  D->>D: lấy bộ luật đúng id + version, chạy engine (hồ sơ WORKFLOW)
  alt dryRun = true
    D-->>C: 200, persisted:false
  else mặc định
    D->>P: một giao dịch: evaluations + traces + outbox
    D-->>C: 200, persisted:true, evaluationId
    D--)Q: decision.made (relay Python)
  end
```

- Gọi lại **cùng dữ kiện, cùng bộ luật** trả đúng bản đã lưu, không ghi thêm, không phát thêm: khoá
  duy nhất `(ruleSetId, ruleSetVersion, factsSha256)`. Nhờ vậy execution thử lại an toàn.
- Bản của tổ chức khác → `404`, không lộ tồn tại.
- `decision.made` có `recipientIds: []` (gói dữ kiện không có mã người dùng) nên chưa tạo thông báo.
- Chưa có consumer nào nhận `decision.made` ngoài `audit.all`.

**Thiết kế nối hai nửa (S3, THIẾT KẾ):**

```mermaid
sequenceDiagram
  participant W as Web
  participant E as execution
  participant D as decision
  W->>E: nộp chứng từ
  E->>E: lưu chứng từ trước (201, không bao giờ mất)
  E->>D: POST /evaluations {gói dữ kiện} timeout 2 s
  alt decision trả lời
    D-->>E: HOLD / RELEASE / PENALTY / REJECT + vết
    E->>E: cập nhật mốc, việc còn lại
  else sập hoặc chậm
    E->>E: PENDING_EVALUATION
    Note over E: job mỗi 10 s chấm lại
  end
```

Vì sao chưa nối, ba vướng mắc thật:

1. **Danh tính**: `engine:evaluate` chỉ cấp cho `CONTRACT_OWNER`, `FINANCE_APPROVER`,
   `ADMIN_AUDITOR`. Người nộp chứng từ thường là `SUPPLIER`, chuyển tiếp token của họ sẽ bị 403. Job
   chấm lại thì không có token người dùng nào. Cần token giữa service (`x-pending: LEAD` trong
   `decision:service/openapi.yaml`).
2. **Ánh xạ dữ kiện**: gói hợp đồng v1 thiếu nhiều trường của gói dữ kiện (§2.5 mục 4).
3. **Mã mốc**: execution đặt `<contractId>:<sequence>`; payment còn chờ xác nhận quy tắc này.

### 3.5. Duyệt chi và thanh toán

Trạng thái: **MỘT PHẦN** (payment). Chưa nối execution, decision, ngân hàng.

**Cái đang chạy:**

```mermaid
sequenceDiagram
  participant F as Phê duyệt tài chính
  participant P as payment
  participant S as PayableMilestoneSource
  F->>P: POST /payment-orders {milestoneId} + Idempotency-Key
  P->>P: payments:transfer, khoá gắn (tổ chức, người gọi)
  P->>P: đã có lệnh cho mốc? → 409 ORDER_EXISTS
  P->>S: confirm(milestoneId)
  S-->>P: bản mặc định luôn ném 503
  P-->>F: 503 UPSTREAM_UNAVAILABLE, không ghi gì, nhả khoá
```

Phần sau cổng đã viết và test bằng nguồn giả: nếu nguồn trả mốc được chi thì payment kiểm đúng tổ chức
bên mua (khác → 403), quyết định phải là `RELEASE` hoặc `PENALTY` (khác → `409 DECISION_NOT_PAYABLE`),
số tiền là chuỗi đồng hợp lệ; rồi ghi lệnh `APPROVED` + nhật ký + `payment.order_created` trong một giao
dịch; **index duy nhất theo mốc** ở PostgreSQL là chốt cuối chống hai lệnh
(`payment:service/src/storage.ts`).

**Thiết kế S4 (THIẾT KẾ):**

```mermaid
sequenceDiagram
  participant F as Phê duyệt tài chính
  participant P as payment
  participant E as execution
  participant D as decision
  participant B as ngân hàng mô phỏng
  F->>P: lập lệnh + Idempotency-Key
  P->>E: mốc → PAYMENT_REQUESTED (khoá)
  P->>D: quyết định hiện hành còn trả tiền?
  P->>P: lệnh APPROVED
  F->>P: duyệt lệnh
  P->>B: gửi, Idempotency-Key = mã lệnh, 3 s, circuit breaker + bulkhead 5
  alt hết giờ
    P-->>F: 202 PENDING, đối soát sau
  else lỗi rõ ràng
    P->>E: trả mốc về trạng thái trước (bù trừ)
  else đã chi
    P-->>F: 200 SENT, phát payment.settled
  end
```

Cái đã có sẵn cho S4: execution có `GET /milestones/{id}/payment-eligibility`; chassis có
`ServiceClient`, `CircuitBreaker`, bulkhead, `@Idempotent()`.

**Vì sao chi trùng không xảy ra được (khi nối xong)** có ba lớp: `Idempotency-Key` (gửi lại cùng yêu
cầu), kiểm `ORDER_EXISTS` trong giao dịch, index duy nhất theo `milestoneId`. Và nguyên tắc **PENDING
thay vì đoán**: không biết ngân hàng đã chi chưa thì không được coi là thất bại để gửi lại.

Giới hạn đã biết: khoá idempotency kẹt `IN_PROGRESS` 24 giờ nếu tiến trình chết giữa chừng
(`payment:service/SERVICE.md` mục Rà soát).

### 3.6. Tranh chấp và ngoại lệ

Trạng thái: tranh chấp **CÓ**; ngoại lệ, phụ lục, thanh lý **THIẾT KẾ** trong execution thật (chỉ có
trong máy chủ mock của TV4, `execution:service/src/mock/`).

```mermaid
sequenceDiagram
  participant N as Một bên
  participant E as execution
  participant Q as RabbitMQ
  participant A as audit
  N->>E: POST /milestones/{id}/disputes {note}
  E->>E: một giao dịch: tối đa một tranh chấp mở, mốc ON_HOLD
  E--)Q: dispute.opened (recipientIds = thành viên)
  Q--)A: nhật ký + thông báo trong ứng dụng
  N->>E: POST /disputes/{id}/resolution (bên mua)
  alt REQUEST_INFO
    E->>E: ghi yêu cầu bổ sung, vẫn ON_HOLD
  else giải quyết
    E->>E: gỡ điều kiện, mốc PENDING_EVALUATION rồi tính lại
    E--)Q: dispute.resolved
  end
```

- Ai mở: `CONTRACT_OWNER`, `LEGAL_REVIEWER`, `SUPPLIER`. Ai đóng: `CONTRACT_OWNER` hoặc
  `LEGAL_REVIEWER` của **bên mua** (`403 CANNOT_RESOLVE_DISPUTE`).
- Mở lần hai → `409 DISPUTE_ALREADY_OPEN`; đóng cái đã đóng → `409 DISPUTE_NOT_OPEN`.
- Ở engine, tranh chấp mở khớp luật đầu tiên `B10` → `HOLD OPEN_DISPUTE`, đứng trước mọi luật khác.
- `dispute.*` hiện là **nhóm sự kiện duy nhất** thực sự mang `recipientIds` và tạo thông báo.
- **Ngoại lệ hai người** (thiết kế, BR-B12, SoD-2): chủ hợp đồng đề xuất bỏ một chứng từ sai,
  `ADMIN_AUDITOR` duyệt, không tự duyệt. Engine đã nhận `voidedEventIds`. API
  `POST /milestones/{id}/exceptions` có trong `openapi.yaml` của execution nhưng **chưa có controller
  thật**.

### 3.7. Nhật ký kiểm toán và chuỗi băm

Trạng thái: **CÓ** cho 6 service Node; **decision chưa ghi nhật ký**.

```mermaid
sequenceDiagram
  participant S as service bất kỳ (Node)
  participant D as DB của nó
  participant Q as audit.all
  participant A as audit
  participant K as Kiểm toán viên
  S->>D: một giao dịch: dữ liệu + mục audit đã niêm phong (seq, prevHash, hash)
  S--)Q: OutboxRelay gửi audit.entry theo con trỏ
  Q--)A: kiểm hash của mục, lưu bản sao theo (nguồn, id)
  K->>A: GET /audit-entries (AUDITOR toàn hệ, ADMIN_AUDITOR trong tổ chức)
  K->>A: GET /audit/verify
  A->>A: tính lại từng chuỗi, so với neo gần nhất
  A-->>K: ok / SEQUENCE_GAP / LINK_BROKEN / CONTENT_CHANGED
```

**Chuỗi băm là gì** (`packages/nest-common/src/audit-chain.ts`): mỗi mục chứa số thứ tự `seq`, băm của
mục trước `prevHash`, và `hash = SHA256(JSON chuẩn hoá của mục, trừ trường hash)`. Mục đầu trỏ về 64
số 0. JSON chuẩn hoá sắp khoá theo thứ tự để cùng nội dung ra cùng băm.

- Sửa nội dung một mục → băm tính lại khác → `CONTENT_CHANGED`.
- Xoá một mục giữa → nhảy số → `SEQUENCE_GAP`.
- Chèn hoặc đảo → `LINK_BROKEN`.
- **Viết lại cả chuỗi từ đầu** thì chuỗi vẫn tự nhất quán; chỉ lộ khi so với **neo** (mã băm đầu chuỗi
  lưu ở nơi khác). Neo hiện nằm **trong database audit** (`POST /audit/anchors`, `SYSTEM_ADMIN`, kèm gốc
  Merkle), nên người có toàn quyền database audit vẫn viết lại được cả hai. Đó là lý do gọi là "neo nội
  bộ".

**Ba lớp chặn sửa ở PostgreSQL** (`postgres-store.ts:55-106`): trigger kiểm mục mới nối đúng chuỗi;
trigger cấm `UPDATE`, `DELETE`, `TRUNCATE` trên `audit_log`; collection `events` (chứng từ) cũng chỉ ghi
thêm. Người sở hữu database vẫn gỡ được trigger, nên trigger chống lỗi ứng dụng, không chống quản trị
viên database.

**Giới hạn phải nói đúng**:

- audit kiểm **bản sao nó nhận được**, không gọi sang service nguồn để so đầu chuỗi hiện tại. Câu "sửa ở
  một nơi là lộ" trong `LUAN_CU_KIEN_TRUC.md` §8 L7 chỉ đúng khi so bản sao với bản gốc, việc này hiện
  làm tay.
- Bản sao đến chậm nên chuỗi có thể báo `ok:false` vài giây (`E2E_KET_QUA.md` §2.4).
- decision (Python) không ghi mục nhật ký nào; chuỗi nguồn `decision` rỗng và được tính là hợp lệ.
  Bù lại decision giữ `evaluations` và `traces` chỉ ghi thêm trong database của nó. E2E báo "7/7 chuỗi
  hợp lệ" gồm cả chuỗi rỗng; bước 10 ghi 5 nguồn có mục thật.

**Xác minh của khách** (không đăng nhập): `GET /api/v1/public/verify?hash=` ở signing trả văn bản có
đúng bản đã niêm phong không.

Nếu audit sập: không thao tác nào bị chặn; mục nằm trong queue bền `audit.all` (khai báo sẵn ở
`infra/rabbitmq/definitions.json`) và được tiêu thụ khi audit sống lại. F4 trên CI 02/12: 100 lượt đăng
nhập khi audit tắt, nhận đủ 100/100 mục, outbox xả trong 3,29 s sau khi audit lên.

### 3.8. Đổi quyền lan sang các service

Trạng thái: **CÓ**.

```mermaid
sequenceDiagram
  participant W as Web (SYSTEM_ADMIN)
  participant I as identity
  participant Q as RabbitMQ
  participant S as service Node
  participant D as decision
  W->>I: PUT /permissions/matrix/{role}/{key} {scope, reason, version}
  I->>I: một giao dịch: bản ma trận version+1, audit từng ô, outbox
  I->>I: reloadPermissions
  I-->>W: ma trận mới
  I--)Q: permissions.changed (toàn bộ ma trận)
  Q--)S: queue [tên].permissions → lưu bản sao, nạp nóng
  S--)Q: lúc khởi động: permissions.sync_requested
  Q--)I: identity phát lại bản hiện hành
  D->>I: mỗi request: GET /permissions/effective
  W->>I: web tải lại ma trận mỗi 30 s và khi quay lại cửa sổ
```

Chốt an toàn (`packages/nest-common/src/permission-store.ts:92-215`):

| Tình huống | Kết quả |
| --- | --- |
| Người khác vừa sửa (version cũ) | `409 VERSION_CONFLICT` |
| Tự nâng quyền cho vai trò của mình | `403 SELF_ESCALATION_FORBIDDEN` |
| Thu hồi `administration:*` của `SYSTEM_ADMIN` | `409 LAST_SYSTEM_ADMIN_PROTECTED` |
| Cấp vượt `maxScope` của vai trò | `400 MAX_SCOPE_EXCEEDED` |
| Không ghi lý do | `400 REASON_REQUIRED` |

Vì sao gửi **toàn bộ ma trận** thay vì phần đổi: consumer chỉ cần giữ bản có version lớn nhất, nên nhận
trùng hay sai thứ tự đều an toàn; service mới khởi động xin một bản là đủ.

Nếu bus sập: thay đổi vẫn lưu ở identity, các service giữ bản cũ, nhận bù khi bus phục hồi. Nghĩa là
**thu hồi quyền có độ trễ**. Riêng decision đóng cửa khi lỗi (`503 PERMISSIONS_UNAVAILABLE`).

Hai hệ quả của việc decision hỏi identity mỗi request (SUY TỪ MÃ, chưa đo): identity sập thì decision
không chấm được; và route đó chịu giới hạn mặc định 300 request/phút theo địa chỉ client của identity,
mà mọi lời gọi từ decision cùng một địa chỉ, nên chấm lại hàng loạt sẽ chạm trần này.

## 4. Các kỹ thuật cốt lõi

### 4.1. Gateway và xác thực

**Vì sao cần**: không có gateway thì web phải biết 7 cổng, CORS cấu hình 7 nơi, service lộ ra ngoài,
không có chỗ chặn dò mật khẩu chung.

**Thứ tự xử lý một request** (`gateway/src/gateway.ts:141-238`): gắn `x-request-id` (giữ mã client gửi
nếu đúng dạng) → CORS (chỉ origin trong `WEB_ORIGIN`) → `OPTIONS` trả 204 → `/healthz`,
`/api/v1/health` (gộp trạng thái 7 service, mỗi cái chờ 1,5 s) → giới hạn lưu lượng → tìm route theo
**tiền tố dài nhất trên ranh giới segment** (`404 ROUTE_NOT_FOUND`) → kiểm token nếu không công khai →
chuyển tiếp dạng luồng, bỏ header hop-by-hop → quá 10 s trả `504 UPSTREAM_TIMEOUT`, không kết nối được
trả `503 UPSTREAM_UNAVAILABLE`.

Vì sao "tiền tố dài nhất trên ranh giới segment": `/api/v1/audit` không được nuốt
`/api/v1/audit-entries`; `/api/v1/auth` không khớp `/api/v1/authors`.

**Vì sao tự viết**: chính sách ít (định tuyến, JWT, giới hạn, timeout, CORS), tổng mã nguồn gateway 278
dòng, 6 ca test. Kong hay Traefik mạnh hơn nhưng thêm một hệ phải vận hành.

**Vì sao RS256 chứ không HS256**: HS256 dùng một bí mật chung; lộ ở bất kỳ service nào là tự ký được
token `SYSTEM_ADMIN`. RS256: chỉ identity có khoá riêng; nơi khác chỉ kiểm.

**Vì sao không hỏi identity mỗi request** (các service Node): identity thành điểm nghẽn và điểm chết
chung. Đổi lại: thu hồi trễ tối đa 15 phút.

**Điểm yếu của giới hạn lưu lượng** (phải biết): cả gateway lẫn identity lấy địa chỉ client là phần tử
**đầu** của `X-Forwarded-For`, mà header này client tự đặt được (compose không có proxy tin cậy đứng
trước). Đổi header mỗi lượt là né được giới hạn. Chính thí nghiệm F4 dùng 50 địa chỉ giả để đăng nhập
100 lần (`docs/thi-nghiem/run-experiments.mjs`). Khoá tài khoản sau 5 lần sai vẫn còn tác dụng với một
tài khoản. Hướng sửa: chỉ tin `X-Forwarded-For` từ proxy cấu hình trước, còn lại dùng địa chỉ socket.
Bộ đếm cũng nằm trong bộ nhớ một tiến trình, chạy nhiều bản gateway thì mỗi bản đếm riêng.

### 4.2. Outbox, relay, consumer idempotent, DLQ

**Bài toán ghi kép**: "ghi database rồi gửi sự kiện" là hai hệ, không có giao dịch chung. Chết ở giữa
thì dữ liệu đổi mà không ai được báo. Gửi trước ghi sau thì có thể báo một việc chưa xảy ra.

**Outbox**: ghi sự kiện vào bảng `outbox` **trong cùng giao dịch** với dữ liệu
(`packages/nest-common/src/outbox.ts:22`). Một tiến trình nền (`OutboxRelay`, mặc định 1 s) đọc và đẩy
lên RabbitMQ, gửi được mới xoá. Mục nhật ký đã nằm sẵn trong giao dịch nên cũng được relay, theo con trỏ.

**Vì sao không mất**: đi qua từng điểm chết.

| Chết ở đâu | Hậu quả |
| --- | --- |
| Trước khi commit | cả dữ liệu lẫn sự kiện không có: đúng |
| Sau commit, trước khi gửi | sự kiện nằm trong outbox, lần relay sau gửi |
| Sau khi gửi, trước khi xoá khỏi outbox | gửi **lại**: trùng, consumer lọc |
| RabbitMQ sập | publish lỗi, sự kiện ở lại outbox, đếm `attempts` |
| RabbitMQ khởi động lại | exchange, queue bền; tin `persistent`; có publisher confirm |
| Consumer chết trước khi ack | broker giao lại |
| Handler lỗi liên tục | sau 3 lần → `<queue>.dlq`, không chặn hàng đợi |

**Vì sao gửi trùng vẫn an toàn**: giao hàng là "ít nhất một lần". `consume()` (`bus.ts:399`) bỏ qua sự
kiện có `id` đã ghi trong `processed-messages`. Thêm lớp thứ hai trong handler: execution so nội dung
gói; audit khoá theo `(nguồn, id mục)`; thông báo khoá theo `(sự kiện, người nhận)`; quyền chỉ nhận bản
version mới hơn.

**Giới hạn (đọc mã mới thấy, nên chủ động nói)**:

- **Queue phải tồn tại thì tin mới được giữ.** Chỉ `audit.all` khai báo sẵn. `execution.contracts` do
  execution tạo khi khởi động lần đầu. Trên broker mới, nếu `contract.activated` được phát trước khi
  execution từng chạy, exchange không có nơi giữ và tin bị bỏ (publish không đặt `mandatory`). Trong
  compose khó xảy ra vì gateway chờ mọi service khoẻ. Hướng sửa: khai báo sẵn như `audit.all`.
- `consume()` kiểm "đã xử lý chưa" rồi mới ghi dấu, **không cùng một giao dịch** với handler. Vì vậy
  handler vẫn phải tự idempotent.
- Thử lại **ngay**, không lùi dần (tài liệu §7 ghi "lùi dần").
- Relay dừng cả lượt ở lỗi gửi đầu tiên. Giữ được thứ tự, nhưng một sự kiện không gửi được sẽ chặn
  những cái sau.
- DLQ phát lại đi qua exchange mặc định thẳng vào queue gốc (`replayDead`), để không phát trùng cho
  consumer khác.

decision có relay riêng bằng Python (`decision:app/domain/outbox.py`): cùng phong bì, publisher
confirm, khoá PostgreSQL để hai tiến trình không gửi cùng lô, đánh `sentAt` thay vì xoá.

### 4.3. Saga và bù trừ

**Vì sao**: không có giao dịch xuyên database. 2PC khoá lâu và không đi được qua HTTP.

**Saga** = chuỗi giao dịch cục bộ; bước sau lỗi thì chạy **giao dịch bù** cho bước trước. Nhóm chọn
**điều phối tập trung** (một service ra lệnh) thay vì choreography (mỗi service tự phản ứng sự kiện):
dễ đọc log, dễ giải thích (ADR 005).

| Saga | Điều phối | Trạng thái | Bù trừ |
| --- | --- | --- | --- |
| S1 mở phiên ký | signing | CÓ | huỷ phiên bản văn bản, `UNLOCK` |
| S2 kích hoạt | signing phát, execution nhận | CÓ | gói hỏng: huỷ phiên, `UNLOCK`, giữ chữ ký để kiểm toán |
| S3 chấm khi decision sập | execution | THIẾT KẾ | không bù; giữ chứng từ, PENDING, chấm lại |
| S4 lập và chi lệnh | payment | THIẾT KẾ (mới tạo lệnh) | trả mốc về trước; hết giờ thì PENDING |

Quy tắc vàng, thấy rõ trong mã signing: **ghi ý định trước khi gọi ra ngoài** (`S1_RECOVERY`,
`signing-activations`), để job dọn được sau khi khởi động lại; bù trừ phải chạy lại được nhiều lần;
**không biết kết quả thì PENDING, không đoán**.

Điều kiện để quy tắc này đúng: bên bị gọi phải idempotent. §3.3 chỉ ra chỗ chưa đạt.

### 4.4. Đồng bộ hay bất đồng bộ

Nguyên tắc (`LUAN_CU_KIEN_TRUC.md` §3): **đồng bộ khi người dùng cần kết quả ngay và bên gọi không làm
được gì nếu thiếu nó; bất đồng bộ khi bên phát không được phép phụ thuộc bên nhận và kết quả đến chậm
vài giây vẫn đúng.**

| Tương tác | Kiểu | Lý do | Mã |
| --- | --- | --- | --- |
| web → gateway → service | đồng bộ | người dùng chờ | CÓ |
| signing → contract đổi trạng thái | đồng bộ | phải biết chắc đã khoá trước khi cho ký | CÓ |
| signing → nhà ký | đồng bộ có PENDING | người ký chờ, hết giờ thì đối soát | CÓ (khi đặt `SIGNER_URL`) |
| `contract.activated` | bất đồng bộ | execution sập không được làm hỏng lượt ký | CÓ |
| nhật ký về audit | bất đồng bộ | audit chậm không được làm chậm mọi thao tác | CÓ |
| ma trận quyền | bất đồng bộ | mọi service cần, identity không phải gọi từng nơi | CÓ |
| execution → decision | đồng bộ có PENDING_EVALUATION | người duyệt muốn thấy ngay | THIẾT KẾ |
| payment → execution, decision, ngân hàng | đồng bộ | bước của saga, phải biết kết quả | THIẾT KẾ |
| xác minh chứng từ, chấm lại theo lô | bất đồng bộ | chậm hoặc nhiều | THIẾT KẾ (signing đã nghe `verification.requested`, chưa ai phát) |

**Đường đọc không gọi chéo**: danh sách, chi tiết, việc cần làm chỉ đi web → gateway → một service. Ngoại
lệ thật: mọi request tới decision kèm một lời gọi quyền sang identity.

### 4.5. Một database mỗi service, không join chéo

- Một máy PostgreSQL, 7 database, 7 tài khoản; `REVOKE CONNECT … FROM PUBLIC` nên tài khoản `contract`
  không nối được vào `payment`.
- Service Node lưu theo kiểu **collection JSON** trong một bảng chung `records(collection, id, version,
  ord, doc json)` và bảng `audit_log` (`postgres-store.ts:33-54`). decision dùng bảng quan hệ riêng.
- Đổi lại: đổi trường không cần migration, khớp CRUD chung; **không có khoá ngoại**, ràng buộc kiểm trong
  mã; một vài ràng buộc duy nhất làm bằng index (email, mã tổ chức, mã hợp đồng, một lệnh mỗi mốc).
- **Giới hạn hiệu năng đáng thật thà**: mỗi giao dịch lấy khoá advisory theo schema (mỗi service ghi
  **tuần tự**), đọc cả collection liên quan rồi so khác biệt. Đủ cho tải của bài toán; dữ liệu lớn thì
  phải chuyển collection nóng sang bảng quan hệ.
- Không join chéo → **chép dữ liệu có chủ đích**: gói hợp đồng mang tên hai bên, mốc, thành viên, bộ luật;
  execution giữ ảnh chụp, không bao giờ sửa theo contract.
- Khoá lạc quan: `UPDATE … WHERE version = cũ`; không khớp → `409 VERSION_CONFLICT`.

### 4.6. Lỗi theo RFC 9457

Mọi lỗi là `application/problem+json`:

```json
{ "type": "urn:problem:not-your-turn", "title": "Conflict", "status": 409,
  "detail": "NOT_YOUR_TURN", "code": "NOT_YOUR_TURN",
  "instance": "/api/v1/signing-sessions/…/steps/2/sign", "traceId": "…",
  "statusCode": 409, "message": "NOT_YOUR_TURN", "requestId": "…" }
```

`code` là mã máy đọc, web dịch sang tiếng Việt hay Anh; `errors[]` liệt kê **mọi** trường sai một lần.

| Mã HTTP | Nghĩa | Người dùng nên làm |
| --- | --- | --- |
| 400 | đầu vào sai hình dạng | sửa trường |
| 401 | chưa đăng nhập, token sai hay hết hạn | web tự refresh một lần |
| 403 | không có quyền | xin quyền |
| 404 | không có **hoặc ngoài phạm vi** (cố ý không phân biệt) | |
| 409 | xung đột trạng thái, phiên bản, trùng | tải lại |
| 413 / 415 | tệp quá lớn / sai loại | |
| 422 | đúng hình dạng nhưng sai luật nghiệp vụ | sửa nội dung |
| 429 | quá giới hạn, tài khoản tạm khoá | chờ |
| 502 / 503 / 504 | phụ thuộc lỗi / không tới được / quá giờ | thử lại sau |
| 202 | đã nhận, chưa biết kết quả (`PENDING_PROVIDER`) | chờ đối soát |

Bộ lọc chung còn ghi **thất bại** (4xx trừ 404, và 5xx) vào chuỗi nhật ký, gộp lỗi giống nhau trong
60 s để người lạ không làm phình nhật ký (`filters/all-exceptions.filter.ts`).

### 4.7. Chassis dùng chung

`packages/nest-common` (khoảng 6.300 dòng TypeScript, kể cả chú thích) đóng gói: khởi động giống nhau,
envelope, lỗi, DTO và pipe, CRUD chung `/resources` có lọc, nhập, xuất, quyền, token, repository có
chuỗi băm, outbox, bus, `ServiceClient`, circuit breaker, idempotency, tiền. Bản đồ:
`packages/nest-common/MODULES.md`.

Phân phối: mỗi repo service giữ một bản chassis, kéo về bằng `git merge upstream/base`; CI
`check-base-untouched` cấm sửa phần nền trong repo service. Đây **không** phải thư viện phát hành theo
phiên bản: các service có thể lệch phiên bản chassis cho tới khi đồng bộ.

`ServiceClient` (`service-client.ts`): timeout mặc định 3 s; chỉ thử lại lỗi **hạ tầng** với method
idempotent hoặc có `Idempotency-Key`, lùi 100 ms, 200 ms…; 4xx trả nguyên; đích 5xx → 502, không tới
được → 503, chậm → 504. Breaker mặc định 5 lỗi/10 s, mở 10 s, rồi cho một lượt thử (half-open).
`maxConcurrent` là bulkhead (`503 UPSTREAM_BUSY`). Nơi đang dùng trong nghiệp vụ: signing → contract
(2 s, thử lại 2) và signing → nhà ký (3 s, không thử lại, breaker 3 lỗi).

`Idempotency-Key` (`idempotency.ts:36`): khoá = băm(người gọi + method + route, key); lưu băm body.
Cùng khoá cùng body → trả lại kết quả cũ, header `Idempotent-Replayed: true`; khác body → `422
IDEMPOTENCY_KEY_REUSED`; đang chạy → `409 IDEMPOTENCY_IN_PROGRESS`; lỗi → nhả khoá; giữ 24 giờ.

### 4.8. Phân quyền theo vai trò, tổ chức và tách nhiệm vụ

- **9 vai trò**, **81 quyền** trong **13 nhóm** (`packages/contracts/permissions.json`).
- Mỗi cấp quyền có **phạm vi**: `all` (mọi tổ chức), `org` (tổ chức mình), `own` (bản ghi mình tạo hoặc
  là thành viên), `assigned` (bước được gán). `own` và `assigned` không bao hàm nhau.
- `maxScope` là trần cho mỗi vai trò; ma trận sai cấu trúc thì service **không khởi động**.
- `recordScopes` nói trường nào dùng để xét (`organizationId`, `createdBy`, `members`…).

| Lớp | Ở đâu | Chặn gì |
| --- | --- | --- |
| Web | `ROUTE_PERMISSIONS`, `RequireAuth`, `<Can>`, `withPermission` | chỉ để giao diện trung thực; không phải bảo mật |
| 1 gateway | kiểm token | người không đăng nhập |
| 2 guard | `JwtAuthGuard` + `RolesGuard` | vai trò không có quyền |
| 3 dữ liệu | `BaseService`, `canSee`, `partyOf`, lọc tổ chức | đúng quyền nhưng sai bản ghi |
| Database | tài khoản riêng, trigger chỉ ghi thêm | service đọc trộm, ứng dụng sửa lịch sử |

**Tách nhiệm vụ**: SoD-1 (`ADMIN_AUDITOR` xử lý ngoại lệ, `SYSTEM_ADMIN` quản trị tài khoản và cấu
hình, `AUDITOR` chỉ đọc; `ORG_ADMIN` chỉ mời được vai trò được cấp); SoD-2 (ngoại lệ hai người);
BR-A07 (không tự duyệt mốc mình thực hiện); BR-I01 (tự đăng ký chỉ tạo công ty mới).

### 4.9. Tiền là số nguyên đồng

- Lưu và truyền bằng **chuỗi số nguyên** `"480000000"` (`schemas/money-vnd.v1.json`), tính bằng
  `BigInt` (Node) hoặc `int`/`Fraction` (Python).
- Vì sao không `float`: `0.1 + 0.2 ≠ 0.3`; số lớn quá `2^53` mất chính xác khi qua JSON number.
- Vì sao không "triệu đồng" như dữ liệu mẫu: hoá đơn và lệnh chi tính bằng đồng; dữ liệu mẫu nhân
  1.000.000 lúc nạp.
- **Trần hai mức đang lệch**: engine từ chối hợp đồng hoặc mốc trên `MAX_CONTRACT_VND` = **100 tỷ**
  (`decision:app/config.py:15`, quyết định đã chốt), còn hằng chung của chassis là
  **1.000 tỷ** (`money.ts:12`) mà contract, execution, payment dùng. Hợp đồng 200 tỷ soạn và ký được
  nhưng engine sẽ trả `422 INVALID_FACTS`.

### 4.10. Engine quyết định

**Hợp đồng**: vào là trọn dữ kiện của một mốc; ra là quyết định, mã lý do, mã luật, số tiền, dữ kiện đã
tính, độ tin cậy, vết và các mã băm tái lập.

**Luật theo kiểu "khớp trước thắng"** (`decision:app/domain/rule_sets/standard.json`, 8 luật mẫu):

| Luật | Điều kiện | Quyết định, lý do |
| --- | --- | --- |
| B10 | có tranh chấp mở | HOLD `OPEN_DISPUTE` |
| B20 | có từ chối hợp lệ | REJECT `REJECTION_PRESENT` |
| B30 | chứng từ bắt buộc do bên sai thẩm quyền | HOLD `UNAUTHORIZED_EVENT` |
| B40 | thiếu chứng từ bắt buộc | HOLD `MISSING_REQUIRED_EVENT` |
| B50 | chưa đủ số phê duyệt | HOLD `APPROVAL_QUORUM_NOT_MET` |
| B60 | có phạt trễ và hoàn thành sau hạn + ân hạn | PENALTY `LATE_COMPLETION` |
| B70 | đủ mọi điều kiện | RELEASE `ALL_CONDITIONS_MET` |
| B80 | còn lại (ELSE) | HOLD `UNRESOLVED_CONDITION` |

Thứ tự là ngữ nghĩa: tranh chấp đứng trước phạt, nên đang tranh chấp thì không tính tiền.

**Công thức phạt**: `MIN(ngày trễ × tỷ lệ%/ngày × giá trị mốc, trần% × giá trị mốc)`; số trả =
`MAX(0, giá trị mốc − phạt)`.

Ví dụ 1: mốc 480.000.000, trễ 5 ngày sau ân hạn, 0,1%/ngày, trần 8%. Phạt =
`min(5 × 0,001 × 480.000.000 = 2.400.000; 38.400.000)` = 2.400.000; trả 477.600.000.

Ví dụ 2 (làm tròn): mốc 333.333.333, trễ 3 ngày, 0,05%/ngày. Phạt chính xác = 499.999,9995 → **HALF_UP
tới 1 đồng** = 500.000. Vết giữ phân số chính xác ở `trace.penalty.exact`.

**Số ngày trễ**: số ngày lịch sau `hạn + ân hạn`, không âm; mốc thời gian quy về `Asia/Ho_Chi_Minh`;
chuỗi không có múi giờ trong dữ liệu cũ được hiểu là giờ Việt Nam (`engine/schedule.py`).

**Các chốt an toàn** (`engine/pipeline.py`, `engine/rules.py`):

- `requiredCondition` không hợp lệ → **HOLD `CONDITION_INVALID`**, số tiền 0, bất kể luật nào khớp.
- Lỗi cấu trúc dữ liệu, luật lỗi khi tính → rơi về luật ELSE (HOLD).
- Luật trả tiền khớp nhưng có bất thường, hoặc không qua điều kiện an toàn → vẫn rơi về ELSE.
- Số tiền không qua kiểm (âm, vượt giá trị mốc, phạt vượt trần) → không trả.
- `maxPenaltyPct > 8` → cờ `legalWarning` (Điều 301 Luật Thương mại 2005). **Cảnh báo, không chặn** ở
  engine; chặn nằm ở contract lúc soạn.
- `confidence {score, factors}` chỉ để hiển thị, **không** đổi quyết định.

**Bộ luật có phiên bản**: `POST /rule-sets` tạo `DRAFT` (biên dịch và kiểm an toàn),
`POST /rule-sets/{id}/publish` công bố; bản đã công bố **bất biến**; mỗi quyết định ghi
`ruleSet {id, version, sha256}`, hồ sơ chính sách và băm bản build engine, nên chấm lại được. Ghi bộ
luật tạm dùng quyền `engine:datasets` (chưa có quyền riêng).

**Bằng chứng engine đúng** (đo lại ngày 03/12 trên bản `f4b4188`, từ bản sao trong thư mục tạm): 108 ca
của engine và golden đạt; trên dữ liệu mẫu 405 mốc, 2 bài golden đạt (20 mẫu có nhãn, đã quy đổi tiền
theo làm tròn đồng; bất biến đầu ra trên cả 405 mốc). Golden **không chạy trên CI** (thiếu
`DATAPACK_DIR`; Data Pack không commit). Chạy toàn bộ bộ test bằng môi trường cục bộ cũ bị lỗi nạp 6
tệp, nên số toàn bộ lấy từ CI: 211 đạt, 35 bỏ qua. Đừng suy rộng "đúng 100%" từ 20 mẫu.

## 5. Bản đồ mã

| Muốn tìm | Mở |
| --- | --- |
| Route nào về service nào, route công khai | `gateway/routes.json` |
| Logic gateway, rate limit, timeout | `gateway/src/gateway.ts` |
| Cả hệ chạy thế nào | `compose.yaml`, `infra/postgres-init.sql`, `infra/rabbitmq/definitions.json` |
| Đăng nhập, refresh, khoá, mời, đăng xuất | `identity:service/src/auth.ts` |
| Chính sách mật khẩu, sinh và băm bí mật | `identity:service/src/credentials.ts` |
| SSO | `identity:service/src/oauth.ts` |
| Ký và kiểm JWT, JWKS | `packages/nest-common/src/auth-token.ts` |
| Ma trận quyền, xét bản ghi | `packages/nest-common/src/permissions.ts`, `packages/contracts/permissions.json` |
| Sửa quyền lúc chạy | `packages/nest-common/src/permission-store.ts`, `permissions.controller.ts` |
| Giao dịch, chuỗi băm | `repository.ts`, `postgres-store.ts`, `audit-chain.ts` |
| Outbox, bus, DLQ | `outbox.ts`, `bus.ts` |
| Gọi service khác, breaker | `service-client.ts` |
| Idempotency | `idempotency.ts` |
| Lỗi, DTO | `problem.ts`, `filters/all-exceptions.filter.ts` |
| Phong bì, danh mục sự kiện | `events.ts`, `packages/contracts/events.json`, `schemas/event-envelope.v1.json` |
| Máy trạng thái hợp đồng | `contract:service/src/contracts/transitions.ts` |
| Tạo, sửa, chuyển trạng thái | `contract:service/src/contracts/contracts.service.ts` |
| Gói hợp đồng phần contract | `contract:service/src/contracts/package.ts` |
| Saga ký, bù trừ, đối soát | `signing:service/src/signing.service.ts` |
| Ký Ed25519, mã băm | `signing:service/src/crypto.ts`, `documents.service.ts` |
| Xác minh chứng từ | `signing:service/src/verifications.service.ts` |
| Nhập hợp đồng đã ký | `execution:service/src/executions/contract-imports.service.ts` |
| Chứng từ, phê duyệt, tranh chấp | `execution:service/src/executions/milestone-actions.service.ts` |
| Việc cần làm | `execution:service/src/executions/tasks.ts` |
| API chấm | `decision:app/routers/evaluations.py`, `app/domain/evaluation.py` |
| Gói dữ kiện | `decision:app/domain/facts.py` |
| Lưu quyết định, phát sự kiện | `decision:app/domain/persistence.py`, `storage.py`, `outbox.py` |
| Engine | `decision:engine/pipeline.py`, `rules.py`, `amounts.py`, `vnd.py`, `schedule.py` |
| Lệnh chi | `payment:service/src/payment-orders/` |
| Kiểm chuỗi, neo, thông báo, DLQ | `audit:service/src/audit-service.ts` |
| Web: phiên | `btl-frontend/src/shared/state/sessionSlice.ts`, `shared/auth/session.tsx`, `shared/api/platform.ts` |
| Web: quyền | `btl-frontend/src/shared/layout/navConfig.ts`, `shared/auth/Can.tsx`, `RequireAuth.tsx` |
| E2E, thí nghiệm lỗi, CI | `scripts/e2e.mjs`, `docs/thi-nghiem/run-experiments.mjs`, `.github/workflows/ci.yml` |

Cách học nhanh (khoảng 3 giờ): `gateway.ts` (một tệp) → `outbox.ts` + `bus.ts` → `transitions.ts` →
`signing.service.ts` hàm tạo phiên, `completeStep`, `activateSignedSession`, `reconcileOnce` →
`contract-imports.service.ts` → `pipeline.py` → `audit-chain.ts`.

## 6. Câu hỏi khi bảo vệ và gợi ý trả lời

Mỗi câu: trả lời ngắn · dẫn chứng · **bẫy**.

### 6.1. Kiến trúc

**C1. Tải nhỏ vậy sao microservices?**
Đúng, monolith đủ. Tách vì ranh giới rủi ro, phụ thuộc ngoài, engine phải thay được, trách nhiệm riêng;
trả giá bằng saga, outbox, idempotency. · `LUAN_CU_KIEN_TRUC.md` §1. · Bẫy: nói "để chịu tải, để scale".

**C2. Vì sao 6 service, không 3 hay 10?**
Mỗi service khác các service còn lại ở ít nhất 3 trong 6 tiêu chí; so 4 phương án theo số lời gọi chéo.
· §2.3, §2.4 ở trên. · Bẫy: quên identity và gateway ngoài con số 6; hoặc đọc số lời gọi thiết kế như số
đã đo.

**C3. Ranh giới nào yếu nhất?**
contract (đổi một mình 20%), giảm bằng gói hợp đồng có phiên bản; thêm khoảng trống ánh xạ giữa gói
hợp đồng và gói dữ kiện của engine. · §2.5. · Bẫy: bảo không có ranh giới yếu.

**C4. Gateway có chứa nghiệp vụ không?**
Không: không đọc body, không import mã service; chỉ định tuyến và chính sách. · `gateway/README.md`. ·
Bẫy: nói gateway "phân quyền"; nó chỉ kiểm token.

**C5. Sao tự viết gateway?**
Chính sách ít và giải thích được từng dòng; Kong/Traefik thêm hệ phải vận hành. · ADR 004. · Bẫy: chê
Kong là không tốt.

**C6. Vì sao decision viết Python?**
Engine đã có bằng Python; đặt sau hợp đồng API thì ngôn ngữ không quan trọng. Giá: không dùng chassis,
phải tự làm outbox, kiểm quyền; hiện chưa ghi chuỗi nhật ký. · `decision:service/SERVICE.md`. · Bẫy:
khoe "đa ngôn ngữ" mà quên giá.

**C7. Đồ thị gọi đồng bộ có vòng không?**
Theo thiết kế không: contract không gọi ai, signing → contract, execution → decision, payment →
execution, decision. Theo mã còn có decision → identity (lấy quyền), cũng không tạo vòng. ·
`LUAN_CU_KIEN_TRUC.md` §5; `decision:app/auth.py`. · Bẫy: khẳng định "decision không gọi ai".

### 6.2. Dữ liệu

**C8. Mỗi service một database thật không?**
Một máy PostgreSQL, 7 database, 7 tài khoản, thu quyền kết nối chéo. · `infra/postgres-init.sql`. · Bẫy:
nói 7 máy chủ; hoặc "mỗi service một schema" mà không nhắc database riêng.

**C9. Service A cần dữ liệu của B thì sao?**
Gọi API hoặc nhận sự kiện mang ảnh chụp. execution nhận gói đã ký. · §4.5. · Bẫy: "join qua view".

**C10. Hợp đồng lưu hai nơi, không phải trùng lặp à?**
Hai khái niệm: bản thương lượng (sửa được) và cam kết đã ký (bất biến, kèm mã băm). · §2.6. · Bẫy: nói
"đồng bộ hai chiều"; chỉ có một chiều, một lần.

**C11. Sao lưu JSON chứ không bảng quan hệ?**
Khớp định nghĩa tài nguyên và CRUD chung, đổi trường không migration; đổi lại không khoá ngoại, ghi tuần
tự theo schema. decision dùng bảng quan hệ. · `postgres-store.ts`. · Bẫy: giấu giới hạn hiệu năng.

**C12. Hai người sửa cùng lúc?**
Khoá lạc quan theo `version`, người sau nhận `409 VERSION_CONFLICT`. · `postgres-store.ts` `apply`. ·
Bẫy: nói "khoá bản ghi" (pessimistic).

**C13. Sao không dùng số thực cho tiền?**
Sai số nhị phân và mất chính xác trên số lớn; dùng chuỗi số nguyên đồng, `BigInt`. · §4.9. · Bẫy: nói
đã thống nhất trần 100 tỷ ở mọi nơi (chưa).

### 6.3. Nhất quán và độ tin cậy

**C14. Không có giao dịch phân tán thì đảm bảo nhất quán thế nào?**
Giao dịch cục bộ + outbox + consumer idempotent + saga có bù trừ + PENDING và đối soát. · §4.2, §4.3. ·
Bẫy: nói "nhất quán mạnh".

**C15. Ghi database xong rồi chết trước khi gửi sự kiện?**
Không thể mất: sự kiện đã nằm trong outbox cùng giao dịch. · `outbox.ts`. · Bẫy: "gửi lại thủ công".

**C16. Sự kiện đến hai lần?**
`processed-messages` theo `event.id`, thêm chốt nghiệp vụ trong handler. · `bus.ts:399`. · Bẫy: hứa
"đúng một lần". Đúng là "ít nhất một lần + idempotent".

**C17. Tin hỏng làm tắc hàng đợi?**
Thử 3 lần rồi sang `<queue>.dlq`; audit xem và phát lại đúng queue gốc. · `bus.ts`, `GET /dlq`. · Bẫy:
quên rằng phát lại **không** đi qua exchange chung.

**C18. Chữ ký cuối xong mà execution sập?**
Tin nằm trong queue bền, nhập khi sống lại; nhập lại là idempotent. · §3.3. · Bẫy: trên broker mới mà
execution chưa từng chạy thì queue chưa có (§4.2).

**C19. Mở phiên ký lỗi giữa chừng?**
Bù trừ ngược: bỏ đóng băng, `UNLOCK`; chưa làm được thì PENDING và job thử lại, sống qua khởi động lại.
· `compensateSigning`. · Bẫy: nói "luôn không kẹt". Còn cửa sổ khi mất câu trả lời `LOCK`/`ACTIVATE`
(§3.3).

**C20. Chi trùng được không?**
Thiết kế ba chốt: `Idempotency-Key`, một lệnh mỗi mốc trong giao dịch, index duy nhất; không biết kết quả
thì PENDING. Hiện payment chưa gửi ngân hàng. · §3.5. · Bẫy: mô tả S4 như đã chạy.

**C21. decision sập thì nộp chứng từ có được không?**
Hiện được, vì execution chưa gọi decision. Thiết kế S3: vẫn 201, `PENDING_EVALUATION`, chấm lại. · §3.4.
· Bẫy: nói F1 đã chứng minh điều này. F1 đã chạy là **503/504 ở gateway khi tắt payment**.

**C22. Circuit breaker đặt ở đâu, để làm gì?**
Thư viện trong chassis; đang áp ở signing → nhà ký (3 lỗi/10 s, mở 10 s); ngân hàng sẽ áp. Chặn dồn kết
nối vào phụ thuộc đang chết. · `service-client.ts`. · Bẫy: nói đặt ở mọi lời gọi; cố ý không.

### 6.4. Bảo mật

**C23. Token bị lộ thì sao? Đăng xuất có hết hiệu lực không?**
Access 15 phút. identity (và decision, vì hỏi identity) chặn ngay sau đăng xuất; gateway và service Node
tới khi hết hạn. · §3.1. · Bẫy: "đăng xuất là hết ngay mọi nơi".

**C24. Refresh token bị đánh cắp?**
Xoay vòng; token đã dùng gửi lại thì thu hồi cả họ. · `auth.ts:289`. · Bẫy: nghĩ phát hiện được ngay lúc
bị chép; chỉ phát hiện khi **dùng lại**.

**C25. Token để trong localStorage có an toàn?**
Access token ở `localStorage`, XSS đọc được, bù bằng hạn 15 phút; refresh ở cookie HttpOnly, SameSite
Strict. Tốt hơn: giữ access token trong bộ nhớ. · `platform.ts`. · Bẫy: nói "không đọc được".

**C26. Chống dò mật khẩu?**
bcrypt, khoá 5 lần/15 phút, giới hạn theo địa chỉ, hash giả cho email lạ, quên mật khẩu luôn 202. Điểm
yếu: giới hạn theo địa chỉ né được bằng `X-Forwarded-For`. · §4.1. · Bẫy: giấu điểm yếu.

**C27. Ẩn nút trên web là đủ chưa?**
Không; API kiểm lại ở ba lớp. · §4.8. · Bẫy: coi route guard là bảo mật.

**C28. Service gọi service xác thực bằng gì?**
Hiện chuyển tiếp token người dùng; **chưa có danh tính service**, nên job thử lại phụ thuộc token còn hạn
và execution chưa gọi được decision. · §3.3, §3.4. · Bẫy: bịa ra mTLS.

**C29. Chữ ký có giá trị pháp lý không?**
Đây là chữ ký điện tử mô phỏng; muốn tương đương chữ ký tay phải qua tổ chức được cấp phép. ·
`DINH_VI_SAN_PHAM.md` P4. · Bẫy: gọi là "chữ ký số".

**C30. Nhật ký chuỗi băm chống được gì, không chống được gì?**
Chống sửa, xoá, chèn lặng lẽ; không chống người viết lại cả chuỗi nếu neo nằm cùng chỗ. · §3.7. · Bẫy:
gọi là blockchain.

### 6.5. Vận hành và kiểm thử

**C31. Chạy cả hệ thế nào?**
Các repo đặt cạnh nhau, `docker compose up --build --wait`, chỉ cổng 3000. · `HE_THONG.md` §6. · Bẫy:
quên cần đủ 7 repo service cạnh repo cha.

**C32. CI kiểm gì?**
`verify` (kiểm phần nền, tài liệu, typecheck, lint, format, test với PostgreSQL thật, smoke), `image`
(build và chạy production), `stack` (compose, Newman, outbox, DLQ, E2E 10 bước, F1–F4). Chỉ `verify` là
check bắt buộc của nhánh. · `.github/workflows/ci.yml`. · Bẫy: nói `stack` chặn merge.

**C33. Test bao nhiêu?**
Xem Phụ lục B. · Bẫy: cộng 83 test chassis 7 lần; đó là cùng một bộ chạy ở mỗi repo.

**C34. Lần vết một lỗi qua nhiều service?**
`x-request-id` từ gateway, có trong log, lỗi và nhật ký. Chưa có tracing phân tán, log tập trung. ·
`bootstrap.ts`. · Bẫy: nói có Grafana.

**C35. Sao không Kubernetes, Kafka, Redis?**
Không có nhu cầu ở quy mô này; mỗi thứ thêm một hệ phải vận hành. · `LUAN_CU_KIEN_TRUC.md` §9. · Bẫy:
chê công nghệ.

**C36. Khoá ký đổi thế nào?**
`kid` trong header, bên kiểm tải lại JWKS khi gặp `kid` lạ (tối đa 30 s một lần). identity chỉ công bố
**một** khoá: sau khi đổi, identity và mọi bên mới khởi động lại từ chối token cũ; bên còn chạy vẫn giữ
khoá cũ trong bộ nhớ nên vẫn nhận tới khi token hết hạn (khoá bị lộ thì phải khởi động lại bên kiểm).
Muốn êm cần công bố hai khoá và gỡ khoá cũ. · `auth-token.ts` (`publicJwks`, `verifyKeys`) (SUY TỪ MÃ).
· Bẫy: nói xoay khoá không gián đoạn.

**C42. Thí nghiệm lỗi của nhóm đã đủ đề chưa?**
Đề cần ít nhất hai tình huống tắt hoặc làm chậm service **kèm số liệu trước và sau khi xử lý**. F1, F4
hiện chỉ đo khi cơ chế đang bật, nên còn thiếu phần "trước". · `docs/de-bai/` (yêu cầu 8),
`docs/thi-nghiem/README.md`. · Bẫy: trình F1–F4 như đã so trước và sau.

**C43. Nhóm có dùng AI không?**
Đề cho phép nhưng bắt buộc khai trong báo cáo, và mỗi người phải giải thích được phần mình. Trả lời đúng
như bản khai của nhóm, rồi chứng minh bằng việc đi qua mã (§5). · Bẫy: chối, hoặc không giải thích được
một quyết định thiết kế trong phần mang tên mình.

### 6.6. So với monolith và hạn chế

**C37. Được gì so với bản một khối?**
Đổi engine, ngân hàng, nhà ký chỉ triển khai một service; lỗi một phần không kéo cả hệ; quyền dữ liệu
tách. · `LUAN_CU_KIEN_TRUC.md` §2.3, §2.4. · Bẫy: coi kịch bản trong bảng là kết quả đo.

**C38. Mất gì?**
Giao dịch xuyên vùng, join, đơn giản vận hành, kiểm lỗi ghép sớm. · §2.7.

**C39. Phần nào chưa xong?**
Nối execution–decision, payment–execution–decision–ngân hàng, danh tính service, ngoại lệ, phụ lục,
thanh lý, nhiều màn web quyết định, đo hiệu năng backend, thí nghiệm S1/S3/S4. · `TV1-microservices.md`
chương 7. · Bẫy: nói "gần xong".

**C40. Nếu làm lại, đổi gì?**
Chốt hợp đồng giữa service và ca kiểm hợp đồng chạy với **service thật** sớm hơn (mock lệch thật đã gây
lỗi); làm danh tính service ngay từ đầu; nối một lát dọc đầu–cuối trước khi mở rộng từng service. · §3.3,
`E2E_KET_QUA.md`. · Bẫy: trả lời chung chung.

**C41. Ai làm phần nào, đóng góp thế nào?**
Theo git, có khử trùng commit dùng chung; nêu rõ giới hạn của số đo. · `DONG_GOP.md`. · Bẫy: dùng con số
80,7% commit mà không nói nó đếm lặp phần nền.

## 7. Thuật ngữ

| Từ | Nghĩa trong dự án |
| --- | --- |
| Mốc (milestone) | một đợt thanh toán của hợp đồng, có điều kiện riêng |
| Gói hợp đồng v1 | `SCW_CONTRACT_PACKAGE_V1`, ảnh chụp đã ký gửi sang execution |
| Gói dữ kiện | `SCW_MILESTONE_FACTS_V1`, đầu vào của engine |
| Quyết định | `RELEASE` trả đủ, `PENALTY` trả trừ phạt, `HOLD` giữ, `REJECT` từ chối |
| Bộ luật | tập luật có id, version, sha256; đã công bố thì bất biến |
| Hồ sơ WORKFLOW | hồ sơ chính sách engine dùng cho sản phẩm (khác hồ sơ bài dự thi) |
| Chassis | thư viện nền `@sc/nest-common` |
| Envelope | khung trả lời `{success, data, requestId}`; hoặc phong bì sự kiện v1 |
| Outbox | bảng sự kiện ghi cùng giao dịch với dữ liệu |
| Relay | tiến trình đẩy outbox lên broker |
| Exchange / queue | nơi nhận tin của RabbitMQ / hàng giữ tin cho một consumer |
| DLQ | hàng đợi chứa tin xử lý hỏng |
| Idempotent | làm lại nhiều lần kết quả như một lần |
| `Idempotency-Key` | header định danh một yêu cầu không được thực hiện hai lần |
| Saga | chuỗi giao dịch cục bộ có bù trừ |
| Bù trừ (compensation) | giao dịch hoàn tác về mặt nghiệp vụ |
| PENDING | đã gửi, chưa biết kết quả; có job đối soát |
| Đối soát | hỏi lại bên ngoài để biết kết quả thật |
| Circuit breaker | ngắt gọi sau nhiều lỗi, thử lại sau một lúc |
| Bulkhead | giới hạn số lời gọi đồng thời |
| JWKS | danh sách khoá công khai để kiểm JWT |
| `kid` | mã khoá trong header JWT |
| `tokenVersion` | số tăng khi đăng xuất, đổi mật khẩu để vô hiệu token cũ |
| Xoay vòng refresh | mỗi lần dùng refresh token thì đổi token mới |
| RBAC | phân quyền theo vai trò |
| Phạm vi `all/org/own/assigned` | giới hạn bản ghi của một quyền |
| SoD | tách nhiệm vụ: một người không tự làm tự duyệt |
| Khoá lạc quan | ghi kèm `version`, lệch thì từ chối |
| Chuỗi băm | mỗi mục nhật ký chứa băm mục trước |
| Neo | mã băm đầu chuỗi lưu lại để đối chiếu |
| RFC 9457 | chuẩn định dạng lỗi `problem+json` |
| Niêm phong | đánh dấu văn bản đã đủ chữ ký, không đổi nữa |

## 8. Tự kiểm

Trả lời không nhìn tài liệu; vấp câu nào thì đọc lại mục trong ngoặc.

1. Kể 7 service backend, dữ liệu mỗi cái sở hữu (§1.2).
2. Vì sao không lấy hiệu năng làm lý do tách? Kể đủ 5 lý do thật (§2.2).
3. Sáu tiêu chí chia; contract yếu ở đâu (§2.3, §2.5).
4. Vẽ lại luồng đăng nhập, ghi rõ mỗi lớp trả mã lỗi nào (§3.1).
5. Token chứa gì, ai ký, ai kiểm, khi nào gọi JWKS (§3.1).
6. Refresh token bị chép: chuyện gì xảy ra, theo thứ tự (§3.1).
7. Máy trạng thái hợp đồng; ai được làm action nào (§3.2).
8. Saga S1: các bước, ghi gì trước khi gọi contract, bù trừ gì (§3.3).
9. Hai cửa sổ lỗi quanh `LOCK` và `ACTIVATE`; cách sửa (§3.3).
10. Vì sao execution chưa gọi decision: ba vướng mắc (§3.4).
11. Ba chốt chống chi trùng; phần nào đã có (§3.5).
12. Bảy điểm chết quanh outbox và hậu quả từng điểm (§4.2).
13. "Ít nhất một lần" khác "đúng một lần" thế nào; ba chỗ khử trùng (§4.2).
14. Chuỗi băm phát hiện được loại sửa nào, loại nào không (§3.7).
15. Đổi một ô quyền: dữ liệu đi qua đâu, bao lâu tới service khác (§3.8).
16. Khi nào chọn đồng bộ, khi nào hàng đợi; hai ví dụ mỗi loại (§4.4).
17. 502, 503, 504, 202 khác nhau thế nào (§4.6).
18. Tính phạt cho mốc 250.000.000, trễ 12 ngày, 0,1%/ngày, trần 8% (§4.10; đáp số 3.000.000).
19. `CONDITION_INVALID`, `legalWarning`, `confidence` ảnh hưởng gì tới tiền (§4.10).
20. Ba hạn chế bảo mật lớn nhất và cách sửa (§4.1, §3.1, C28).
21. Số nào trong báo cáo đo trên CI, số nào đo tay, số nào là ước lượng (Phụ lục B).

## Phụ lục A. Chỗ tài liệu lệch mã

Kiểm ngày 03/12/2026. Cột "Mức": **cao** ảnh hưởng câu trả lời bảo vệ hoặc đúng sai nghiệp vụ.

| # | Tài liệu nói | Mã thực tế | Mức |
| --- | --- | --- | --- |
| L1 | `PHAN_TICH_THIET_KE.md` §8 S3, `LUAN_CU_KIEN_TRUC.md` L4: execution gọi `POST /evaluations`, job chấm lại 10 s | execution không gọi decision, không có job | cao |
| L2 | `PHAN_TICH_THIET_KE.md` §6, §8 S4: duyệt lệnh, gửi ngân hàng, `saga-log` | payment chỉ có tạo (luôn 503) và đọc | cao |
| L3 | `PHAN_TICH_THIET_KE.md` §9 đặt F1–F4 là decision sập / ngân hàng chậm / lỗi S1 / execution tắt khi ký; `LUAN_CU_KIEN_TRUC.md` §2.4 dẫn theo nhãn này | `docs/thi-nghiem/` dùng **cùng nhãn** cho 503/504 gateway, rate limit, breaker thư viện, outbox khi audit sập | cao |
| L4 | `HE_THONG.md` §3, `LUAN_CU_KIEN_TRUC.md` §5: service khác không gọi identity; decision không gọi ai | decision gọi `GET /permissions/effective` mỗi request, lỗi thì 503 | cao |
| L5 | `signing:service/SERVICE.md`: lỗi hạ tầng khi kích hoạt được thử lại | contract thật không idempotent với `LOCK`/`ACTIVATE`; mock thì có (SUY TỪ MÃ) | cao |
| L6 | Quyết định "trần kỹ thuật 100 tỷ" | decision 100 tỷ; chassis và contract, payment, execution 1.000 tỷ | cao |
| L7 | Quyết định múi giờ `Asia/Ho_Chi_Minh` | execution kiểm ngày hoá đơn theo UTC | vừa |
| L8 | `PHAN_TICH_THIET_KE.md` BR-B06, §3; `DINH_VI_SAN_PHAM.md` D4: làm tròn 0,01 triệu, đang chờ quyết định | engine làm tròn HALF_UP tới 1 đồng | vừa |
| L9 | `events.json`: `contract.*`, `signing.step_ready`, `contract.activated`, `evidence.verified/rejected` mang `recipientIds` | mã không gửi; chỉ `dispute.*` gửi nên chỉ có thông báo tranh chấp | vừa |
| L10 | `events.json` ghi `planned` cho `evidence.submitted`, `approval.recorded`, `dispute.*`, `decision.made`, `rule_set.published`, `payment.order_created` | đã có mã phát (payment chỉ phát khi có nguồn mốc) | thấp |
| L11 | `HE_THONG.md` §4.2: execution nhận `evidence.*`, `decision.made`, `payment.*`, `rule_set.published` | chỉ nhận `contract.activated` (và quyền) | vừa |
| L12 | `LUAN_CU_KIEN_TRUC.md` L7: audit đối chiếu đầu chuỗi của từng service | audit kiểm bản sao nó nhận và neo của nó | vừa |
| L13 | Mọi thao tác vào nhật ký chuỗi băm | decision không ghi mục nhật ký | vừa |
| L14 | `PHAN_TICH_THIET_KE.md` §7: consumer thử lại lùi dần; outbox 2 s; signing → nhà ký thử lại 2 | thử lại ngay; 1 s; không thử lại | thấp |
| L15 | `HE_THONG.md` §1, `PHAN_TICH_THIET_KE.md` §3, §10: contract…audit "chưa có nghiệp vụ"; MS-R6, MS-B3 "chưa" | đã có nghiệp vụ như §1.2 | vừa |
| L16 | `HE_THONG.md`: identity 18 endpoint, 34 test; gateway 5 test. `LUAN_CU_KIEN_TRUC.md` §4: gateway khoảng 250 dòng | identity 21 route trong mã service (chưa kể chassis), 43 test; gateway 6 test, 278 dòng | thấp |
| L17 | `execution:service/openapi.yaml` có API ngoại lệ | chỉ có ở mock | vừa |
| L18 | `E2E_KET_QUA.md` §2.3: gói hợp đồng thiếu tên và bộ luật, signing bù | đã sửa ở contract#17 và signing; tệp chưa cập nhật | thấp |
| L19 | `BAO_CAO_VA_BAO_VE.md` §4: chương 2 là 8 trang | các mục con cộng lại 10 trang | thấp |
| L20 | `DONG_GOP.md` bản commit trước: 0 repository, 0 commit | đã chạy lại và cập nhật | thấp |
| L21 | Yêu cầu đề: thí nghiệm lỗi có số liệu trước và sau | F1–F4 chỉ có số khi cơ chế đang bật | cao |

## Phụ lục B. Số liệu đã kiểm

Lấy ngày 03/12/2026 (giờ Việt Nam).

| Số liệu | Giá trị | Nguồn |
| --- | --- | --- |
| Test chassis | 83: 82 đạt, 1 bỏ qua (chạy ở mỗi repo Node, **không cộng dồn**) | log CI các run dưới |
| Test gateway; khuôn service | 6; 1 | CI repo cha `46880046139` |
| Test identity | 43/43 | CI `46638201673` |
| Test contract | 107/107 | CI `46925614499` |
| Test signing | 29/29 | CI `46639728998` |
| Test execution | 22/22 | CI `46810088215` |
| Test payment | 108/108 | CI `46639796918` |
| Test audit | 6/6 | CI `46640838008` |
| Test decision | 211 đạt, 35 bỏ qua | CI `46933437819` |
| Test web | 73 tệp, 445/445 | CI web `46879154346` |
| Độ phủ web | dòng 87,82%; câu lệnh 86,72%; nhánh 78,58%; hàm 92,19% | như trên |
| Độ phủ backend | chưa đo | CI không bật coverage |
| Newman | 72 request, 127 assertion, 0 lỗi | CI repo cha `46880046139` (02/12) |
| E2E | 10/10 | như trên |
| F1 | 503 khi tắt payment 9,16 ms; 503 không kết nối được 8,31 ms; 504 303,12 ms (timeout 300 ms) | như trên |
| F2 | 600 request đạt trong 1.578,98 ms, lượt 601 bị 429; đăng nhập lượt 31 bị 429 | như trên |
| F3 | mở sau 3 lỗi; fail-fast 0,05 ms; half-open rồi closed | như trên |
| F4 | 100/100 mục, mất 0, DLQ 0; 100 lượt đăng nhập 29.751,92 ms; audit lên lại 1.760,2 ms; xả 3.288,93 ms | như trên |
| Sự kiện trên bus trong CI | 140, có 11 `LOGIN` từ identity | như trên |
| Kết quả đã commit `docs/thi-nghiem/results.json` | của run cũ `46381265797` (30/11, commit `edb6f75`) | tệp đó |
| Quyền | 9 vai trò, 13 nhóm, 81 quyền | `permissions.json` |
| Sự kiện trong danh mục | 19 loại | `events.json` |
| Dữ liệu mẫu | 100 hợp đồng, 405 mốc, 1.134 sự kiện, 65 bên, 128 luật | đếm 5 tệp CSV |
| Engine trên dữ liệu mẫu (chính sách mặc định) | 348 RELEASE, 36 HOLD, 15 PENALTY, 6 REJECT; 51 mốc có `legalWarning` | chạy tay từ bản sao `f4b4188` trong thư mục tạm, không lưu tệp kết quả trong repo |
| Dòng mã nguồn (đếm cả dòng trống, chú thích) | chassis 6.308; gateway 278; identity 2.488; contract 2.707; signing 3.629 (gồm simulator); execution 2.509 (gồm mock); decision 4.368 (`app` + `engine`); payment 617; audit 642; web 42.732 | `wc -l` trên bản chụp |
