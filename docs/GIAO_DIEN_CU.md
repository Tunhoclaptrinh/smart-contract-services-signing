# Chuyển giao diện CodeCash sang bản BTL: yêu cầu cho từng thành viên

Mục đích: bản BTL hiện chỉ có 7 trong 18 màn của CodeCash cũ và các màn có rồi bị viết lại nên trông
nghèo và khác. Mỗi người chuyển đúng các màn của mình, GIỮ giao diện và bố cục cũ, chỉ đổi phần gọi
API và tiền. Hạn chót chung: 5/12 để còn tuần cuối sửa lỗi, đo, viết báo cáo (nộp 8/12).

## 0. Luật chung (đọc trước, dán vào mọi prompt giao cho agent)

**LUẬT SỐ MỘT (khắt khe): tái dùng giao diện CodeCash cũ tối đa.** Chép nguyên màn (bố cục, thành phần,
CSS module, mọi cột, tab, bộ lọc, biểu đồ, panel) rồi chỉ đổi lời gọi API, tiền, quyền, chữ, tên dự
án. Cấm thiết kế lại, đơn giản hoá, thay thành phần cũ bằng bản tự viết, hay bỏ phần giao diện vì
backend chưa có dữ liệu (giữ giao diện, hiện trạng thái rỗng). Mỗi PR chuyển màn phải kèm: bảng đối
chiếu tệp cũ → mới, danh sách chức năng đã giữ, ảnh chụp cạnh nhau cũ và mới, kịch bản bấm test, kết
quả `git diff --no-index --stat`. Thiếu một thứ thì PR bị trả. Văn bản đầy đủ: `btl-frontend/CLAUDE.md`
mục 4a (AI đọc qua `AGENTS.md`), mẫu PR `.github/pull_request_template.md`.

- Mã cũ ở `../codecash/apps/web/src/` CHỈ ĐỌC. Không sửa, không commit ở đó.
- Đọc trước: `btl-frontend/CLAUDE.md`, `docs/DOI_CHIEU_CODECASH.md` (bảng màn, chủ, service),
  `docs/QUY_TRINH_NHANH.md`.
- Cách chuyển một màn (đây là điểm khác so với lần trước, đừng viết lại từ đầu):
  1. Chép nguyên màn cũ và cả `*.module.css`, `components/*`, `*.test.tsx` cạnh nó sang
     `src/features/<tính-năng>/` cùng tên tệp. Chạy thử xem giống bản cũ chưa.
  2. Chỉ đổi: lời gọi API (`@/shared/api/domain`, `workflow` kiểu cũ) thành hàm trong
     `src/features/<tính-năng>/api.ts` theo `openapi.yaml` của service; tiền; tên "CodeCash";
     phần cần đúng hợp đồng API.
  3. Tiền: số đồng nguyên dạng chuỗi (`valueVnd`, `plannedVnd`), hiển thị bằng `<Money>` và
     `<MoneyInput>` (`src/shared/ui`), cộng trừ bằng `packages/contracts/src/money.ts`. Cấm `Number`
     và `parseFloat` cho tiền; bản cũ hiện "41,085.90 million" thì mới hiện đồng đầy đủ hoặc rút gọn
     có tooltip.
  4. Quyền và lỗi: màn bọc `withPermission` hoặc `<Can>`, mã lỗi RFC 9457 dịch qua i18n, không
     hiện chuỗi thô.
  5. Giữ quy ước tiêu đề: breadcrumb là tiêu đề, không phụ đề; ghi chú dùng Alert info; tab trong
     DataTable. Danh sách theo mẫu SkuMappingTable của UniFlow. KHÔNG sửa `packages/ui`.
  6. Đăng ký route trong `src/router.tsx` và `src/shared/layout/navConfig.ts` (nhãn menu riêng, không
     trùng nhãn với mục khác), thêm quyền trong `ROUTE_PERMISSIONS`.
- Mỗi màn: ít nhất 3 test (hiển thị, một thao tác chính, một lỗi/quyền) dùng `renderWithApp` và MSW;
  `pnpm typecheck && pnpm lint && pnpm test` xanh; không giảm độ phủ dưới 65%.
- Kiểm bằng mắt: chạy backend (`RABBITMQ_UI_PORT=25680 docker compose up -d` trong `btl-backend`) và web
  (`pnpm dev`), đăng nhập demo (`Passw0rd!`), mở màn ở 1280 px và 390 px. Chụp ảnh gắn vào PR.
