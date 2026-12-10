# Báo cáo Lập trình Web nâng cao — Smart Contract Workflow

Bản ghép nội dung của TV1, kiểm ngày **03/12/2026**. Phần của thành viên khác giữ khung để chính người phụ trách bổ sung. Chưa phải bản nộp cuối.

| Còn thiếu của ai | Cần bổ sung trước khi nộp | Chỗ ghép / ngân sách |
| --- | --- | --- |
| TV1 — Nguyễn Tiến Tuấn | Bổ sung seed cho 8 dòng RBAC BLOCKED, ảnh menu/403 mới; xác nhận với giảng viên ngoại lệ Python, yêu cầu ORM và quy mô nhóm; ghép bìa, mục lục, video, tên repo | Mục 1, 2, 8, 9; thêm tối đa 1 trang |
| TV2 — Bùi Duy Tuấn Anh | Form hợp đồng, kiểm trường, pattern, hook generic của phần mình, test và ảnh đối chứng | Mục 3, 4, 7; thêm tối đa 1,5 trang |
| TV3 — Lê Hải Anh | Upload/vị trí ký, ký tuần tự, xác minh công khai, test lỗi và ảnh | Mục 4, 7, 9; thêm tối đa 1 trang |
| TV4 — Nguyễn Quốc Cường | State/luồng mốc, chứng từ, tranh chấp; Profiler, danh sách lớn, kết quả tích hợp decision | Mục 5, 6, 7; thêm tối đa 1,5 trang |
| TV5 — Nguyễn Trọng Trường | Kiểu quyết định/type guard, tiền, luồng duyệt chi thực tế và giới hạn còn thiếu | Mục 3, 4, 7, 9; thêm tối đa 1 trang |
| TV6 — Trần Anh Sáng | Rà nguồn và tái lập Lighthouse/Profiler, chất lượng/mobile, test audit và số liệu độ tin cậy | Mục 6, 7; thêm tối đa 1,5 trang |
| Cả nhóm | Xác nhận vai trò/đóng góp thực tế và tỷ lệ thống nhất, tài liệu tham khảo, video 5–10 phút | Mục 10; thêm tối đa 0,5 trang |

**Cách tính dung lượng.** Đếm đơn vị ngăn bằng khoảng trắng, khoảng 500 đơn vị/trang; sơ đồ và mỗi hình thêm khoảng 0,5 trang. Mục “Ước lượng dung lượng” cuối tệp ghi số đếm của bản này. Khi ghép, thay các khung TV2–TV6 bằng nội dung, không chép thêm cả báo cáo riêng. Giữ tổng nội dung dưới 20 trang, không tính bìa, mục lục, tài liệu tham khảo theo đề.

**Bản chụp mã.** Backend cha `06e8d46` (origin/main), web nền đầu việc `43342e6`; kiểm web trên `8c62bb2`, kiểm script RBAC trên `b31b6dc`. Commit từng service và kết quả chạy thật trên stack nằm trong [RBAC.md](RBAC.md). Nhánh core đi vào base, nhánh web đi vào main; bản tài liệu này không chứa thay mã của hai nhánh đó. Chưa push hoặc chạy CI mới trong phiên.

## 1. Đề tài và vai trò

SCW hỗ trợ hợp đồng giữa bên mua và nhà cung cấp: soạn, rà soát, ký, theo dõi mốc, nộp chứng từ, xem quyết định và kiểm toán. Mục tiêu môn học là một SPA có TypeScript chặt, quản lý trạng thái, pattern/hook, phân quyền và kiểm thử. Hệ thống đồng thời được dùng cho môn Microservices; báo cáo này chỉ gom bằng chứng LTWNC.

Chín vai trò trong mã: CONTRACT_OWNER, FINANCE_APPROVER, SECONDARY_APPROVER, LEGAL_REVIEWER, ADMIN_AUDITOR, SYSTEM_ADMIN, AUDITOR, SUPPLIER, ORG_ADMIN. Vai trò tổ chức, vai trò nghiệp vụ và phạm vi dữ liệu được tách trong ma trận. Khách chỉ vào những route công khai đã khai báo. Tên vai trò không mặc nhiên cấp mọi quyền.

