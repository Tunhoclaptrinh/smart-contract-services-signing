# Báo cáo môn Lập trình Web nâng cao: nháp phần Thành viên 1 (mục b, c, g, h)

Hệ thống Smart Contract Workflow (SCW). Số liệu và trạng thái mã lấy ngày 03/12/2026 từ nhánh `main`.
Bảng theo dõi mục, số trang và danh sách hình: `TV1.md`.

Khi dàn trang: bỏ các dòng *Nguồn*, thay các thẻ `[HÌNH]`, xử lý hết các thẻ `[THIẾU]`. Giới hạn của đề:
tối đa 20 trang nội dung cho cả quyển.

---

## b. Kiến trúc hệ thống

### b.1. Lựa chọn kiến trúc

Nhóm chọn **kiến trúc B của đề: SPA (React + Vite + React Router) và REST API NestJS, xác thực JWT với
Guard của NestJS**. SCW là ứng dụng nghiệp vụ dùng sau đăng nhập, không cần SEO hay dựng trang ở máy
chủ; một máy chủ Node riêng cho web sẽ thêm một lớp định tuyến cạnh gateway mà không giải quyết vấn đề
nào.

Phía máy chủ được tổ chức thành nhiều service (phục vụ đồng thời môn Kiến trúc Microservices): gateway,
identity, contract, signing, execution, payment, audit viết bằng NestJS; riêng engine quyết định
(decision) viết bằng Python FastAPI, đứng sau cùng một gateway và dùng cùng token, cùng định dạng lỗi.
Trình duyệt chỉ biết một địa chỉ là gateway.

[THIẾU: TV1 quyết cách trình bày điểm lệch đề: kiến trúc B ghi backend là NestJS, còn engine viết bằng
Python. Đoạn trên đã nêu lý do; kiểm rằng mọi yêu cầu backend của đề được minh hoạ bằng service NestJS]

[HÌNH: LT-b-1-toan-canh, sơ đồ trình duyệt → gateway → service → database riêng, kèm RabbitMQ; vẽ lại từ
`docs/HE_THONG.md` §2, đánh dấu đường chưa nối theo `TV1-ON-TAP.md` §1.3]

**Đường đi của một request.** Trình duyệt gửi `Authorization: Bearer <access token>` tới
`/api/v1/...`; gateway kiểm token và chuyển tới service theo tiền tố đường dẫn; trong service, request đi
qua Guard (token, quyền) → ValidationPipe (DTO) → Controller → Service → Repository; kết quả được
Interceptor bọc thành `{ success, data, requestId }`, lỗi được Exception Filter đổi thành
`application/problem+json`.

| Thành phần của đề | Cài đặt trong thư viện nền `@sc/nest-common` |
| --- | --- |
| Module – Controller – Service, DI | `BaseController` → `BaseService` → `Repository` và các module riêng của từng service |
| DTO và ValidationPipe | pipe toàn cục: chỉ nhận trường đã khai, từ chối trường lạ, ép kiểu truy vấn |
| Mã lỗi, định dạng thống nhất | RFC 9457, mã `UPPER_SNAKE_CASE`, danh sách lỗi theo trường |
| Interceptor | ghi log, bọc kết quả, ghi nhật ký lượt xem |
| Exception Filter | `AllExceptionsFilter` |

**TypeScript.** Web và các service bật `strict: true`. Quy ước tiền và luật kiểm trường được viết giống
nhau ở hai phía (`field-validation.ts` của web và của máy chủ chỉ khác đường nhập), để form báo lỗi
đúng như máy chủ.

**Quản lý trạng thái (tóm tắt, chi tiết ở mục d).** Redux Toolkit giữ phiên đăng nhập (`createSlice`,
`createAsyncThunk`) vì đó là trạng thái toàn cục thật của ứng dụng. Dữ liệu từ máy chủ là bản đệm nên do
TanStack Query quản lý (tải lại, vô hiệu hoá). Context giữ những thứ ít đổi như cấu hình giao diện,
ngôn ngữ.

