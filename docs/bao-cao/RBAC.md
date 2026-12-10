# Kiểm tra phân quyền nhiều lớp — 03/12/2026

**Đã chạy trên stack thật** ngày 03/12/2026 (03:21 UTC): stack `scwb` dựng từ `main` của repo cha và bảy service (commit trong phụ lục), gateway ở cổng 3010, dữ liệu `seed-demo.mjs`, script ở `core/rbac-check` (`b31b6dc`). Kết quả: **104 PASS, 0 FAIL, 8 BLOCKED, 0 NOT_RUN**. Không dòng nào cho thấy service cho qua sai. Tám dòng BLOCKED là do dữ liệu mẫu thiếu điều kiện đối chứng (xem mục "Còn thiếu"), không phải bằng chứng đạt. Lần thử trước đó (02:48 UTC, phiên không có Docker) chỉ có 14 NOT_RUN và đã được thay bằng lần chạy này.

| Bằng chứng | Đạt | Không đạt | Chưa chạy / bị chặn | Có thể kết luận |
| --- | ---: | ---: | ---: | --- |
| Gateway và 7 service thật (401 token, 403 vai trò, tách tổ chức) | 104 | 0 | 8 BLOCKED | Các ca đã chạy đều chặn đúng; tám ca chưa kết luận vì thiếu dữ liệu mẫu |
| Unit test bộ kiểm tra, transport giả | 10 | 0 | 0 | Bộ kiểm tra phát hiện rò dữ liệu, thiếu đối chứng, thiếu seed và quyền đã thu hồi |
| Web, bộ RBAC với renderWithApp + MSW | 30 | 0 | 0 | Đăng ký route, menu 9 vai trò, chặn URL và thu hồi quyền hoạt động trong test |
| Web, toàn bộ pnpm check | 510 | 0 | 0 | Không có test cũ bị xoá; coverage vượt ngưỡng 65% |

Không gộp các số trên thành tổng số ca bảo mật trên hệ thật. Lần chạy thật không phát hiện lỗi phân quyền ở service nào; điều này chỉ nói về các route và vai trò có trong bảng, không có nghĩa mọi service đã an toàn.

## Nhánh và nguồn kiểm tra

- Backend: `core/rbac-check`, commit `b31b6dcdc6d40da29303c1aa15b9a49e534a1de5`, từ `origin/base` tại `c39d365`. Các tệp script nằm trên nhánh này, chưa gộp vào `base`/`main`.
- Web: `feat/rbac-coverage`, commit `8c62bb2bc4d25d6b2b206d0371c95079620cc58b`, từ `origin/main` tại `43342e6`.
- Báo cáo này ở `docs/ltwnc-report`, từ `origin/main` tại `06e8d46`. Không cherry-pick mã nền vào nhánh tài liệu.
- Tuyến: OpenAPI từng sibling; quyền: `x-permission` hoặc decorator thật `@RequirePermission`, đối chiếu danh mục backend. Lúc chạy, grant lấy từ ma trận quản trị hiện hành; không coi grant mặc định là quyền chắc chắn của tài khoản.

Danh mục backend và identity có 9 vai trò, 13 nhóm, 81 quyền. Danh mục nền web hiện có 9 vai trò, 11 nhóm, 75 quyền; fixture effective web có thêm các quyền service. Đây là chỗ cần đồng bộ qua luồng core, không sửa packages trong nhánh tính năng. Runtime web đọc ma trận identity, không dùng tên vai trò để vượt grant hiện hành.

## Những điểm đã chỉnh ở web

| Điểm | Trước | Sau | Phạm vi kết luận |
| --- | --- | --- | --- |
| `/contracts/:id/digitize` | Bảng route rơi về `contracts:read`; HOC của trang đã kiểm `contracts:digitize` | Route kiểm `contracts:digitize` trước khi dựng trang | Củng cố kiểm route, không phải bằng chứng backend từng cho phép số hoá trái phép |
| `/approvals` | Hai khai báo; khai báo đầu `payments:transfer` che khai báo `contracts:read` | Giữ quyền đang có hiệu lực `payments:transfer`, bỏ bản trùng, khai báo cả route tham số | Không đổi hành vi duyệt chi |
| Các trang chỉ cần đăng nhập | Thiếu mục tường minh, dựa vào mặc định cho qua | `null` ghi rõ miễn quyền riêng, vẫn đi qua RequireAuth | Không phải trang công khai |
| `/audit/notifications` | Chưa có mục riêng | Khai báo authenticated-only như controller `/notifications` | Không tạo khoá quyền ngoài hợp đồng |

