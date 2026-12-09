# Smart Contract Workflow — Backend

Backend quản lý vòng đời hợp đồng: định danh, hợp đồng, ký, thực hiện mốc, đánh giá, chi tiền
và kiểm toán. Dự án dùng trong BTL **Microservices** và cung cấp API cho phần **Web nâng cao**.

Repo này chứa hạ tầng NestJS/TypeScript dùng chung, hợp đồng dữ liệu và khuôn service.
Nhánh `main` có thêm API Gateway và cấu hình chạy toàn hệ; mỗi service nghiệp vụ có repo riêng.

- [Bản đồ repo và minh chứng kiến trúc](docs/BAN_DO_MINH_CHUNG.md).
- [Hệ thống, API, dữ liệu và triển khai](docs/HE_THONG.md).
- [Nguồn gốc và phạm vi kế thừa](docs/NGUON_GOC.md).
- [Giao diện web](https://github.com/Tunhoclaptrinh/smart-contract-web).

## Các repo của hệ thống

| Repo | Trách nhiệm và mã chi tiết |
| --- | --- |
| [smart-contract-services](https://github.com/Tunhoclaptrinh/smart-contract-services) | Chassis dùng chung; gateway/compose trên `main` |
| [smart-contract-web](https://github.com/Tunhoclaptrinh/smart-contract-web) | React/Vite SPA, phiên, quyền, cache API, các màn nghiệp vụ và test UI |
| [identity](https://github.com/Tunhoclaptrinh/smart-contract-services-identity/blob/main/service/SERVICE.md) | Tài khoản, tổ chức, JWT/JWKS, phiên, OAuth và danh bạ |
| [contract](https://github.com/Tunhoclaptrinh/smart-contract-services-contract/blob/main/service/SERVICE.md) | Mẫu, loại hợp đồng, dự thảo, thành viên và gói hợp đồng gửi ký |
| [signing](https://github.com/Tunhoclaptrinh/smart-contract-services-signing/blob/main/service/SERVICE.md) | Tài liệu, phiên ký, thứ tự ký và xác minh |
| [execution](https://github.com/Tunhoclaptrinh/smart-contract-services-execution/blob/main/service/SERVICE.md) | Hợp đồng đang thực hiện, mốc, chứng từ, nghiệm thu, tranh chấp và phụ lục |
| [decision](https://github.com/Tunhoclaptrinh/smart-contract-services-decision/blob/main/service/SERVICE.md) | Python/FastAPI: đánh giá, phiên bản luật, kết quả và trace |
| [payment](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/blob/main/service/SERVICE.md) | Lệnh chi gắn evaluation, giữ chỗ chi, điều phối và trạng thái chuyển tiền |
| [audit](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/blob/main/service/SERVICE.md) | Nhật ký tập trung, xác minh, neo, thông báo và xử lý DLQ |

## Phần nền trong repo này

| Đường dẫn | Nội dung |
| --- | --- |
| [packages/nest-common](packages/nest-common/MODULES.md) | Khởi động Nest, quyền, CRUD, lỗi thống nhất, giao dịch lưu trữ, audit chain, outbox và gọi liên service |
| [packages/contracts](packages/contracts) | Tài nguyên, quyền, schema và sự kiện dùng để tích hợp |
| [service](service/SERVICE.md) | Khuôn service; không đại diện cho toàn bộ nghiệp vụ của bảy service |
| [docs](docs/README.md) | Kiến trúc, minh chứng, thiết kế và quy trình nhóm |

Adapter PostgreSQL của chassis trong thay đổi này dùng **TypeORM** với `synchronize: false`,
ánh xạ dữ liệu `json` hiện có; trigger kiểm toán và điều kiện phiên bản tiếp tục được bảo vệ.
Các repo service nhận thay đổi chassis sau khi đồng bộ phần nền. Kho chuyên biệt của Decision
và Payment được mô tả tại `SERVICE.md` của chúng.

## Chạy và kiểm tra

Dùng Node.js/pnpm theo [`.nvmrc`](.nvmrc) và [package.json](package.json).

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev          # service mẫu; không khởi động toàn hệ
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
```

`pnpm test` kiểm tra chassis, script và service smoke; PostgreSQL integration test chạy khi
`DATABASE_URL` trỏ tới database thử nghiệm. Test RabbitMQ thật cần `BUS_URL` riêng.
Cách chạy toàn hệ từ `main`, seed và điều kiện môi trường ở [HE_THONG.md](docs/HE_THONG.md).

## Nhánh và đóng góp

`core/…` → `base` → `main` cho hạ tầng dùng chung; từng repo service kéo chassis về theo
[KIEN_TRUC_REPO.md](docs/KIEN_TRUC_REPO.md). Tính năng riêng ở repo sở hữu nghiệp vụ.
[CLAUDE.md](CLAUDE.md) và [AGENTS.md](AGENTS.md) quy định phạm vi sửa mã;
[QUY_TRINH_NHANH.md](docs/QUY_TRINH_NHANH.md) quy định PR và kiểm tra.

Nguồn khởi tạo và đối chiếu tệp được ghi ở [NGUON_GOC.md](docs/NGUON_GOC.md),
[PHAN_TICH.md](docs/PHAN_TICH.md), [DOI_CHIEU_CODECASH.md](docs/DOI_CHIEU_CODECASH.md).
Lịch sử phát triển nằm trong commit/PR và [CHANGELOG.md](CHANGELOG.md).

## Triển khai miễn phí trên cloud

Bộ chuẩn bị [Render Free + Neon Free + Vercel Hobby](docs/hosting/RENDER_NEON_VERCEL.md)
gồm Blueprint cho 7 service/gateway, tạo database/role cách ly và cấu hình khóa ổn định.
Cần đọc các giới hạn sleep/quota trước khi Apply; cấu hình không tạo gói trả phí.

Hướng dẫn theo nút bấm cho buổi triển khai: [DEPLOY_NGAY_MAI.md](docs/hosting/DEPLOY_NGAY_MAI.md).