*Nguồn: đề bài §2; `packages/nest-common/MODULES.md` mục LT-07; `btl-frontend/src/shared/state/`,
`src/App.tsx`, `tsconfig.app.json`; `docs/DINH_VI_SAN_PHAM.md` T5.*

### b.2. Cấu trúc thư mục

Web (`btl-frontend`), tổ chức theo tính năng:

```
src/
  features/        audit, contracts, dashboard, disputes, guide, milestones, perf, platform,
                   quality, signing — mỗi thư mục có pages, components, hooks, lib, api, test
  shared/          api, auth, layout, lib, onboarding, pages (404, lỗi route), state, ui
  i18n/, locales/  tiếng Việt và tiếng Anh, mỗi vùng một tệp
  router.tsx       một route lazy cho mỗi màn
packages/
  ui/              thành phần, hook, theme dùng chung
  contracts/       kiểu, định nghĩa tài nguyên và quyền, tiền, kiểm trường
  api-client/      HTTP client có kiểu, tự làm mới token một lượt
  config/          cấu hình TypeScript chung
```

Máy chủ:

```
smart-contract-services/              repo cha
  gateway/                            cửa vào duy nhất
  packages/nest-common/               thư viện nền
  packages/contracts/                 quyền, tài nguyên, sự kiện, lược đồ
  service/                            khuôn service
  infra/, compose.yaml, postman/      chạy và kiểm cả hệ
smart-contract-services-<tên>/        mỗi service một repo, mã trong service/src
```

Quy ước chuyển và sửa mã được cưỡng chế trong CI: nhánh tính năng không được sửa phần nền.

Tính tới bản chụp, web có khoảng 42.700 dòng TypeScript không kể kiểm thử (gồm `packages/`).

*Nguồn: cây thư mục của `btl-frontend` (`a312d7d`) và `btl-backend` (`fc42d7d`); đếm dòng bằng `wc -l`.*

### b.3. Cơ sở dữ liệu

PostgreSQL, **mỗi service một database và một tài khoản riêng**; không service nào đọc bảng của service
khác. Các service NestJS lưu bản ghi dạng JSON theo "collection" trong một bảng chung
`records(collection, id, version, doc)` và một bảng nhật ký chỉ ghi thêm `audit_log` có chuỗi băm;
`version` dùng cho khoá lạc quan. Service decision dùng bảng quan hệ riêng. Hệ thống không dùng ORM: lớp
`Repository` của thư viện nền làm việc trực tiếp với PostgreSQL.

| Database | Thực thể chính | Quan hệ đáng chú ý |
| --- | --- | --- |
| identity | tổ chức, người dùng, refresh token, mã một lần, phiên bản ma trận quyền | người dùng thuộc một tổ chức |
| contract | mẫu hợp đồng, mẫu mốc, bản nháp, bình luận | bản nháp chứa mốc, thành viên, người ký, xác nhận |
| signing | văn bản, phiên ký, yêu cầu ký, xác minh, nhật ký saga | phiên ký → văn bản; lượt ký trong phiên |
| execution | hợp đồng đang thực hiện, mốc, sự kiện chứng từ | mốc → hợp đồng; sự kiện → mốc |
| decision | lượt chấm, vết, bộ luật, outbox | vết → lượt chấm; lượt chấm ghi phiên bản bộ luật |
| payment | lệnh chi, khoá idempotency | tối đa một lệnh cho mỗi mốc (chỉ mục duy nhất) |
| audit | bản sao nhật ký, neo, thông báo | bản sao theo (service nguồn, mã mục) |

Quan hệ giữa các database là quan hệ theo mã, không có khoá ngoại: hợp đồng ở execution là ảnh chụp của
bản đã ký ở contract; tổ chức ở các service là mã do identity cấp.