Luồng đã có mã không đồng nghĩa toàn bộ luồng đã được kiểm qua hệ thật trong phiên này. Màn quyết định đã đọc kết quả lưu từ decision; execution chưa gọi POST /evaluations, nên không khẳng định mọi hành động ở mốc đã tự chấm. Payment vẫn gắn UnavailablePayableMilestoneSource, không có luồng chi tiền hoàn chỉnh.

**Cần nhóm trưởng xác nhận:** đề LTWNC ghi nhóm 3–4 người, kế hoạch hiện có TV1–TV6; đề Microservices cũng giới hạn khác kế hoạch. Chưa có bằng chứng giảng viên đã duyệt ngoại lệ. Không ghi “đạt toàn bộ yêu cầu” trước khi giải quyết điều này.

Nguồn: đề trong `docs/de-bai/` của workspace; `docs/04_KE_HOACH_CHI_TIET.md`; [TV1-ltwnc.md](TV1-ltwnc.md), [TV1.md](TV1.md); mã quyền identity và web.

## 2. Kiến trúc B và cấu trúc thư mục

Web dùng React, Vite và React Router: một SPA, tải lười từng màn, gọi REST qua gateway. Các service nghiệp vụ NestJS dùng chassis chung. Decision là FastAPI/Python để giữ engine đã kiểm thử; đây là ngoại lệ công nghệ so với mô tả kiến trúc B của đề, cần trình bày và xin xác nhận, không gọi nó là NestJS.

```mermaid
flowchart LR
    Web[React SPA] --> Gateway[Gateway: định tuyến, JWT, timeout]
    Gateway --> Identity[identity — NestJS]
    Gateway --> Contract[contract — NestJS]
    Gateway --> Signing[signing — NestJS]
    Gateway --> Execution[execution — NestJS]
    Gateway --> Decision[decision — FastAPI]
    Gateway --> Payment[payment — NestJS]
    Gateway --> Audit[audit — NestJS]
    Decision -->|đọc quyền hiện hành| Identity
```

Sơ đồ biểu diễn các đích gateway theo mã, không phải kết quả đo chạy thật. Không vẽ đường execution → decision như luồng đã hoàn tất: mã execution chưa có lời gọi này. Sự kiện đi qua RabbitMQ bằng outbox; từng chủ service bổ sung luồng và bằng chứng của mình vào báo cáo Microservices.

| Vùng | Trách nhiệm và nguồn mã |
| --- | --- |
| Web `src/features/` | Màn, component, API và test theo tính năng; không nhồi mọi nghiệp vụ vào shared |
| Web `src/shared/` | Phiên, layout, HTTP, điều hướng, tiện ích; phần nền được bảo vệ trong CI |
| Web `packages/ui`, `contracts`, `api-client` | Thành phần/hook chung, kiểu/quyền/tiền, client có kiểu |
| Web `src/locales/{vi,en}`, `src/router.tsx` | Hai ngôn ngữ, route tải lười, lỗi route và trang không tìm thấy |
| Backend `packages/nest-common/` | Guard, pipe, filter, interceptor, repository, bus/outbox |
| Backend `gateway/`, `compose.yaml`, `infra/` | Cửa vào API, mô tả triển khai và khởi tạo hạ tầng |
| Sibling `btl-backend-<service>/service/` | Mã, OpenAPI, hướng dẫn và test của từng service; decision dùng `app/`, `engine/` |

Compose dùng **một instance PostgreSQL 17.6**, tạo database và tài khoản riêng cho từng service. Không mô tả thành bảy container PostgreSQL. `PG_SCHEMA` giới hạn bảng của service trong database tương ứng. Repository Node lưu bản ghi JSON trong `records`, dùng version để chống ghi đè; nhật ký append-only nằm trong `audit_log`. Decision có các bảng evaluation/trace/outbox/rule_sets riêng.

**Khoảng cách với đề:** hệ thống dùng Repository tự viết trên pg, chưa dùng ORM. Ưu điểm là kiểm soát transaction dữ liệu, nhật ký và outbox; đổi lại không có mô hình quan hệ/ORM và migration chung tự sinh. Đây vẫn là yêu cầu chưa đáp ứng nguyên văn, cần giảng viên duyệt hoặc nhóm làm bổ sung. Không coi Repository là ORM.