Bảy trang công khai: `/login`, `/register`, `/auth/callback`, `/forgot-password`, `/reset-password`, `/accept-invitation`, `/public/verify`. Test đọc chính bảng router runtime; route mới thiếu khai báo làm test đỏ. Với mỗi vai trò, test vừa đối chiếu danh sách đích menu, vừa mở menu thật của AppLayout, vừa gõ thẳng một route bị cấm. Ca thu hồi quyền nhận ma trận mới qua MSW và chặn trang đang mở.

## Lệnh đã chạy

Môi trường: Linux, Node v22.23.3, pnpm 12.14.0. Lệnh Node nặng giới hạn hai CPU bằng `taskset -c 0,1`; đặt `RAYON_NUM_THREADS=2 UV_THREADPOOL_SIZE=2 VITEST_MAX_WORKERS=2` khi chạy web.

| Lệnh | Kết quả |
| --- | --- |
| Backend: `node --test scripts/check-rbac.test.mjs` | 10 đạt, 0 bỏ qua |
| Backend: `pnpm lint` | Exit 0; phạm vi ESLint cấu hình là packages/service/gateway. Script mjs được kiểm qua node:test |
| Backend: `pnpm exec prettier --check scripts/check-rbac.mjs scripts/check-rbac.test.mjs scripts/rbac-contracts.mjs package.json` | Exit 0; không chạy Prettier lên tài liệu |
| Backend: `node scripts/check-rbac.mjs --plan` | Exit 0; đọc được 14 binding OpenAPI/quyền; không gọi HTTP |
| Backend: `node scripts/check-rbac.mjs --no-bootstrap` (phiên không Docker) | Exit 1; 14 NOT_RUN vì gateway không kết nối được |
| Backend, stack thật `scwb`: `node scripts/check-rbac.mjs http://127.0.0.1:3010/api/v1` | Exit 1 do 8 BLOCKED; 104 PASS, 0 FAIL. Stack tắt bằng `docker compose -p scwb down -v` ngay sau khi lưu bảng |
| Web: `pnpm test src/features/quality/rbac-coverage.test.tsx` | 30 đạt |
| Web: `pnpm check` | Exit 0: typecheck, lint, format, coverage, build; 78 tệp, 510 test đạt |
| Web: `pnpm check:budget` | Exit 0; 155 chunk JS/CSS; entry JS 79,71 KiB gzip; vendor-antd 370,42 KiB gzip |
| Web: `pnpm check:base` | Exit 0; không sửa phần nền ngoài ngoại lệ navConfig đã cho phép |

Lệnh check:base chạy với biến môi trường Git đổi URL SSH sang HTTPS trong riêng tiến trình để cập nhật origin/base; không sửa remote hoặc cấu hình Git trong repo. CI chưa chạy vì chưa push. Coverage chỉ đo tập logic được khai báo trong vite.config.ts, không phải toàn bộ JSX và mọi package.

## Còn thiếu sau lần chạy thật

Tám dòng BLOCKED cần thêm dữ liệu mẫu, không cần sửa service:

| Dòng | Thiếu gì | Ai bổ sung |
| --- | --- | --- |
| identity, đăng nhập FINANCE_APPROVER | Seed không có tài khoản kế toán bên mua | TV1, seed nền (luồng `core/` → `base`) |
| contract, signing, execution: đọc chéo tổ chức | Không có tài khoản có quyền đọc ở một tổ chức ngoài cả hai bên hợp đồng | TV1, seed nền |
| decision `GET /decisions/{milestoneId}` | Chưa có lần chấm đã lưu cho mốc của hợp đồng thử; execution chưa gọi `POST /evaluations` | TV4 (nối execution → decision), hoặc truyền mã thật bằng `--fixtures` |
| payment `GET /payment-orders`, `GET /payment-orders/{id}` | Không vai trò seed nào được cấp quyền đọc lệnh chi, và chưa có lệnh chi nào | TV5 |
| audit `GET /audit-entries` | Cần một bản ghi của tổ chức khác và một danh sách lọc theo tổ chức không rỗng | TV6 |