[HÌNH: LT-b-2-ERD, sơ đồ thực thể–quan hệ **logic** theo từng database, quan hệ chéo vẽ nét đứt; đối chiếu bảng "Dữ liệu sở hữu" trong `SERVICE.md`
từng repo; ghi chú dưới hình rằng bảng vật lý của service NestJS là `records` và `audit_log`]

[THIẾU: đề ghi cơ sở dữ liệu "cùng ORM tương ứng"; TV1 viết thêm hai, ba câu lý do dùng lớp
Repository thay cho ORM (một giao dịch cho dữ liệu, nhật ký chuỗi băm và outbox; CRUD chung theo định
nghĩa tài nguyên) và cái mất (không migration, không khoá ngoại)]

*Nguồn: `packages/nest-common/src/postgres-store.ts`; `infra/postgres-init.sql`; `service/SERVICE.md` của
7 repo; `btl-backend-decision/app/domain/migrations/`.*

---

## c. Phân quyền và các lớp bảo vệ

### c.1. Ma trận phân quyền

Một tệp duy nhất khai báo **9 vai trò** đăng nhập (thêm người dùng khách), **81 quyền** thuộc **13 nhóm**.
Mỗi quyền cấp cho vai trò kèm **phạm vi**: `all` (mọi tổ chức), `org` (tổ chức mình), `own` (bản ghi
mình tạo hoặc là thành viên), `assigned` (bước được gán). Máy chủ cưỡng chế; web chỉ đọc. Ma trận sai
cấu trúc thì service không khởi động.

Trích các quyền nghiệp vụ chính (cấu hình mặc định; "–" là không có):

| Quyền | Chủ HĐ | Pháp chế | Tài chính | Duyệt cấp 2 | NCC | QT công ty | Kiểm soát | Kiểm toán | QT hệ thống |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Xem hợp đồng | org | org | org | org | own | – | org | – | – |
| Soạn hợp đồng | org | org | – | – | – | – | – | – | – |
| Ký | assigned | assigned | assigned | assigned | assigned | – | – | – | – |
| Nộp chứng từ | – | org | – | – | own | – | – | – | – |
| Phê duyệt mốc | org | – | org | org | – | – | – | – | – |
| Mở tranh chấp | org | org | – | – | own | – | – | – | – |
| Đóng tranh chấp | org | org | – | – | – | – | – | – | – |
| Đề xuất ngoại lệ | org | – | – | – | – | – | – | – | – |
| Duyệt ngoại lệ | – | – | – | – | – | – | org | – | – |
| Chấm mốc | org | – | org | – | – | – | org | – | – |
| Lệnh chi | – | – | org | – | – | – | – | – | – |
| Đọc nhật ký | – | – | – | – | – | – | org | all | – |
| Kiểm chuỗi băm | – | – | – | – | – | – | – | all | – |
| Hàng đợi lỗi | – | – | – | – | – | – | – | – | all |
| Tạo tài khoản | – | – | – | – | – | org | – | – | all |
| Quản trị quyền | – | – | – | – | – | – | – | – | all |

Tên khoá tương ứng theo thứ tự: `contracts:read`, `contracts:draft-write`, `signing:sign`,
`evidence:submit`, `approvals:vote`, `disputes:open`, `disputes:resolve`, `exceptions:propose`,
`exceptions:decide`, `engine:evaluate`, `payments:transfer`, `audit-entries:read`,
`audit-entries:verify`, `dlq:manage`, `users:create`, `administration:update`.

Tách nhiệm vụ: người xử lý ngoại lệ (kiểm soát viên) khác người quản trị tài khoản; kiểm toán chỉ đọc;
quản trị công ty chỉ mời được vai trò được cấp; một người không vừa thực hiện vừa phê duyệt cùng một mốc.