Nguồn: `compose.yaml`, `infra/postgres-init.sql`, `packages/nest-common/src/postgres-store.ts`, `repository.ts`; decision `app/domain/migrations/`; web `src/router.tsx`, cấu trúc packages.

## 3. TypeScript

Cấu hình web bật `strict`, `noUnusedLocals`, `noUnusedParameters`; dịch bằng `pnpm typecheck`. Chassis và gateway cũng kiểm bằng TypeScript. Không suy ra mọi cờ nghiêm ngặt đều bật: báo cáo P6 ghi thử noUncheckedIndexedAccess còn lỗi, phiên này không chạy lại cờ đó và không đổi cấu hình nền.

Ví dụ nền có generic thực: `ApiClient.request<T>` trả dữ liệu có kiểu; `useListState<T, R extends ListResponse<T>>` nối hàng bảng với đáp án phân trang; `useListQuery<T, P extends ListPage<T>>` giữ kiểu dữ liệu khi nối bộ lọc, sắp xếp, trang và xuất dữ liệu. Lỗi HTTP có lớp ApiError với status, code, requestId và errors theo trường. Dữ liệu không hợp lệ vẫn cần kiểm runtime; generic không xác thực JSON từ máy chủ.

Tiền trong hợp đồng API là chuỗi đồng nguyên; UI hiển thị qua Money/formatMoney. Không dùng parseFloat cho tiền hay suy diễn quyết định nghiệp vụ ở web.

**TV2 bổ sung:**

- Trích kiểu DTO/form hợp đồng, utility type và một ví dụ kiểm trường runtime từ mã đã merge.
- Giải thích dữ liệu form và dữ liệu gửi API khác nhau ra sao; kèm test của phần mình.

**TV5 bổ sung:**

- Trích union/type guard của quyết định và kiểu tiền; chỉ đúng nhánh RELEASE/HOLD/PENALTY/REJECT trong mã.
- Mô tả kiểm đầu vào và ca biên tiền; không chép kết quả Data Pack vào báo cáo công khai.

Nguồn nền: `btl-frontend/packages/api-client/src/index.ts`, `packages/ui/src/hooks/useListState.ts`, `src/shared/lib/useListQuery.ts`, `tsconfig.app.json`.

## 4. Pattern và hook

Nền web có `withPermission` là HOC để chặn cả màn. Can hỗ trợ render props để màn chọn ẩn hay khoá một thao tác. `usePermission<T>` đọc quyền hiện hành; máy chủ vẫn kiểm lại mọi yêu cầu. Đây là pattern dùng thật trong giao diện, không chỉ một component minh hoạ tách khỏi ứng dụng.

Hai hook dùng lại ở nền là useListState và useListQuery: quản lý truy vấn bảng, debounce, phân trang, lọc và cache; màn danh sách không phải tự ghép từng tham số. Chúng không quyết định nghiệp vụ hợp đồng. Mục này chỉ giải thích phần nền của TV1.

**TV2 bổ sung:**

- Compound component của bộ dựng mốc và usePersistentDraft nếu có trong mã cuối; đường dẫn, nơi gọi, test.
- So khung giao diện cũ với phần chuyển API; không tự ghi tính năng chưa merge là đã làm.

**TV3 bổ sung:**

- Pattern/hook thực dùng cho tải tệp, vị trí ký, ký tuần tự và xác minh công khai.
- Một tương tác thành công và một lỗi có code, kèm ảnh màn và test.

**TV5 bổ sung:**

- Cách ghép DecisionTrace, rule-set/version/hash và cảnh báo pháp lý với API đọc thật.
- Ghi phần duyệt chi còn khoá; không coi nút hiện trên màn là thao tác đã có backend.

Nguồn: `src/shared/auth/Can.tsx`, `packages/ui/src/hooks/useListState.ts`, `src/shared/lib/useListQuery.ts`; danh sách minh chứng từng thành viên cần rà mã khi bổ sung.

## 5. State

