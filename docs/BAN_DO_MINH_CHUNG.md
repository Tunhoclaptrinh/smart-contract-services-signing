# Bản đồ repo và minh chứng kỹ thuật

Smart Contract Workflow có repo web, repo hạ tầng/gateway và bảy repo service. Bảng này dẫn
đến hiện thực để theo dõi một luồng xuyên repo. Các repo có lịch sử và CI riêng; trạng thái
một repo không đại diện cho kết quả tích hợp toàn hệ.

## Ranh giới và hợp đồng API

| Thành phần | Chủ dữ liệu/chức năng | Nguồn chi tiết |
| --- | --- | --- |
| Web React/Vite | Giao diện, phiên, cache API và tương tác | [mã và test trên main](https://github.com/Tunhoclaptrinh/smart-contract-web/tree/main/src), [bảng yêu cầu Web](https://github.com/Tunhoclaptrinh/smart-contract-web/blob/core/strict-shared-types/docs/MINH_CHUNG_WEB_NANG_CAO.md) |
| Gateway | Định tuyến, JWT lớp ngoài, giữ request ID | [gateway trên main](https://github.com/Tunhoclaptrinh/smart-contract-services/tree/main/gateway) |
| Identity | Tài khoản, tổ chức, phiên, OAuth/JWKS | [SERVICE](https://github.com/Tunhoclaptrinh/smart-contract-services-identity/blob/main/service/SERVICE.md), [OpenAPI](https://github.com/Tunhoclaptrinh/smart-contract-services-identity/blob/main/service/openapi.yaml) |
| Contract | Mẫu, dự thảo, thành viên, gói hợp đồng | [SERVICE](https://github.com/Tunhoclaptrinh/smart-contract-services-contract/blob/main/service/SERVICE.md), [OpenAPI](https://github.com/Tunhoclaptrinh/smart-contract-services-contract/blob/main/service/openapi.yaml) |
| Signing | Tài liệu, lượt/phiên ký và xác minh | [SERVICE](https://github.com/Tunhoclaptrinh/smart-contract-services-signing/blob/main/service/SERVICE.md), [OpenAPI](https://github.com/Tunhoclaptrinh/smart-contract-services-signing/blob/main/service/openapi.yaml) |
| Execution | Mốc, chứng từ, nghiệm thu, tranh chấp, phụ lục | [SERVICE](https://github.com/Tunhoclaptrinh/smart-contract-services-execution/blob/main/service/SERVICE.md), [OpenAPI](https://github.com/Tunhoclaptrinh/smart-contract-services-execution/blob/main/service/openapi.yaml) |
| Decision | Đánh giá theo phiên bản luật, evaluation và trace | [SERVICE](https://github.com/Tunhoclaptrinh/smart-contract-services-decision/blob/main/service/SERVICE.md), [OpenAPI](https://github.com/Tunhoclaptrinh/smart-contract-services-decision/blob/main/service/openapi.yaml) |
| Payment | Lệnh chi gắn evaluation, reservation và dispatch | [SERVICE](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/blob/main/service/SERVICE.md), [OpenAPI](https://github.com/Tunhoclaptrinh/smart-contract-services-payment/blob/main/service/openapi.yaml) |
| Audit | Nhật ký tập trung, thông báo, neo và DLQ | [SERVICE](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/blob/main/service/SERVICE.md), [OpenAPI](https://github.com/Tunhoclaptrinh/smart-contract-services-audit/blob/main/service/openapi.yaml) |

Mỗi service sở hữu database của mình; dữ liệu liên quan được lấy qua hợp đồng API hoặc sự kiện.
Decision dùng Python/FastAPI; các service NestJS dùng TypeScript. Chassis TypeORM áp dụng cho
adapter PostgreSQL dùng chung; các kho chuyên biệt có hiện thực và migration riêng.

## Các quyết định có thể kiểm chứng

| Quyết định | Hiện thực | Kiểm thử/bằng chứng |
| --- | --- | --- |
| Giao dịch dữ liệu và audit | `Repository.transact`, PostgreSQL transaction manager và advisory lock theo schema | [Repository](../packages/nest-common/src/repository.ts), [test PostgreSQL](../packages/nest-common/test/postgres.test.mjs) |
| Tương thích dữ liệu khi thêm ORM | TypeORM `EntitySchema`, `synchronize: false`; giữ `json`, thứ tự và trigger, CRUD theo lô có điều kiện phiên bản | [PostgresStore](../packages/nest-common/src/postgres-store.ts); ca dữ liệu cũ, 1.005 bản ghi, rollback và ghi đồng thời trong test PostgreSQL |
| Quyền nhiều lớp | JWT/JWKS, permission matrix, lọc phạm vi bản ghi; giao diện cũng thể hiện quyền | [auth-token](../packages/nest-common/src/auth-token.ts), [BaseService](../packages/nest-common/src/services/base.service.ts), [test quyền HTTP](../packages/nest-common/test/permission-http.test.mjs) |
| Phát sự kiện tin cậy | Ghi outbox cùng giao dịch, relay, xử lý lỗi và consumer chống xử lý lặp | [outbox](../packages/nest-common/src/outbox.ts), [test](../packages/nest-common/test/outbox.test.mjs), [DLQ thật khi có broker](../packages/nest-common/test/amqp-dlq.test.mjs) |
| Lỗi API và lời gọi liên service | problem+json, timeout, thử lại theo chính sách, mã lỗi và request ID | [MODULES](../packages/nest-common/MODULES.md), [test lỗi](../packages/nest-common/test/problem.test.mjs), [test client](../packages/nest-common/test/service-client.test.mjs) |
| Tiền và dữ liệu ký | Tiền nguyên đồng bằng chuỗi/BigInt, schema hợp đồng và sự kiện có phiên bản | [money](../packages/nest-common/src/money.ts), [test](../packages/nest-common/test/money.test.mjs), [contracts](../packages/contracts) |

Luồng ký → thực hiện → đánh giá → chi tiền cần đối chiếu hợp đồng và test của các repo liên
quan. Bộ test chassis chứng minh hạ tầng trong phạm vi của nó; test luồng và thử lỗi nằm trong
các kịch bản tích hợp của `main` và báo cáo có phiên bản.

## Chạy lại và đọc kết quả

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm check:docs
pnpm check:base
```

Để chạy PostgreSQL integration test, đặt `DATABASE_URL` tới database thử nghiệm dùng riêng.
Mỗi lượt tạo schema thử và dọn schema sau khi chạy. RabbitMQ integration test cần broker thử
và `BUS_URL`. Kết quả bỏ qua vì thiếu môi trường phải được phân biệt với ca kiểm thử đã đạt.

[MODULES.md](../packages/nest-common/MODULES.md) ghi kết quả ngày 09/12/2026: 97 ca
chassis/scripts đạt, 1 ca RabbitMQ bỏ qua, thêm 8 ca gateway khi ghép với `main` tại `f6ad483`;
service smoke đạt. Bảy ca PostgreSQL dùng PostgreSQL 17.6 thật, bao gồm tương thích dữ liệu,
chia lô, rollback, phiên bản, trigger, reset lưu trữ và ghi từ nhiều API instance.

Các số liệu này thuộc bản tích hợp đã ghi, không thay thế CI của commit mới hoặc phép thử toàn
hệ. Thay đổi chassis đi qua `core/…` → `base`, sau đó đồng bộ sang `main` và từng repo service.

## Hồ sơ nguồn và thiết kế

- [NGUON_GOC.md](NGUON_GOC.md): phạm vi kế thừa và thích nghi, nguồn khởi tạo.
- [HE_THONG.md](HE_THONG.md): cổng, database, token và luồng tích hợp.
- [LUAN_CU_KIEN_TRUC.md](LUAN_CU_KIEN_TRUC.md): luận cứ thiết kế.
- [PHAN_TICH.md](PHAN_TICH.md): tài liệu khởi tạo; các mục kế hoạch được đọc theo thời điểm đó.
- [DOI_CHIEU_CODECASH.md](DOI_CHIEU_CODECASH.md): đối chiếu tệp nguồn để truy vết.