**Sửa quyền lúc chạy.** Quản trị hệ thống sửa từng ô trên màn ma trận quyền, bắt buộc ghi lý do; hệ
thống chặn tự nâng quyền, chặn thu hồi quyền quản trị cuối cùng, chặn vượt phạm vi tối đa của vai trò,
phát hiện sửa đè bằng số phiên bản, và ghi lịch sử. Các service nhận bản mới qua hàng đợi; web lấy quyền
hiện hành từ máy chủ, làm mới mỗi 30 giây và khi quay lại cửa sổ.

[HÌNH: LT-c-1-ma-tran-quyen, ảnh màn `/platform/permissions` đang mở hộp xác nhận lưu kèm lý do; chụp
trên hệ thống chạy qua gateway, tài khoản quản trị hệ thống]

### c.2. Các lớp bảo vệ

| Lớp | Ở đâu | Việc làm | Kết quả khi bị chặn |
| --- | --- | --- | --- |
| Web: route | `RequireAuth`, `ROUTE_PERMISSIONS` | chưa đăng nhập thì về trang đăng nhập; thiếu quyền thì hiện khối cấm | chuyển trang, khối 403 |
| Web: thành phần | `<Can>` (render props), `withPermission` (HOC), `usePermission<T>` | ẩn hoặc khoá nút, chặn cả màn | không hiện thao tác |
| Gateway | kiểm JWT RS256 | chặn người chưa đăng nhập | 401 |
| Service: guard | `JwtAuthGuard`, `RolesGuard` + `@RequirePermission` | kiểm lại token và quyền | 401, 403 |
| Service: dữ liệu | phạm vi bản ghi, thành viên hợp đồng, đúng bên | đúng quyền nhưng sai bản ghi | 404 (không lộ tồn tại) hoặc 403 |
| Cơ sở dữ liệu | tài khoản riêng mỗi service; bảng nhật ký chỉ ghi thêm | hạn chế thiệt hại | lỗi từ database |

Lớp web **không phải** lớp bảo mật; mọi lời gọi được máy chủ kiểm lại.

Trích `btl-frontend/src/shared/auth/Can.tsx` (render props: màn tự quyết định ẩn hay khoá nút):

```tsx
export function Can({ permission, mode, children, fallback = null }: CanProps) {
  const allowed = usePermission(permission, mode);
  if (typeof children === "function") return <>{children(allowed)}</>;
  return <>{allowed ? children : fallback}</>;
}
```

Trích `packages/nest-common/src/guards/roles.guard.ts` (kiểm lại ở máy chủ):

```ts
const permission = this.reflector.getAllAndOverride<string>(
  PERMISSION_KEY,
  [ctx.getHandler(), ctx.getClass()],
);
if (permission && !can(user.role, permission))
  throw new ForbiddenException("PERMISSION_DENIED");
return true;
```

**Phiên đăng nhập.** Access token hạn 15 phút; refresh token nằm trong cookie `HttpOnly`,
`SameSite=Strict`, đổi mới sau mỗi lần dùng, dùng lại thì thu hồi cả phiên. Khi nhận 401, client làm mới
một lượt duy nhất rồi gửi lại. Đăng xuất được đồng bộ giữa các tab. Mật khẩu tối thiểu 12 ký tự; năm lần
sai thì khoá tạm.

**Giới hạn đã biết.** Access token lưu trong `localStorage` nên mã độc chèn vào trang đọc được trong thời
hạn của nó; sau đăng xuất, một số service còn nhận token cũ tối đa 15 phút; giới hạn số lần thử theo địa
chỉ có thể né bằng cách đổi header địa chỉ.

[HÌNH: LT-c-2-menu-theo-vai-tro, ghép hai hoặc ba ảnh thanh menu của các vai trò khác nhau (chủ hợp đồng,
nhà cung cấp, quản trị hệ thống)]

[HÌNH: LT-c-3-khoi-403, ảnh một vai trò thiếu quyền mở thẳng địa chỉ bị chặn]