Redux Toolkit chỉ giữ phiên đăng nhập. `sessionSlice.ts` dùng createSlice và createAsyncThunk cho đăng nhập, khôi phục, refresh, OAuth và đăng xuất. SessionProvider cung cấp các thao tác; quyền effective được đọc từ máy chủ qua TanStack Query, không lấy tên vai trò làm lối bỏ qua quyền đã thu hồi.

Dữ liệu nghiệp vụ ở TanStack Query, vô hiệu hoá sau mutation và làm mới theo focus. Nó không bị chép thêm sang Redux. Context giữ cấu hình ít đổi: AppConfigContext lưu theme và đồng bộ thuộc tính document; SessionContext chia sẻ thao tác phiên; OnboardingContext giữ bước hướng dẫn. State form và hộp thoại đặt gần màn.

Thiết kế tránh hai bản sao cho cùng danh sách hợp đồng. Cache có thể cũ nên UI không phải nguồn quyết định quyền hay tiền. Khi ma trận được thu hồi, test RBAC mới xác nhận route đang mở chuyển sang khung cấm sau khi nhận đáp án mới.

**TV4 bổ sung:**

- Sơ đồ state cục bộ và query/mutation cho chứng từ, phê duyệt và tranh chấp.
- Các query key vô hiệu hoá sau hành động, lỗi 409/403 và cách giữ dữ liệu form; trích mã và test.
- Trạng thái nối execution → decision trên commit được nộp cuối.

Nguồn: `src/shared/state/sessionSlice.ts`, `src/shared/auth/session.tsx`, `packages/ui/src/context/AppConfigContext.tsx`, `src/shared/onboarding/OnboardingContext.tsx`.

## 6. Hiệu năng: Profiler và Lighthouse

**Đo lại trong phiên:** `pnpm check` đã build thành công; `pnpm check:budget` kiểm 155 chunk JS/CSS. Theo script dùng byte/1024 và gzip của Node, entry JS là **79,71 KiB/85 KiB**, vendor-antd **370,42 KiB/385 KiB**. Không nâng trần. Số gzip Vite in theo kB có thể khác vì cách đổi đơn vị và nén; bảng này dùng cùng công cụ check:budget để so ngưỡng.

`src/router.tsx` tải lười từng màn. Các tối ưu đã có được mô tả trong [P5_HIEU_NANG.md](../../../btl-frontend/docs/bao-cao/P5_HIEU_NANG.md): chuyển login/layout sang lazy, memo columns/options, debounce tìm execution, tìm mốc với useDeferredValue/startTransition và bảng ảo khi đủ lớn. Phiên này không sửa các phần đó.

**TV6 bổ sung — số đo đã ghi trong P5, chưa đo lại ngày 03/12:**

| Bằng chứng P5 | Trước → sau | Giới hạn cần giữ trong lời giải thích |
| --- | --- | --- |
| Lighthouse mobile `/login` | 64 → 78; LCP 4.438 → 3.435 ms | Chưa đạt 90; không viết mọi màn mobile đạt 90 |
| Lighthouse mobile `/execution/contracts/CT0005` | 86 → 92; CLS 0,1768 → 0 | Dữ liệu và bản dựng lịch sử của P5 |
| Profiler audit, 1.000 hàng | totalActualMs 79,90 → 64,96 | Số trong test bench, không phải độ trễ API thật |
| Profiler mốc, 1.000 hàng | totalActualMs 149,03 → 173,02 | Ca sau thêm thao tác lọc; không phải cặp tác vụ tương đương để khẳng định nhanh hơn |

TV6 xác nhận commit/máy đo, lệnh gốc ở tài liệu hiệu năng và bổ sung kết quả tái lập trước khi nộp. TV4 bổ sung chứng minh bảng mốc lớn không làm chậm nhập liệu; chỉ có useMemo hoặc bật virtual chưa đủ kết luận hiệu năng.

## 7. Kiểm thử và độ phủ

Môi trường local ngày 03/12: Linux, Node **v22.23.3**, pnpm **12.14.0**, hai CPU. Chạy web với `taskset -c 0,1 env RAYON_NUM_THREADS=2 UV_THREADPOOL_SIZE=2 VITEST_MAX_WORKERS=2 pnpm check`.

