# Báo cáo phần Thành viên 1: bảng theo dõi

**Hệ thống:** Smart Contract Workflow (SCW). **Phạm vi:** kiến trúc tổng thể, gateway, identity, thư viện
nền `@sc/nest-common`, Docker Compose, CI.

| Tệp | Nội dung |
| --- | --- |
| [TV1-microservices.md](TV1-microservices.md) | nháp các mục của TV1 cho báo cáo Kiến trúc Microservices (tối thiểu 30 trang cả nhóm) |
| [TV1-ltwnc.md](TV1-ltwnc.md) | nháp mục b, c, g, h cho báo cáo Lập trình Web nâng cao (tối đa 20 trang cả nhóm) |
| [TV1-ON-TAP.md](TV1-ON-TAP.md) | tài liệu ôn tập để hiểu lại thiết kế và chuẩn bị bảo vệ; **không** chép vào báo cáo. Phụ lục A liệt kê chỗ tài liệu lệch mã, phụ lục B liệt kê số liệu và nguồn |
| [DONG_GOP.md](DONG_GOP.md) | số đo đóng góp theo Git |

Số liệu và trạng thái mã lấy ngày **03/12/2026** từ `origin/main`.

## 1. Mục nào đã nháp, số trang, còn thiếu gì

Số trang là **ước lượng** (khoảng 500 tiếng mỗi trang A4, mỗi hình thêm 0,4–0,5 trang), chưa dàn thử.
"Mục tiêu" theo `docs/BAO_CAO_VA_BAO_VE.md` §4, §5.

### 1.1. Báo cáo Kiến trúc Microservices

| Mục | Trạng thái nháp | Ước tính / mục tiêu | Còn `[THIẾU]` | Hình |
| --- | --- | --- | --- | --- |
| 2.1 Hiện trạng ban đầu và vì sao tách | đủ chữ | 1,4 / 1,5 | | MS-2-1 |
| 2.2 Sơ đồ một trang, bảng service | đủ chữ | 1,3 / 1,5 | | MS-2-2 |
| 2.2a Vì sao chia sáu service | đủ chữ | 2,0 / 2 | TV1: script hoặc bảng gán tệp–vùng để tái lập số đo lịch sử mã | |
| 2.3 Gateway và xác thực ba lớp | đủ chữ | 1,4 / 1,5 | | MS-2-3 |
| 2.4 Đồng bộ, bất đồng bộ (TV6 chủ trì) | nháp để ghép | 1,2 / 1,5 | TV6 rà | MS-2-4 |
| 2.5 Các luồng chính | bảng L1–L8, L1 đủ, L3 tóm tắt | 1,6 / 2 | TV2–TV6 viết đoạn luồng của mình kèm ảnh | MS-2-5-L3, MS-2-5-L4 |
| 5.1 Docker, compose, máy sạch | đủ chữ | 1,2 / 1 | TV1: dựng trên máy sạch, ghi thời gian, cấu hình máy | MS-5-1, MS-5-2 |
| 5.2 CI và vì sao GitHub Actions | đủ chữ | 1,0 / 1 | TV1: chạy lại job `stack` sau khi gộp PR còn mở | MS-5-3 |
| 6.1 Đối chiếu yêu cầu đề | đủ bảng | 1,0 / 1 | TV3–TV6: số liệu trước và sau cho ít nhất hai tình huống lỗi | |
| 7 Hạn chế và hướng phát triển | đủ bảng | 1,3 / 1 | cắt bớt nếu thừa trang | |
| **Cộng các mục được giao** | | **13,4 / 14** | | |
| 1.3 Vai trò, luồng tổng thể (kế hoạch giao TV1) | đủ chữ | 1,2 / 1,5 | | MS-1-1 |
| 3.1 Chassis (kế hoạch giao TV1) | đủ chữ | 0,7 / 1 | | |
| 3.x identity (chủ service) | ngắn | 0,8 / 1 | | MS-3-1 |
| 4.5 Phân loại lỗi (kế hoạch giao TV1) | đủ chữ | 0,6 / 1 | | |
| 5.3 Kiểm thử, phần số tổng quan | bảng | 0,5 / (chung 1) | mỗi chủ service thêm ca tiêu biểu; ai đó bật đo độ phủ backend | MS-5-4 |
| Phụ lục khai báo AI (đề bắt buộc) | khung | 0,2 | TV1 và từng thành viên khai | |
| Tài liệu tham khảo | danh sách thô | ngoài số trang | TV1 kiểm số hiệu, ngày truy cập | |
| Bìa, mục lục, danh mục hình | chưa | – / 3 | làm lúc ghép | |

Ghi chú về kế hoạch: bảng ở `BAO_CAO_VA_BAO_VE.md` §4 ghi chương 2 là 8 trang nhưng các mục con cộng
lại 10 trang. Nếu giữ 8 trang thì cắt ở 2.4 và 2.5.

### 1.2. Báo cáo Lập trình Web nâng cao