*Nguồn: `packages/contracts/permissions.json` (bảng trích sinh từ tệp ngày 03/12);
`packages/nest-common/src/permissions.ts`, `permission-store.ts`;
`btl-frontend/docs/PHAN_QUYEN.md`, `src/shared/auth/`, `src/shared/api/platform.ts`.*

---

## g. Phân công và mức đóng góp

| Mã | Thành viên | Phần phụ trách | Đã có trên nhánh `main` ngày 03/12 |
| --- | --- | --- | --- |
| TV1 | Nguyễn Tiến Tuấn | nhóm trưởng; nền máy chủ, gateway, identity, nền web, CI | thư viện nền, gateway, identity, compose và CI, nền web và các màn tài khoản, quản trị quyền; ngoài phần mình: chuyển engine vào service decision, sửa khớp gói hợp đồng giữa contract và signing, chuyển nhiều màn ký, mốc, tổng quan |
| TV2 | Bùi Duy Tuấn Anh | soạn và rà soát hợp đồng | service contract; các màn danh sách, soạn, rà soát, số hoá mốc; bộ request Postman của phần mình |
| TV3 | Lê Hải Anh | ký và xác minh | service signing: văn bản, ký tuần tự, saga mở phiên và kích hoạt, nhà ký mô phỏng, xác minh |
| TV4 | Nguyễn Quốc Cường | thực hiện hợp đồng | service execution: nhập hợp đồng, mốc, chứng từ, phê duyệt, tranh chấp, việc cần làm; các màn thực hiện |
| TV5 | Nguyễn Trọng Trường | engine quyết định và chi tiền | hợp đồng giao diện chấm mốc; service payment phần tạo và xem lệnh; màn duyệt thanh toán |
| TV6 | Trần Anh Sáng | kiểm toán, thông báo, độ tin cậy | service audit; các màn nhật ký, kiểm toàn vẹn, hàng đợi lỗi, thông báo, tổng quan |

Số đo từ lịch sử Git (nhánh `main` của 9 repository, 26/11 đến 02/12/2026, không tính commit gộp):

| Mã | Commit duy nhất | % commit | % dòng thay đổi, bỏ tệp đo do máy sinh | % commit nếu đếm theo từng repo |
| --- | ---: | ---: | ---: | ---: |
| TV1 | 191 | 56,0 | 68,1 | 80,7 |
| TV2 | 112 | 32,8 | 9,2 | 14,4 |
| TV3 | 6 | 1,8 | 6,9 | 0,8 |
| TV4 | 6 | 1,8 | 6,0 | 0,8 |
| TV5 | 7 | 2,1 | 4,5 | 0,9 |
| TV6 | 19 | 5,6 | 5,4 | 2,4 |

**Cách đo.** Cột "đếm theo từng repo" do script `scripts/contribution-stats.mjs` sinh; nó đếm lặp commit
phần nền vì mỗi repo service chứa lịch sử nền. Ba cột còn lại đếm mỗi commit một lần theo mã băm commit;
cột dòng thay đổi còn bỏ tệp khoá phụ thuộc, tệp nhị phân và tệp kết quả đo Lighthouse, biểu đồ gói.

**Giới hạn.** Commit và số dòng không đo công sức hay độ khó: dòng gồm cả mã chuyển từ dự án trước, tài
liệu và tệp dịch; thói quen chia commit khác nhau; việc rà soát, thiết kế, họp không để lại commit; PR
chưa gộp không được tính; Git không phân biệt mã viết tay với mã do công cụ AI hỗ trợ.

| Mã | % đóng góp nhóm thống nhất |
| --- | --- |
| TV1 – TV6 | [THIẾU: cả nhóm họp thống nhất một cột %, kèm một câu giải thích cách quy đổi từ số đo và công việc thực tế] |

[THIẾU: mỗi thành viên rà dòng mô tả của mình; khai báo công cụ AI đã dùng]

*Nguồn: `docs/bao-cao/DONG_GOP.md` (cập nhật 03/12); mô tả công việc đối chiếu `git log` của từng repo.*