| Lệnh / phạm vi | Kết quả thực chạy |
| --- | --- |
| Web `pnpm check`: typecheck, lint, format:check, coverage, build | Exit 0; 78 tệp, **510 test đạt**, không bỏ qua |
| Riêng `pnpm test src/features/quality/rbac-coverage.test.tsx` | **30 đạt**; không xoá test có sẵn |
| Web `pnpm check:budget` / `pnpm check:base` | Cả hai exit 0 |
| Backend `pnpm build` | Chassis, khuôn service, gateway build thành công |
| Backend `DATABASE_URL= BUS_URL= node --test packages/nest-common/test/*.test.mjs gateway/test/*.test.mjs scripts/*.test.mjs` sau build | **86 đạt, 4 bỏ qua** trên bản main; 3 PostgreSQL thiếu DATABASE_URL, 1 RabbitMQ thiếu BUS_URL |
| Riêng script RBAC trên nhánh core | **10 đạt**; không tính vào 86 của main |

| Độ phủ web, kết quả coverage | Tỷ lệ | Ngưỡng CLI |
| --- | ---: | ---: |
| Statements | 87,44% (780/892) | 65% |
| Branches | 80,30% (534/665) | 65% |
| Functions | 92,80% (271/292) | 65% |
| Lines | 88,63% (694/783) | 65% |

Coverage chỉ bao gồm state, Can, shared/lib, feature lib/hooks theo vite.config.ts; không phải toàn bộ JSX hoặc mọi dòng backend. Cấu hình Vite còn giá trị 50%, nhưng lệnh coverage trong package.json áp ngưỡng CLI 65% cho cả bốn chỉ số. Không lấy số 158 test/95% của P6 hoặc 445 test của báo cáo TV1 cũ làm kết quả hiện tại.

Bộ mới dùng renderWithApp, MSW và ma trận effective fixture đã có. Nó kiểm đăng ký quyền cho route runtime, menu thật của cả chín vai trò, chặn URL trước effect của trang và thu hồi quyền. Test mock không chứng minh gateway/service thật đã chặn đúng. [RBAC.md](RBAC.md) giữ phần chưa chạy này.

**TV2–TV6 bổ sung:** mỗi người chọn ca thành công, lỗi 4xx có code và tương tác đặc trưng của mình; ghi tệp test và ảnh. TV6 rà [P6_CHAT_LUONG.md](../../../btl-frontend/docs/bao-cao/P6_CHAT_LUONG.md): kết quả mobile/coverage ở đó là lịch sử, không được đổi nhãn thành vừa chạy.

Ảnh tham chiếu hiện có, không chụp lại trong phiên:

- [Khung 403, 390 px](../../../btl-frontend/docs/kich-ban/anh/permission-admin-blocked-390-05-ma-tran-bi-chan.png), từ kịch bản permission-admin-blocked.
- [Danh sách thực hiện, 390 px](../../../btl-frontend/docs/bao-cao/anh-giao-dien/executions-390.png), từ lần kiểm chất lượng P6.

Chỉ chọn hai ảnh này khi dàn trang; ghi ngày/commit gốc sau khi TV1/TV6 xác nhận. Chưa có ảnh mới của stack scwb, chưa chạy Lighthouse mới hoặc CI mới trong phiên này.

## 8. Bảo mật và RBAC

Ba lớp cần phân biệt: web chặn trang/thao tác; gateway xác thực JWT; service kiểm quyền và phạm vi dữ liệu. Tất cả lời gọi vẫn phải qua kiểm phía máy chủ, kể cả khi người dùng tự sửa JavaScript hoặc gọi API ngoài trình duyệt.

| Lớp | Mã nguồn thực hiện | Bằng chứng hiện có |
| --- | --- | --- |
| Web | RequireAuth, withPermission/Can, navFor/ROUTE_PERMISSIONS, effective matrix | 30 test RBAC local đạt; đã bổ sung route digitize, bỏ approvals trùng, ghi rõ trang chỉ cần đăng nhập |
| Gateway | gateway/src/gateway.ts, kiểm token bằng verifyActorTokenAsync, định tuyến theo segment | Có unit test trong lượt 86 đạt; trên stack thật, mọi route trong bảng trả 401 khi thiếu hoặc giả token |
| NestJS service | JwtAuthGuard → RolesGuard + RequirePermission; lớp service/repository kiểm scope | Trên stack thật, bảy service trả 403 khi sai vai trò và không lộ bản ghi khác tổ chức ở các ca đã có đối chứng |
| Decision | app/auth.py, kiểm grant hiện hành và lọc organization khi truy vấn | Đối chiếu mã; không khẳng định không gọi identity, vì có GET /permissions/effective |