- BẮT BUỘC cho mọi tính năng hoặc cải thiện mới (màn mới, nút mới, luồng mới, sửa hành vi): có
  **kịch bản bấm test** và **ảnh chụp tự động**. PR thiếu hai thứ này thì chưa được duyệt.
  1. Kịch bản bấm test: tệp `docs/kich-ban/<màn-hoặc-tính-năng>.md`, đồng thời dán vào mô tả PR. Mỗi
     kịch bản gồm: tài khoản dùng (ví dụ `owner@novaan.vn`, mật khẩu `Passw0rd!`), dữ liệu cần có (hợp
     đồng tạo mới hay mã hợp đồng cụ thể, lệnh seed), các bước đánh số theo thao tác của người dùng
     ("1. Vào /contracts, bấm 'Soạn hợp đồng'..."), kết quả mong đợi sau MỖI bước, và ít nhất một
     đường lỗi hoặc đường bị chặn quyền (đăng nhập tài khoản khác, nhập sai, dịch vụ tắt). Viết sao
     cho người khác làm theo mà không cần hỏi.
  2. Ảnh chụp tự động: mỗi tính năng thêm route của mình vào danh sách `routes` trong
     `src/features/quality/mobile-layout.mjs` (kèm dữ liệu giả cho API stub của tệp đó nếu màn cần),
     để `pnpm build && pnpm test:mobile` tự chụp ảnh 390 px vào `docs/bao-cao/anh-giao-dien/` và kiểm
     không tràn ngang (chạy trên API giả, không cần backend). Chạy lệnh đó trước khi mở PR.
  3. Ảnh 1280 px và 390 px, và chạy kịch bản bằng lệnh: `pnpm screenshots` (mọi route trong
     `docs/kich-ban/routes.json`) hoặc `pnpm screenshots --scenario docs/kich-ban/<tên>.scenario.json`
     (các bước goto, click, type, press, waitFor, expectText, expectNoText, screenshot; bước hỏng thì
     lệnh thoát mã 1 và lưu ảnh FAIL). Cần backend và `pnpm dev` đang chạy. Cách viết kịch bản:
     `docs/kich-ban/README.md`. Ảnh vào `docs/kich-ban/anh/`, commit cùng PR. Ví dụ có sẵn:
     `docs/kich-ban/contracts-list.scenario.json`, `nav-labels.scenario.json`.
  4. Kịch bản phải chạy được thật trên stack local trước khi mở PR; người duyệt chạy lại đúng các bước
     đó. Báo cáo cuối kỳ (LTWNC LT-05, LT-09) sẽ dùng chính các kịch bản và ảnh này làm bằng chứng.
- Git: nhánh `feat/<màn>` từ `main`; mở PR vào `main`; commit Conventional Commits tiếng Anh; không
  commit `.env*`, `dist`, `node_modules`; mô tả PR điền đủ (tóm tắt, ảnh, cách kiểm). Không merge PR của
  mình. Sửa CHANGELOG cùng commit.
- Hợp đồng demo: dùng hợp đồng tạo MỚI sau 1/12 (hợp đồng cũ thiếu tên bên sẽ báo
  `PARTY_NAME_UNAVAILABLE` khi ký). Dữ liệu mẫu: `node scripts/seed-demo.mjs` và
  `node scripts/seed-datapack.mjs <01_data>` trong `btl-backend`.
- Nếu API cần cho màn chưa có hoặc sai, KHÔNG tự chế: ghi vào mô tả PR, báo TV1.

## 1. TV6 (audit, notifications, dashboard)

Màn: Tổng quan (ưu tiên số 1 của cả nhóm), Toàn vẹn, Ngoại lệ, Hướng dẫn.

1. **Tổng quan `/dashboard`** (nguồn `features/dashboard/`: `DashboardPage`, `WelcomeBanner`,
   `charts`, `DueCalendar`, `viz.module.css`, `charts.test.tsx`). Đặt làm trang đầu thay `/home`
   (giữ `/home` chuyển hướng về `/dashboard`). Gồm: banner chào có số việc cần làm; thẻ "Việc của bạn"
   và "Thông báo" (có hạn chót, nút Làm ngay / Xem); 6 ô số liệu; thanh tỷ lệ giá trị hợp đồng; biểu đồ
   cột giá trị theo tháng đến hạn; lịch đến hạn. Nguồn dữ liệu có sẵn: `GET /tasks`, `GET /executions`
   (và `/executions/{contractId}` cho mốc), `GET /notifications`, `GET /audit/overview`. Chưa có API
   tổng hợp: tính ở web từ các danh sách trên (phân trang hết, tối đa vài trăm bản ghi), có chỗ ghi
   rõ "ước tính từ N hợp đồng". Ô "chờ chi", "tạm giữ", "phạt trễ" lấy từ trạng thái mốc nếu có,
   chưa có thì ẩn ô chứ không điền số giả. Biểu đồ dùng dữ liệu mốc thật.