---

## h. Kết luận

### Kết quả đạt được

- Ứng dụng một trang theo kiến trúc B, giao diện hai ngôn ngữ, mỗi màn một route tải khi cần, có trang
  404 và tiêu đề trang động.
- Đăng ký công ty, đăng nhập (kể cả qua GitHub, Google khi cấu hình), mời thành viên, quên mật khẩu; chín
  vai trò với ma trận quyền sửa được lúc chạy, bảo vệ nhiều lớp từ route đến dữ liệu.
- Luồng chính chạy đầu–cuối trên cả hệ: soạn hợp đồng, rà soát hai bên, ký tuần tự, kích hoạt, chuyển
  sang thực hiện, ghi nhật ký (kiểm bằng kịch bản gọi API qua gateway, 10/10 bước trong CI ngày 02/12).
- Nghiệp vụ khó ngoài CRUD: máy trạng thái hợp đồng, ký tuần tự có bù trừ khi lỗi, engine chấm mốc có
  vết và tái lập được, nhật ký chuỗi băm.
- Kiểm thử web: 73 tệp, 445 ca đạt; độ phủ dòng 87,82%, câu lệnh 86,72%, nhánh 78,58%, hàm 92,19% (đề yêu
  cầu tối thiểu 15 ca và 50%); CI đặt ngưỡng 65%.

### Hạn chế

| Hạn chế | Lý do | Hướng làm |
| --- | --- | --- |
| Chấm mốc chưa nối vào luồng thực hiện | cần danh tính giữa các service và ánh xạ dữ kiện cho engine | bổ sung token máy–máy, chốt gói dữ kiện, nối rồi mở màn quyết định |
| Chưa chi tiền được đầu–cuối | payment chưa nối execution, decision, ngân hàng mô phỏng | chốt giao diện, thêm duyệt, gửi, đối soát |
| Nhiều phần của màn quyết định, phê duyệt hiện thông báo "chưa khả dụng"; hộp việc cần làm, khung xem chứng từ và hành trình mốc còn là bản đơn giản | máy chủ chưa có dữ liệu đọc tương ứng; ba phần sau chưa được chuyển đầy đủ | thêm endpoint đọc, mở dần; chuyển đủ ba phần còn lại |
| Ngoại lệ, phụ lục, thanh lý chưa có ở máy chủ thật | thiếu thời gian | chuyển từ bản mô phỏng |
| Access token lưu trong `localStorage` | đơn giản cho việc khôi phục phiên | giữ trong bộ nhớ, khôi phục bằng cookie refresh |
| Chưa đo đủ hiệu năng cho mọi màn chính; chưa đo hiệu năng và độ phủ phía máy chủ | ưu tiên chức năng | bổ sung đo sau khi nối xong luồng |

### Hướng phát triển

Hoàn tất nửa sau vòng đời (chấm, chi, thanh lý); danh tính giữa service; chữ ký số của tổ chức được cấp
phép và ngân hàng thật qua adapter; đăng nhập một lần cho doanh nghiệp; thông báo qua email thật; triển
khai có HTTPS.

[THIẾU: sản phẩm nộp theo đề ngoài quyển báo cáo — (1) README của repo web và repo cha thêm tài khoản
demo cho từng vai trò và lệnh nạp dữ liệu mẫu (README web hiện chưa có tài khoản demo và còn ghi ngưỡng
phủ 50% trong khi cấu hình là 65%); (2) tên repository theo mẫu `<MãNhóm>_LTWNC_CuoiKy`; (3) video demo
5–10 phút; (4) link triển khai nếu làm]

*Nguồn: CI web run `46879154346` (02/12, commit `a312d7d`); CI repo cha run `46880046139`;
`btl-frontend/README.md`, `package.json`, `src/features/milestones/legacyApi.ts`,
`docs/bao-cao/restore-milestones/API_THIEU.md`; đề bài §2, §5.*