Lần chạy thật ngày 03/12/2026 trên stack dùng một lần: **104 PASS, 0 FAIL, 8 BLOCKED**. Tám dòng BLOCKED là do dữ liệu mẫu thiếu kế toán bên mua, thiếu người của tổ chức thứ ba, chưa có lần chấm hay lệnh chi; chúng chưa được tính là đạt. Checker không giả token hợp lệ, không suy scope từ tên route; foreign 404 chỉ được đánh giá sau đối chứng record cùng tổ chức trả 200. Seed thiếu kế toán hoặc người thứ ba được ghi BLOCKED.

SessionSlice quản lý phiên; platform client đọc access token và chỉ refresh một lượt khi nhiều yêu cầu đồng thời gặp 401. Identity kiểm mật khẩu và refresh token; demo seed là ngoại lệ phát triển, không là chính sách sản xuất. Access token trong localStorage còn rủi ro XSS; thu hồi phiên không bảo đảm mọi service bỏ token còn hạn ngay. Không tuyên bố hệ thống đạt chuẩn an toàn sản xuất.

Nguồn và lệnh tái hiện: [RBAC.md](RBAC.md), kịch bản web [rbac-coverage.md](../../../btl-frontend/docs/kich-ban/rbac-coverage.md), `packages/nest-common/src/guards/roles.guard.ts`, `permissions.ts`, `base.service.ts`; identity `service/src/auth.ts`, `credentials.ts`.

## 9. Backend NestJS

Một request ở service Node đi qua guard → ValidationPipe → controller → service/repository. Dependency injection nối Repository và lớp nghiệp vụ; `bootstrapService` tạo app, prefix `/api/v1`, Swagger, context request và định dạng phản hồi. DTO dùng class-validator; pipe bật whitelist, forbidNonWhitelisted và transform. API từ chối trường không khai thay vì nhận dict tự do ở endpoint có DTO.

TransformInterceptor bọc đáp án `{success,data,requestId}`. AllExceptionsFilter đổi lỗi thành RFC 9457 problem+json với code; web dịch theo code và giữ requestId. Repository gom thay đổi dữ liệu, nhật ký chuỗi băm và outbox trong transaction của service. Không gọi nhật ký decision là hash-chain: hiện nó lưu kết quả/vết và phát sự kiện nghiệp vụ.

Ví dụ phần TV1: auth/register/login/refresh dùng DTO; JwtAuthGuard đặt user từ token, RolesGuard kiểm @RequirePermission; người dùng không tự cấp organizationId/vai trò bằng body. Các đoạn kiểm phạm vi thực thể vẫn cần kiểm trên stack theo BR-A01, không chỉ chứng minh một guard tồn tại.

**TV2, TV3, TV4, TV5, TV6 bổ sung:** endpoint chính của phần mình, DTO, quy tắc 4xx và test. Ghi riêng adapter/mô phỏng còn dùng; không viết luồng ngân hàng hay chấm tự động đã hoàn chỉnh khi chưa có kết nối. Không sửa các service để làm đẹp số liệu báo cáo.

Nguồn: `packages/nest-common/src/bootstrap.ts`, `problem.ts`, `filters/all-exceptions.filter.ts`, `interceptors/transform.interceptor.ts`, `repository.ts`; identity `service/src/dto.ts`, `auth.ts`.

### Rà lại các điểm lệch mã trước khi ghép