2. **Toàn vẹn `/integrity`** (nguồn `features/audit/pages/IntegrityPage.tsx`, `AnchorPanel`): dùng
   `GET /audit/verify` (kiểm chuỗi băm từng nguồn) và `GET /audit/anchors`. Nút "Kiểm lại", trạng
   thái từng chuỗi, hiện `unsealed`.
3. **Ngoại lệ `/exceptions`** (nguồn `ExceptionQueuePage.tsx`): hàng đợi ngoại lệ của execution;
   chưa có API thì làm khung có trạng thái rỗng rõ ràng và báo TV1/TV4 (đề nghị `GET /exceptions` trong
   execution), không giả dữ liệu.
4. **Hướng dẫn `/guide/:topic?`** (nguồn `guide/`, ảnh ở `public/guide/images`): cắt ngắn theo bản
   BTL, bỏ phần Data Pack của ban tổ chức.
5. Thông báo: giữ ngăn kéo hiện có, thêm mô tả theo từng loại sự kiện (`contract.review_requested`,
   `contract.agreed`, `signing.*`, `evidence.submitted`, `approval.recorded`...).

## 2. TV3 (signing): luồng ký, quan trọng nhất để demo trọn luồng

Backend ký đã chạy 10/10 (E2E): `GET /signing-sessions/contracts/{id}/setup`, `POST
.../document`, `POST /signing-sessions`, `GET /signing-sessions/{id}`, `POST
/signing-sessions/{id}/steps/{n}/challenge | sign | reject`, `POST /signing-sessions/{id}/correct`,
`GET/PUT /documents/{id}/signature-positions`, `GET /verifications`, `GET /public/verify`.

Màn: Vị trí ký `/contracts/:id/sign-positions` (`SignaturePositionsPage` + `Positions*`,
`PageSurface`, `PagerBar`), Trình tự ký `/contracts/:id/signing` (`SigningFlowPage`), Cách ký
`/contracts/:id/signing/:step` (`SigningMethodPage` + test), Thiết bị ký `/device`
(`DevicePage`, `device/`), Xác minh chữ ký `/verify/:id?` (`SignatureVerificationPage`; trang công
khai dùng `GET /public/verify`, cần khung không đăng nhập, báo TV1 nếu `router.tsx` thiếu).

Điểm cần đúng: nút "Ký" ở trang chi tiết hợp đồng chỉ hiện khi hợp đồng ở AGREED/SIGNING và người
dùng có quyền ký; lỗi `CONTRACT_PACKAGE_INCOMPLETE` (kèm danh sách trường thiếu) và
`PARTY_NAME_UNAVAILABLE` hiện thành thông báo hiểu được. Không gửi `contractSnapshot` trong
`POST /signing-sessions` (trường này đã bỏ).

## 3. TV2 (contract)

1. **Số hoá mốc và luật riêng `/contracts/:id/digitize`** (nguồn `DigitizeReviewPage`,
   `MilestoneEditor`, `ContractRulesPanel`, `ExtractionPanel`): sửa mốc bằng `PUT
   /contracts/:id/milestones`; chọn bộ luật (`ruleSetId`, giờ có trong `POST /contracts` và `GET
   /contracts/:id`); bản BTL không có OCR/trích xuất tự động, thay bằng nhập tay hoặc dùng mẫu của
   template.
2. Rà soát lại danh sách và trang soạn so với bản cũ (`ContractListPage`, `ContractUploadPage` và
   `components/*`): chép lại bố cục, cột, tab trạng thái, CSS module cũ nếu phần đã viết lại kém hơn;
   giữ chức năng đã có (soạn 3 bước, rà soát, bình luận).
3. Cột giá trị: hiện đầy đủ đồng ("1.000.000.000 ₫"), không "1 B".
4. Hiển thị `ruleSet` và tên hai bên (giờ có trong `GET /contracts/:id/package`) ở trang chi tiết.