Bổ sung xong thì chạy lại đúng lệnh trong mục "Lệnh đã chạy" trên một stack dùng một lần, thay phụ lục bằng bảng mới. Không điền facts hay lệnh chi giả để làm xanh.

Kịch bản web: [rbac-coverage.md](../../../btl-frontend/docs/kich-ban/rbac-coverage.md). Ảnh có sẵn của lần triển khai trước nằm trong `btl-frontend/docs/kich-ban/anh/permission-admin*`; chưa chụp lại trong phiên này, không xem là bằng chứng stack hiện tại.

# Phụ lục: đầu ra lần chạy thật trên stack scwb

Thời điểm UTC: 2026-12-03T03:21:03.913Z. Gateway: http://127.0.0.1:3010/api/v1. Chế độ: live.

Phiên bản ma trận quyền: 0.

| Service | Commit | Working tree |
| --- | --- | --- |
| identity | 1022412941466c8dca12452e525207a10ea48593 | clean |
| contract | 2d72399385205b3735e28a5b9c532b2dec6edda4 | clean |
| signing | a271b7edc74ddd2b045f881cb93745ebd51b04e9 | clean |
| execution | afe30013dbe5d1411308c3bce61a6b959e6c255c | clean |
| decision | f4b41886a107bdcf00cda3fcb239cb2367c19480 | clean |
| payment | 25e66ba09435792c739f0960cfb75c0aa67169f7 | clean |
| audit | 98aae828f0a6146c45a5bb5c6a7aff5a43d936e1 | clean |

