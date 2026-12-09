# Nguồn gốc và phạm vi phát triển

Smart Contract Workflow kế thừa một phần mã, đặc tả và dữ liệu mẫu từ
[CodeCash tại commit c667ec4](https://github.com/Tunhoclaptrinh/Code-n-Cash/tree/c667ec4).
Các thành phần có nguồn UniFlow qua CodeCash giữ ghi nhận nguồn tương ứng. Phân tích lúc
khởi tạo nằm ở [PHAN_TICH.md](PHAN_TICH.md); đối chiếu cụ thể ở
[DOI_CHIEU_CODECASH.md](DOI_CHIEU_CODECASH.md) và [TAN_DUNG_CODECASH.md](TAN_DUNG_CODECASH.md).

## Phạm vi kế thừa và thích nghi

| Phần | Cơ sở kế thừa | Công việc cho hệ thống BTL và nơi kiểm chứng |
| --- | --- | --- |
| Nghiệp vụ hợp đồng | Đặc tả, quy tắc và dữ liệu mẫu | Phân chia quyền sở hữu dữ liệu, API và module trong từng repo; xem `service/SERVICE.md` và `service/openapi.yaml` |
| Hạ tầng NestJS | Repository/service boundary, CRUD, xác thực và audit chain | Chassis dùng chung, token/JWKS, kiểm quyền, outbox, client liên service và test ở [MODULES.md](../packages/nest-common/MODULES.md) |
| Lưu trữ PostgreSQL | Hình dạng bản ghi, thứ tự, điều kiện phiên bản, trigger nhật ký | Adapter TypeORM ánh xạ schema hiện có, kiểm thử tương thích dữ liệu, chia lô, rollback và nhiều API instance |
| Engine quyết định | Luật tính toán đã có | Service Python riêng có API, persistence, trace, phiên bản luật và outbox; [Decision](https://github.com/Tunhoclaptrinh/smart-contract-services-decision/blob/main/service/SERVICE.md) mô tả chi tiết |
| Giao diện | Layout, bộ thành phần và luồng thao tác làm cơ sở | Repo [web](https://github.com/Tunhoclaptrinh/smart-contract-web) tích hợp API/phân quyền/state và kiểm thử; nguồn UI được ghi tại repo đó |

Bảng này phân định nguồn và hiện thực để đối chiếu đóng góp. Tác giả và phạm vi của từng thay
đổi được truy vết qua commit/PR; các phần giữ nguyên, thích nghi hoặc phát triển thêm được mô tả
trong thẻ service và bảng đối chiếu.

## Trạng thái tài liệu

Các kế hoạch khởi tạo và thẻ phân công có thể mô tả công việc ở thời điểm chưa triển khai.
[BAN_DO_MINH_CHUNG.md](BAN_DO_MINH_CHUNG.md) dẫn tới mã, OpenAPI và kiểm thử hiện tại;
[HE_THONG.md](HE_THONG.md) mô tả ranh giới tích hợp. Một phép đo, test độc lập của service
và test đầu–cuối có phạm vi khác nhau; mỗi kết quả cần ghi commit, cấu hình và phần thực sự đã chạy.

Chassis cập nhật trong repo cha cần được đồng bộ vào các repo service. Mã có trong một PR nền
chưa xác nhận mọi service hoặc môi trường triển khai đã nhận thay đổi đó.