| Điểm ở phụ lục A TV1-ON-TAP | Cách xử lý trong bản này |
| --- | --- |
| L1, L2: chấm tự động, chi tiền | Giữ là chưa nối; execution không có client decision; payment mặc định ném UPSTREAM_UNAVAILABLE |
| L4: decision không gọi ai | Sửa: có truy vấn identity lấy quyền; vẫn không gọi ngược execution |
| L6, L8: trần tiền/làm tròn | Decision MAX_CONTRACT_VND mặc định 100 tỷ; chassis 1.000 tỷ. Chưa đồng nhất. Không lặp mô tả làm tròn 0,01 triệu đã cũ |
| L12, L13: kiểm toán | Audit kiểm bản sao và neo của nó; decision chưa ghi chuỗi nhật ký chung. Không coi mọi thao tác đều có hash-chain |
| L17: API ngoại lệ | Chưa xác nhận trên service thật; các controller ngoại lệ nằm trong mock, không quảng bá như tính năng hoàn tất |
| L18: signing bù tên/ruleSet | Mã contract/signing đã bỏ khoản bù cũ; không chép mô tả lỗi cũ ở E2E_KET_QUA thành trạng thái hiện tại |
| L16 và báo cáo web cũ | Dùng 510 test/coverage vừa chạy; không tái dùng số endpoint/test lịch sử làm số mới |
| L3, L14, L19, L21 | Không đưa thí nghiệm lỗi, retry hoặc số trang chương cũ vào bản LTWNC như số đã đo lại; lỗi trùng nhãn F1–F4 thuộc báo cáo Microservices cần TV6 rà |

Các điểm còn lại về người nhận thông báo, consumer và nhãn planned không được dùng để khẳng định đã hoàn tất luồng. Bảng này không thay bản rà soát toàn bộ các service ở [TV1-ON-TAP.md](TV1-ON-TAP.md).

## 10. Phân công

| Thành viên | Phần được giao theo kế hoạch | Phần cần tự xác nhận |
| --- | --- | --- |
| TV1 — Nguyễn Tiến Tuấn | Nhóm trưởng, chassis, gateway, identity, nền web, CI, ghép báo cáo | Bằng chứng RBAC thật, sản phẩm nộp và các lệch đề |
| TV2 — Bùi Duy Tuấn Anh | Hợp đồng, form, rà soát, số hoá | Nội dung mục 3, 4, 7 của mình |
| TV3 — Lê Hải Anh | Ký và xác minh | Nội dung mục 4, 7, 9 của mình |
| TV4 — Nguyễn Quốc Cường | Thực hiện, chứng từ, tranh chấp | Nội dung mục 5–7 và kết nối chấm |
| TV5 — Nguyễn Trọng Trường | Decision và payment | Kiểu/luật/tiền, giới hạn backend và duyệt chi |
| TV6 — Trần Anh Sáng | Audit, thông báo, độ tin cậy | Hiệu năng, chất lượng, số đo và ảnh đúng nguồn |

Đây là phân công, không phải số đo công sức thực tế. Số commit/dòng của tài liệu DONG_GOP có thời điểm chốt và cách loại trùng riêng; không tự đổi thành phần trăm đóng góp. **Cả nhóm bổ sung:** tỷ lệ thống nhất, phần nhận hỗ trợ, việc kiểm thử/rà soát không thể hiện bằng commit.

Trước nộp cần bìa/mục lục/tài liệu tham khảo, video demo 5–10 phút, tên repo theo mẫu đề và xác nhận giới hạn nhóm. Chưa có bằng chứng mới của các mục này trong phiên; không tự điền link hoặc thời lượng giả.

## Ước lượng dung lượng

Số đếm được cập nhật bằng lệnh Python tách khoảng trắng, không phải số trang PDF đã dàn. Bản này dành tối đa 8 trang nội dung bổ sung theo bảng đầu; cần cắt lại nếu ảnh hoặc nội dung nhóm làm vượt 20 trang. Các ảnh chỉ được liên kết, không chèn cả bộ ảnh vào quyển.

<!-- size-summary -->
Bản hiện tại: khoảng **3,807 đơn vị** (tách bằng khoảng trắng), **7.6 trang chữ**; một sơ đồ và hai ảnh dự kiến cộng 1,5 trang, tổng khoảng **9.1 trang**. Dự phòng tối đa 8 trang bổ sung của nhóm: khoảng **17.1/20 trang**, chưa dàn PDF.