| Mục | Trạng thái nháp | Ước tính / mục tiêu | Còn `[THIẾU]` | Hình |
| --- | --- | --- | --- | --- |
| b Kiến trúc, thư mục, CSDL | đủ chữ | 2,8 / 3 | TV1: cách trình bày engine Python trong kiến trúc B; lý do dùng lớp Repository thay ORM | LT-b-1, LT-b-2 |
| c Phân quyền và lớp bảo vệ | đủ chữ | 2,5 / 2 (dư khoảng 0,5; bỏ một đoạn trích mã hoặc LT-c-3) | | LT-c-1, LT-c-2, LT-c-3 |
| g Phân công và đóng góp | đủ bảng số đo | 1,0 / 1 | nhóm thống nhất cột %; mỗi người rà mô tả; khai báo AI | |
| h Kết luận | đủ chữ | 0,9 / 1 | README thêm tài khoản demo và lệnh nạp dữ liệu; tên repo theo mẫu; video; link triển khai (tuỳ chọn) | |
| **Cộng** | | **7,2 / 7** | | |

Mục a, d, e, f thuộc người khác, không nháp ở đây.

## 2. Danh sách hình cần chụp hoặc vẽ

Quy ước ảnh: 1440×900, chế độ sáng, dữ liệu mẫu đã khôi phục (`BAO_CAO_VA_BAO_VE.md` §3.3). Không hình
nào đã có sẵn trong repo ở dạng dùng ngay.

| Tên | Loại | Mô tả | Lấy từ đâu |
| --- | --- | --- | --- |
| MS-1-1-luong-theo-vai-tro | vẽ sửa | BPMN theo làn vai trò, thêm làn service | — |
| MS-2-1-kien-truc-cu | vẽ sửa | kiến trúc một khối | — |
| MS-2-2-toan-canh | vẽ mới | sơ đồ một trang, phân biệt đã nối và chưa nối | `HE_THONG.md` §2, `TV1-ON-TAP.md` §1.3 |
| MS-2-3-token-ba-lop | vẽ | tuần tự đăng nhập, ba lớp, làm mới | `TV1-ON-TAP.md` §3.1 |
| MS-2-4-do-thi-phu-thuoc | vẽ | đồ thị đồng bộ và sự kiện | `LUAN_CU_KIEN_TRUC.md` §5, thêm decision → identity |
| MS-2-5-L3 | vẽ | ký và kích hoạt | `TV1-ON-TAP.md` §3.3 |
| MS-2-5-L4 | vẽ | chứng từ và chấm mốc, đánh dấu chưa nối | `TV1-ON-TAP.md` §3.4 |
| MS-3-1-ERD-identity | vẽ mới | dữ liệu identity | `btl-backend-identity/service/SERVICE.md` |
| MS-5-1-trien-khai-compose | vẽ mới | container, mạng, volume, cổng | `compose.yaml` |
| MS-5-2-compose-ps | chụp | `docker compose ps` đều healthy | máy demo |
| MS-5-3-actions | chụp | ba job xanh của run mới nhất | GitHub Actions repo cha |
| MS-5-4-newman | chụp | bảng tổng kết Newman | log job `stack` hoặc chạy cục bộ |
| LT-b-1-toan-canh | vẽ | trình duyệt → gateway → service → database | `HE_THONG.md` §2 |
| LT-b-2-ERD | vẽ tách | ERD logic theo database | các `SERVICE.md` |
| LT-c-1-ma-tran-quyen | chụp | màn ma trận quyền, hộp xác nhận kèm lý do | `/platform/permissions` |
| LT-c-2-menu-theo-vai-tro | chụp ghép | menu của 2–3 vai trò | web chạy qua gateway |
| LT-c-3-khoi-403 | chụp | vai trò thiếu quyền mở thẳng địa chỉ | web chạy qua gateway |

## 3. Việc cần quyết trước khi ghép

1. **Nhãn thí nghiệm F1–F4 đang dùng cho hai bộ khác nhau**: `PHAN_TICH_THIET_KE.md` §9 (theo saga) và
   `docs/thi-nghiem/` (tầng nền). Đề xuất đổi tên bộ tầng nền thành N1–N4 trong báo cáo.
2. **Đề chấm số liệu trước và sau** cho tình huống lỗi; bộ hiện có chỉ đo khi cơ chế đang bật.
3. **Khai báo công cụ AI** trong báo cáo Microservices là bắt buộc.
4. **Hạn nộp**: lịch ở `BAO_CAO_VA_BAO_VE.md` §9 ghép ngày 11–12/12; xác nhận lại với hạn thật.

## 4. Thay đổi so với bản `TV1.md` trước

Bản trước (một tệp 172 dòng) được viết lại thành ba tệp trên. Những chỗ đã sửa vì không khớp mã:

| Bản trước ghi | Sửa thành |
| --- | --- |
| payment đồng bộ khoá mốc và xác nhận với execution, decision; execution chấm mốc qua decision (sơ đồ) | đánh dấu là thiết kế, chưa nối |
| MS-B3 "Đạt" | một phần: breaker áp ở signing → nhà ký, compose chưa bật; bulkhead mới có ở thư viện |
| Số đo F1–F4 của run `46381265797` (30/11) | dùng số của run `46880046139` (02/12); số cũ vẫn nằm trong `docs/thi-nghiem/results.json` |
| Gateway "khoảng 240 dòng lõi" | 278 dòng mã nguồn (`gateway.ts` 239, `main.ts` 39) |
| Giới hạn lưu lượng theo IP | thêm hạn chế: địa chỉ lấy từ header client đặt được |
| Sơ đồ vẽ decision cùng đẩy nhật ký sang audit | decision chỉ phát sự kiện nghiệp vụ, chưa ghi nhật ký chuỗi băm |