## 4. TV4 (execution)

1. **Chi tiết hợp đồng và mốc `/execution/contracts/:id`**: chép lại cho giống cũ
   (`MilestoneJourney`, `SmartContractPanel`, `AmountsPanel`, `ConditionsPanel`, `PendingItems`,
   `HistoryPanel`, `ContractLifecycleSteps`); bảng nhiều mốc ảo hoá (Data Pack có hợp đồng tới hàng
   chục mốc), có đo Profiler.
2. **Nộp chứng từ và duyệt** (`EvidenceSubmissionPage`, `EvidenceViewer`, `InvoiceFormModal`,
   `PdfTile`): API `POST /milestones/{id}/evidence | approvals | rejections` đã có; hóa đơn có
   `amountVnd = netVnd + vatVnd`, lỗi `INVOICE_*` dịch sang tiếng người dùng.
3. **Tranh chấp** `/contracts/:id/milestones/:no/dispute` (`features/disputes/DisputePage`): `POST
   /milestones/{id}/disputes`, `POST /disputes/{id}/resolution`, ngoại lệ `POST
   /milestones/{id}/exceptions`, `POST /exceptions/{id}/decision`.
4. Để trang chủ "Việc cần làm" có số đỏ trên menu như bản cũ (đếm từ `GET /tasks`).

## 5. TV5 (decision, payment)

Hai việc này chờ backend, nên làm khung giao diện bằng API đã có, phần chưa có để trạng thái rỗng:

1. **Duyệt chi `/approvals/:id?/:no?`** (`PaymentApprovalPage`, `PaymentInstructionPanel`): dùng `POST
   /payment-orders` (có `Idempotency-Key`), `GET /payment-orders`, `GET /payment-orders/{id}`. Hiện tại
   payment trả 503 `UPSTREAM_UNAVAILABLE` vì chưa nối execution và decision: màn phải hiện lỗi này rõ
   ràng, không treo. Hoàn tất khi TV4 và TV5 nối xong luồng.
2. **Truy vết quyết định `/contracts/:id/milestones/:no/decision`** (`MilestoneDecisionPage`,
   `DecisionTrace`, `RulesPanel`, `VariablesPanel`, `ReplayPanel`, `DecisionBanner`): decision mới có
   bản nháp `POST /evaluations`; làm màn đọc từ dữ liệu mẫu cố định kiểu `isPayableDecision`, gắn nhãn
   "dữ liệu mẫu" cho tới khi engine chạy thật. Báo TV1 khi engine sẵn sàng.
3. **Phiên bản luật, thư viện mốc** (`/platform/rule-versions`, `/platform/milestone-library`): cùng
   cách, chỉ làm khi 1 và 2 xong.

## 6. TV1 (nền, menu, tích hợp)

1. Sửa menu: mục "Contracts" của `/execution/contracts` đổi nhãn (ví dụ "Thực hiện hợp đồng"); nhóm
   menu theo luồng như bản cũ (Tổng quan, Việc cần làm có số, Hợp đồng, Ký, Nhật ký, Hướng dẫn); hộp chào
   chọn ngôn ngữ/giao diện lần đầu và gợi ý header (`shared/onboarding` đã có sẵn trong nền, kiểm
   đã bật chưa).
2. Ngôn ngữ mặc định: hộp chào lần đầu cho chọn Tiếng Việt hoặc English (đã có, hiện lần đăng nhập đầu
   trên mỗi trình duyệt). Không đổi mặc định cứng sang tiếng Việt vì nhiều test đang kiểm chữ tiếng Anh.
3. (Đã làm) Công cụ `pnpm screenshots`: PR smart-contract-web#32 (vào base, cần sync sang main).
4. Giữ `main` xanh, gỡ xung đột, nối API còn thiếu (summary cho dashboard nếu TV6 thấy tính ở web chậm),
   chạy lại E2E sau mỗi đợt merge.

## 7. Kiểm nhận (TV1 làm sau mỗi màn)

Chạy đủ stack, làm lại đúng các bước trong kịch bản của PR (không làm được thì trả PR), so ảnh màn mới
với bản cũ (bản cũ chạy bằng bản build sẵn, cổng riêng), kiểm 390 px, kiểm
quyền (đăng nhập `supplier@phuminh.vn` và `auditor@scw.vn`), kiểm không có lời gọi 404 trong tab Network.