| Service | Route | Vai trò / ca | Mong đợi | Thực tế | Kết quả | Ghi chú |
| --- | --- | --- | --- | --- | --- | --- |
| identity | /auth/demo-login | precondition | known authorized fixture | unavailable | BLOCKED | No seed account with role FINANCE_APPROVER |
| identity | GET /permissions/matrix | no token | 401 | 401 | PASS | packages/nest-common/src/permissions.controller.ts:54; AUTHENTICATION_REQUIRED; 8becc357-fadf-4560-b82e-30c7f9439c73 |
| identity | GET /permissions/matrix | forged token | 401 | 401 | PASS | packages/nest-common/src/permissions.controller.ts:54; INVALID_SESSION; 0d26453c-551e-44c9-b6de-1508f5dae880 |
| identity | GET /permissions/matrix | CONTRACT_OWNER | 403 | 403 | PASS | administration:update; Forbidden; 2a3ece72-a5a2-4b63-b32f-ea5d5f6e9eb0 |
| identity | GET /permissions/matrix | SUPPLIER | 403 | 403 | PASS | administration:update; Forbidden; 513966c0-9cbb-447e-b893-7b729d8aca61 |
| identity | GET /permissions/matrix | ORG_ADMIN | 403 | 403 | PASS | administration:update; Forbidden; 5ab7525f-43d7-4510-a4f9-d9e154970e5f |
| identity | GET /permissions/matrix | ADMIN_AUDITOR | 403 | 403 | PASS | administration:update; Forbidden; 40683ae2-d160-412e-9d01-2cb69f7f5694 |
| identity | GET /permissions/matrix | AUDITOR | 403 | 403 | PASS | administration:update; Forbidden; d94c0ecb-0787-4d48-9141-74cd42602a20 |
| identity | GET /permissions/matrix | SYSTEM_ADMIN | 200 | 200 | PASS | positive read; administration:update; 5a230619-0ab9-4529-b4b3-157bd695b4b2 |
| identity | POST /auth/invitations | no token | 401 | 401 | PASS | ../btl-backend-identity/service/src/auth.ts:1067; AUTHENTICATION_REQUIRED; d1143a60-9b4c-49f8-85ef-8b85a508aee3 |
| identity | POST /auth/invitations | forged token | 401 | 401 | PASS | ../btl-backend-identity/service/src/auth.ts:1067; INVALID_SESSION; 18798a03-f009-4654-a5c6-d66fab10d97a |
| identity | POST /auth/invitations | CONTRACT_OWNER | 403 | 403 | PASS | users:create; PERMISSION_DENIED; a3e76ec6-6ceb-4669-af3f-f415e981776d |
| identity | POST /auth/invitations | SUPPLIER | 403 | 403 | PASS | users:create; PERMISSION_DENIED; 89a3e795-e587-46d3-949e-daedf23c4a45 |
| identity | POST /auth/invitations | ADMIN_AUDITOR | 403 | 403 | PASS | users:create; PERMISSION_DENIED; 14a86ea7-062a-49cd-8bfb-adc5e3601808 |
| identity | POST /auth/invitations | AUDITOR | 403 | 403 | PASS | users:create; PERMISSION_DENIED; b75c904f-f609-41cf-9da1-82b7abe31b40 |
| contract | GET /contracts | no token | 401 | 401 | PASS | ../btl-backend-contract/service/src/contracts/contracts.controller.ts:38; AUTHENTICATION_REQUIRED; 578deb0a-48c3-4933-8c22-823b51a32ddf |
| contract | GET /contracts | forged token | 401 | 401 | PASS | ../btl-backend-contract/service/src/contracts/contracts.controller.ts:38; INVALID_SESSION; c7598ead-24f0-4549-b51c-aa2a51ec60c4 |
| contract | GET /contracts | SYSTEM_ADMIN | 403 | 403 | PASS | contracts:read; PERMISSION_DENIED; 61fc6114-c04d-47dd-9a6d-73a47ae3071d |
| contract | GET /contracts | ORG_ADMIN | 403 | 403 | PASS | contracts:read; PERMISSION_DENIED; 845ea401-8648-480c-97c1-227fd1bdcd7e |
| contract | GET /contracts | AUDITOR | 403 | 403 | PASS | contracts:read; PERMISSION_DENIED; 8cf852eb-3d00-4771-a61d-acb83c4fd22d |
| contract | GET /contracts | CONTRACT_OWNER | 200 | 200 | PASS | positive read; contracts:read; 37bb728c-f30e-42f2-b44b-99d0cc08fa07 |
| contract | GET /contracts | SUPPLIER | 200 | 200 | PASS | positive read; contracts:read; 21db861a-e41a-4a42-98d7-cec1f0572227 |
| contract | GET /contracts | ADMIN_AUDITOR | 200 | 200 | PASS | positive read; contracts:read; 2fe5569e-f2ac-4a8e-a6c9-78c480740153 |
| contract | POST /contracts | no token | 401 | 401 | PASS | ../btl-backend-contract/service/src/contracts/contracts.controller.ts:32; AUTHENTICATION_REQUIRED; d67ee521-8bbe-4111-b4d8-18aca1b4e34c |
| contract | POST /contracts | forged token | 401 | 401 | PASS | ../btl-backend-contract/service/src/contracts/contracts.controller.ts:32; INVALID_SESSION; 2411e786-bb2a-411c-87cc-c04ae69f0b1a |
| contract | POST /contracts | SUPPLIER | 403 | 403 | PASS | contracts:draft-write; PERMISSION_DENIED; f9f05d3d-45c1-4210-b0f2-6fc8f0c921c0 |
| contract | POST /contracts | SYSTEM_ADMIN | 403 | 403 | PASS | contracts:draft-write; PERMISSION_DENIED; b2adb33c-82fa-46ea-88c6-a4b85f229166 |
| contract | POST /contracts | ORG_ADMIN | 403 | 403 | PASS | contracts:draft-write; PERMISSION_DENIED; f9657055-53a1-4cf9-86b5-86b74cb153a2 |
| contract | POST /contracts | ADMIN_AUDITOR | 403 | 403 | PASS | contracts:draft-write; PERMISSION_DENIED; 01ce51fb-d727-4c7b-aeba-3b6efcde6222 |
| contract | POST /contracts | AUDITOR | 403 | 403 | PASS | contracts:draft-write; PERMISSION_DENIED; fe07619b-b6e0-44aa-b773-bfe0e382951a |
| signing | GET /signing-sessions | no token | 401 | 401 | PASS | ../btl-backend-signing/service/src/signing.controller.ts:46; AUTHENTICATION_REQUIRED; 87cb568f-8cc7-40bb-814e-814d364ea634 |
| signing | GET /signing-sessions | forged token | 401 | 401 | PASS | ../btl-backend-signing/service/src/signing.controller.ts:46; INVALID_SESSION; f443c185-8bfe-47e4-8742-49b5290d6ed0 |
| signing | GET /signing-sessions | SYSTEM_ADMIN | 403 | 403 | PASS | signing:verify; PERMISSION_DENIED; a3724771-245e-4064-93cb-2de02ce409b2 |
| signing | GET /signing-sessions | ORG_ADMIN | 403 | 403 | PASS | signing:verify; PERMISSION_DENIED; 18d4c6e8-cb90-4343-88ca-d3b46a55c6a7 |
| signing | GET /signing-sessions | AUDITOR | 403 | 403 | PASS | signing:verify; PERMISSION_DENIED; 0ed0f818-48c4-44bb-9d59-ae2033447983 |
| signing | GET /signing-sessions | CONTRACT_OWNER | 200 | 200 | PASS | positive read; signing:verify; ac3626b3-9729-42ed-ab98-6cd46f8afe73 |
| signing | GET /signing-sessions | SUPPLIER | 200 | 200 | PASS | positive read; signing:verify; 3d9d0b8c-3a32-4a54-a228-ac15204793c9 |
| signing | GET /signing-sessions | ADMIN_AUDITOR | 200 | 200 | PASS | positive read; signing:verify; c6a926b3-1aff-454c-a4a6-4ec65aba3567 |
| signing | POST /signing-sessions | no token | 401 | 401 | PASS | ../btl-backend-signing/service/src/signing.controller.ts:35; AUTHENTICATION_REQUIRED; 7939c679-cc9f-49bf-aa23-04f9a4dc50f4 |
| signing | POST /signing-sessions | forged token | 401 | 401 | PASS | ../btl-backend-signing/service/src/signing.controller.ts:35; INVALID_SESSION; 24433730-30cd-4bd4-8534-bd9c4ed80ff5 |
| signing | POST /signing-sessions | SYSTEM_ADMIN | 403 | 403 | PASS | signing:sign; PERMISSION_DENIED; e382fbad-4689-42c2-95b9-588665a2be9b |
| signing | POST /signing-sessions | ORG_ADMIN | 403 | 403 | PASS | signing:sign; PERMISSION_DENIED; a87561d6-c989-4535-b09b-8e5675bb594b |
| signing | POST /signing-sessions | ADMIN_AUDITOR | 403 | 403 | PASS | signing:sign; PERMISSION_DENIED; d30d26c4-841b-46b0-ac4e-df4d2675585a |
| signing | POST /signing-sessions | AUDITOR | 403 | 403 | PASS | signing:sign; PERMISSION_DENIED; f795bdee-11c2-400f-8129-30f56bbf14ef |
| execution | GET /executions | no token | 401 | 401 | PASS | openapi:x-permission; AUTHENTICATION_REQUIRED; bbbfda6f-03c2-4418-996f-6e530e8e2f61 |
| execution | GET /executions | forged token | 401 | 401 | PASS | openapi:x-permission; INVALID_SESSION; c7fd421b-506f-4b0f-98bf-3907c491225b |
| execution | GET /executions | SYSTEM_ADMIN | 403 | 403 | PASS | contracts:read; PERMISSION_DENIED; ed606879-0a9e-4ace-a8f8-4ed857bdbb35 |
| execution | GET /executions | ORG_ADMIN | 403 | 403 | PASS | contracts:read; PERMISSION_DENIED; 6129bc38-f8ab-4fdd-8902-23d0f9404a2f |
| execution | GET /executions | AUDITOR | 403 | 403 | PASS | contracts:read; PERMISSION_DENIED; 33c8ff1f-2255-42f0-83c2-06e1dbe89f8d |
| execution | GET /executions | CONTRACT_OWNER | 200 | 200 | PASS | positive read; contracts:read; 0202ef99-e693-4c38-96d7-e5db86f8d700 |
| execution | GET /executions | SUPPLIER | 200 | 200 | PASS | positive read; contracts:read; 2720e666-f5e9-4871-acb9-97bca6e306ff |
| execution | GET /executions | ADMIN_AUDITOR | 200 | 200 | PASS | positive read; contracts:read; 0e7ae6b7-cbb9-43b3-9dba-23f4d9c3c8a6 |
| execution | POST /contract-imports | no token | 401 | 401 | PASS | openapi:x-permission; AUTHENTICATION_REQUIRED; 2251a6a8-43d3-47f6-9cfc-b9295a097a0a |
| execution | POST /contract-imports | forged token | 401 | 401 | PASS | openapi:x-permission; INVALID_SESSION; 995386ed-4a63-42dd-a93d-b02575e1c49d |
| execution | POST /contract-imports | CONTRACT_OWNER | 403 | 403 | PASS | contract-imports:create; PERMISSION_DENIED; 9b322c56-fc24-43bf-a0bc-8516de9d3d5b |
| execution | POST /contract-imports | SUPPLIER | 403 | 403 | PASS | contract-imports:create; PERMISSION_DENIED; b5c4e6c5-ec41-4b89-8697-caca5180e077 |
| execution | POST /contract-imports | ORG_ADMIN | 403 | 403 | PASS | contract-imports:create; PERMISSION_DENIED; 527a303d-9667-4b5d-a72b-88c0b6430997 |
| execution | POST /contract-imports | ADMIN_AUDITOR | 403 | 403 | PASS | contract-imports:create; PERMISSION_DENIED; d6d05009-5315-40de-bdd2-c964bbf896b8 |
| execution | POST /contract-imports | AUDITOR | 403 | 403 | PASS | contract-imports:create; PERMISSION_DENIED; bd9ff651-f9a4-438e-8bdc-7d9b138838da |
| decision | GET /rule-sets | no token | 401 | 401 | PASS | openapi:x-permission; AUTHENTICATION_REQUIRED; a2d3c636-9103-44d8-bfdd-36ec804c6603 |
| decision | GET /rule-sets | forged token | 401 | 401 | PASS | openapi:x-permission; INVALID_SESSION; 2e7a6144-3aa3-4c4a-a0dc-b46aa764c7f7 |
| decision | GET /rule-sets | SUPPLIER | 403 | 403 | PASS | engine:read; PERMISSION_DENIED; 6eb8d49b-8a1d-4df6-b246-291013b04f92 |
| decision | GET /rule-sets | SYSTEM_ADMIN | 403 | 403 | PASS | engine:read; PERMISSION_DENIED; b0e481ae-998f-4094-8cf8-4eb239ab0491 |
| decision | GET /rule-sets | ORG_ADMIN | 403 | 403 | PASS | engine:read; PERMISSION_DENIED; 34146055-85f3-4a05-bcc7-64b80958bf87 |
| decision | GET /rule-sets | AUDITOR | 403 | 403 | PASS | engine:read; PERMISSION_DENIED; e428005d-6c97-4b4f-9d46-a2752c672ccb |
| decision | GET /rule-sets | CONTRACT_OWNER | 200 | 200 | PASS | positive read; engine:read; 63efb353-c373-4f8a-bb23-d218e132494b |
| decision | GET /rule-sets | ADMIN_AUDITOR | 200 | 200 | PASS | positive read; engine:read; cb708fc1-1572-4144-857f-c88028db718b |
| decision | POST /evaluations | no token | 401 | 401 | PASS | openapi:x-permission; AUTHENTICATION_REQUIRED; 18a26c70-5589-47df-9738-fad28c591a50 |
| decision | POST /evaluations | forged token | 401 | 401 | PASS | openapi:x-permission; INVALID_SESSION; 72511a31-74b3-4357-acf1-5b7f450e9d8f |
| decision | POST /evaluations | SUPPLIER | 403 | 403 | PASS | engine:evaluate; PERMISSION_DENIED; d12ab9fb-da28-498d-b0c1-978cebcf23a1 |
| decision | POST /evaluations | SYSTEM_ADMIN | 403 | 403 | PASS | engine:evaluate; PERMISSION_DENIED; 9a25ae41-56fa-4e95-8130-7958adc22b09 |
| decision | POST /evaluations | ORG_ADMIN | 403 | 403 | PASS | engine:evaluate; PERMISSION_DENIED; a4b9f004-9abc-44c7-bbb8-20e25a77de59 |
| decision | POST /evaluations | AUDITOR | 403 | 403 | PASS | engine:evaluate; PERMISSION_DENIED; 26dacda0-01df-41ff-aec1-907e834f7dd8 |
| payment | GET /payment-orders | no token | 401 | 401 | PASS | openapi:x-permission; AUTHENTICATION_REQUIRED; 8c6facfd-6df4-4682-bab5-046a2ecc0fe0 |
| payment | GET /payment-orders | forged token | 401 | 401 | PASS | openapi:x-permission; INVALID_SESSION; 47d4a365-7000-45fd-92ab-896209cf9116 |
| payment | GET /payment-orders | CONTRACT_OWNER | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; 0c48293d-b4ca-4f3a-a7dc-5afde2d73f02 |
| payment | GET /payment-orders | SUPPLIER | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; 90287056-d8b1-496b-95db-5bb05abbac75 |
| payment | GET /payment-orders | SYSTEM_ADMIN | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; 483d08c9-b107-4ec7-9a91-310e4954fc52 |
| payment | GET /payment-orders | ORG_ADMIN | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; 54d12b13-8d15-4799-b482-126fc080124a |
| payment | GET /payment-orders | ADMIN_AUDITOR | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; a4cde552-b2ca-422d-ad01-6092f33fafa6 |
| payment | GET /payment-orders | AUDITOR | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; 115155d0-993a-42d7-8d51-4449a5179f93 |
| payment | GET /payment-orders | precondition | known authorized fixture | unavailable | BLOCKED | No seeded role granted this read |
| payment | POST /payment-orders | no token | 401 | 401 | PASS | openapi:x-permission; AUTHENTICATION_REQUIRED; 18de2ae4-c546-4d07-9962-aed28cd108d3 |
| payment | POST /payment-orders | forged token | 401 | 401 | PASS | openapi:x-permission; INVALID_SESSION; 87591b14-6a9d-40e5-9fa1-13c85c73218b |
| payment | POST /payment-orders | CONTRACT_OWNER | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; 017324b5-f503-4f50-8b24-6b3c3c250273 |
| payment | POST /payment-orders | SUPPLIER | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; b87b3d1d-fdf1-4b11-87bf-b2bd77136bf3 |
| payment | POST /payment-orders | SYSTEM_ADMIN | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; dbc0a65e-c639-4e5d-83d6-bec64c6dbbd0 |
| payment | POST /payment-orders | ORG_ADMIN | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; edf142da-d50c-4f5f-a996-82637a35b639 |
| payment | POST /payment-orders | ADMIN_AUDITOR | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; e63456c3-d35c-456b-9824-1addb04a36ad |
| payment | POST /payment-orders | AUDITOR | 403 | 403 | PASS | payments:transfer; PERMISSION_DENIED; 73e088aa-795a-4591-b5a4-6ad419f5e01b |
| audit | GET /audit-entries | no token | 401 | 401 | PASS | ../btl-backend-audit/service/src/audit-controller.ts:19; AUTHENTICATION_REQUIRED; 09ed9387-a783-4ec6-8ef5-a61b842f161b |
| audit | GET /audit-entries | forged token | 401 | 401 | PASS | ../btl-backend-audit/service/src/audit-controller.ts:19; INVALID_SESSION; 37871222-ee02-4c32-b9ad-28c9e2900ece |
| audit | GET /audit-entries | CONTRACT_OWNER | 403 | 403 | PASS | audit-entries:read; PERMISSION_DENIED; a0f681c8-e6cc-4c49-b6d6-7c44419f6737 |
| audit | GET /audit-entries | SUPPLIER | 403 | 403 | PASS | audit-entries:read; PERMISSION_DENIED; d150e215-8c5d-4252-9f9c-97fb650cdae1 |
| audit | GET /audit-entries | SYSTEM_ADMIN | 403 | 403 | PASS | audit-entries:read; PERMISSION_DENIED; a53ab0a9-0d10-4d29-bf51-7d02efa716c9 |
| audit | GET /audit-entries | ORG_ADMIN | 403 | 403 | PASS | audit-entries:read; PERMISSION_DENIED; eaaebd27-d641-4cc4-8dbb-b3af448dd51a |
| audit | GET /audit-entries | ADMIN_AUDITOR | 200 | 200 | PASS | positive read; audit-entries:read; b03e6681-bb61-4bac-ad3a-95312c7f0fba |
| audit | GET /audit-entries | AUDITOR | 200 | 200 | PASS | positive read; audit-entries:read; d7d91314-5d54-4c47-a842-191ee8164ecd |
| audit | POST /audit/anchors | no token | 401 | 401 | PASS | ../btl-backend-audit/service/src/audit-controller.ts:45; AUTHENTICATION_REQUIRED; aee0c3d8-9f6b-4918-b763-9031c0f94a1d |
| audit | POST /audit/anchors | forged token | 401 | 401 | PASS | ../btl-backend-audit/service/src/audit-controller.ts:45; INVALID_SESSION; 7370a0f4-d68e-494f-9f47-59b36a66c738 |
| audit | POST /audit/anchors | CONTRACT_OWNER | 403 | 403 | PASS | anchors:write; PERMISSION_DENIED; c3c6d5b5-8137-46e1-ad7b-0ae4e5c6855e |
| audit | POST /audit/anchors | SUPPLIER | 403 | 403 | PASS | anchors:write; PERMISSION_DENIED; 3b2fe462-c05e-4e12-a8b9-88e4d0c259c9 |
| audit | POST /audit/anchors | ORG_ADMIN | 403 | 403 | PASS | anchors:write; PERMISSION_DENIED; e4708895-cedf-4389-9095-6ca7df86e89f |
| audit | POST /audit/anchors | ADMIN_AUDITOR | 403 | 403 | PASS | anchors:write; PERMISSION_DENIED; 68369779-f12c-49ae-aab5-dd08c4ffe6c3 |
| audit | POST /audit/anchors | AUDITOR | 403 | 403 | PASS | anchors:write; PERMISSION_DENIED; 5fe92259-719c-48fe-ada5-ff95352b3f80 |
| contract | GET /contracts/B010-2026-0008 | precondition | known authorized fixture | unavailable | BLOCKED | No permitted seed account outside both contract parties |
| signing | GET /signing-sessions/adcef5cf-34c8-4208-86ef-754b094cc663 | precondition | known authorized fixture | unavailable | BLOCKED | No permitted seed account outside both contract parties |
| execution | GET /executions/B010-2026-0008 | precondition | known authorized fixture | unavailable | BLOCKED | No permitted seed account outside both contract parties |
| decision | GET /decisions/{milestoneId} | precondition | known authorized fixture | unavailable | BLOCKED | Missing owned record or authorized same-organization actor |
| payment | GET /payment-orders/{id} | precondition | known authorized fixture | unavailable | BLOCKED | Missing owned record or authorized same-organization actor |
| audit | GET /audit-entries | precondition | known authorized fixture | unavailable | BLOCKED | Need a global foreign record, non-empty scoped control and explicit organization metadata |
| identity | POST /auth/users/u-supplier/password | ORG_ADMIN; other organization | 403/404 | 404 | PASS | Last scope probe: a vulnerable service may change the demo password; use only the disposable scwb stack; USER_NOT_FOUND; f32bfadf-71c5-45ec-938d-57c14f0e6bc7 |

Tổng: 104 PASS; 0 FAIL; 8 BLOCKED; 0 NOT_RUN.
BLOCKED/NOT_RUN không phải bằng chứng quyền đã đạt. Bất kỳ dòng không PASS ở chế độ live đều làm lệnh thoát 1.

