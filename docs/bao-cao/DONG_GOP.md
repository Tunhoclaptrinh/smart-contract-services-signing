# Thống kê đóng góp theo git

Nguồn: `origin/main` của 9 repository, tính lúc 2026-12-02.
Commit không tính merge; dòng thay đổi = thêm + xoá, bỏ tệp khoá, thư mục build/coverage và tệp nhị phân (ảnh).

| Mã | Thành viên | Commit | % commit | Dòng thay đổi | % dòng | Số repo |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| TV1 | Nguyễn Tiến Tuấn | 629 | 80.7% | 361,234 | 86.1% | 9 |
| TV2 | Bùi Duy Tuấn Anh | 112 | 14.4% | 16,939 | 4.0% | 3 |
| TV3 | Lê Hải Anh (AnChuoisss) | 6 | 0.8% | 12,578 | 3.0% | 1 |
| TV4 | Nguyễn Quốc Cường | 6 | 0.8% | 10,979 | 2.6% | 2 |
| TV5 | Nguyễn Trọng Trường | 7 | 0.9% | 8,221 | 2.0% | 3 |
| TV6 | Trần Anh Sáng | 19 | 2.4% | 9,818 | 2.3% | 3 |
| | **Tổng** | **779** | | **419,769** | | |

## Theo repository (commit)

| Repository | TV1 | TV2 | TV3 | TV4 | TV5 | TV6 | Khác |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| btl-backend | 94 | 1 | 0 | 0 | 0 | 2 | 0 |
| btl-backend-audit | 75 | 0 | 0 | 0 | 0 | 9 | 0 |
| btl-backend-contract | 76 | 45 | 0 | 0 | 0 | 0 | 0 |
| btl-backend-decision | 12 | 0 | 0 | 0 | 1 | 0 | 0 |
| btl-backend-execution | 74 | 0 | 0 | 3 | 0 | 0 | 0 |
| btl-backend-identity | 82 | 0 | 0 | 0 | 0 | 0 | 0 |
| btl-backend-payment | 74 | 0 | 0 | 0 | 3 | 0 | 0 |
| btl-backend-signing | 76 | 0 | 6 | 0 | 0 | 0 | 0 |
| btl-frontend | 66 | 66 | 0 | 3 | 3 | 8 | 0 |

## Lưu ý khi dùng số liệu

- Commit và dòng thay đổi là thước đo thô, không phản ánh công sức hay độ khó. Ghi cùng phần mô tả công việc thực tế của từng người.
- Việc trợ lý AI làm dưới tài khoản của một thành viên được tính cho thành viên đó; nếu phải khai báo cách dùng AI thì khai trong báo cáo.
- Ghép tác giả với thành viên bằng mẫu tên, email trong `MEMBERS` của script này. Dòng "Khác" khác 0 nghĩa là có người commit bằng danh tính chưa khai báo: sửa mẫu rồi chạy lại.
- Chạy `git fetch` ở mọi repo trước khi tính, và chạy lại ngày chốt báo cáo.

## Khử đếm lặp (phần bổ sung viết tay, lấy ngày 03/12/2026)

> Phần này **không** do script sinh. Chạy lại script với `--out` sẽ ghi đè cả tệp; giữ lại mục này trước
> khi chạy.

Bảng ở trên đếm theo từng repository. Mỗi repo service được tạo từ repo cha và gộp nhánh nền, nên **cùng
một commit phần nền được đếm lại ở repo cha và ở từng repo service**. Vì phần nền chủ yếu do TV1 viết
hoặc chuyển từ mã cũ, bảng trên thổi phần của TV1. Đếm lại mỗi commit đúng một lần (theo mã SHA, trên
`origin/main` của 9 repo, không tính merge, từ 26/11 đến 02/12):

| Mã | Commit | % commit | Dòng thay đổi | % dòng | Dòng, bỏ báo cáo đo | % dòng |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| TV1 | 191 | 56,0% | 238.954 | 80,3% | 124.914 | 68,1% |
| TV2 | 112 | 32,8% | 16.939 | 5,7% | 16.939 | 9,2% |
| TV3 | 6 | 1,8% | 12.578 | 4,2% | 12.578 | 6,9% |
| TV4 | 6 | 1,8% | 10.979 | 3,7% | 10.979 | 6,0% |
| TV5 | 7 | 2,1% | 8.221 | 2,8% | 8.221 | 4,5% |
| TV6 | 19 | 5,6% | 9.818 | 3,3% | 9.818 | 5,4% |
| **Tổng** | **341** | | **297.489** | | **183.449** | |

"Bỏ báo cáo đo": loại thêm các tệp JSON, HTML trong `btl-frontend/docs/hieu-nang/` (kết quả Lighthouse
và biểu đồ gói build do công cụ sinh; một commit thêm hơn 110.000 dòng loại này).

Commit chỉ có ở một repo (bỏ commit đã có trong repo cha; web tính cả nhánh nền của web):

| Repository | TV1 | TV2 | TV3 | TV4 | TV5 | TV6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| btl-backend (cha) | 94 | 1 | 0 | 0 | 0 | 2 |
| btl-backend-identity | 9 | 0 | 0 | 0 | 0 | 0 |
| btl-backend-contract | 3 | 45 | 0 | 0 | 0 | 0 |
| btl-backend-signing | 3 | 0 | 6 | 0 | 0 | 0 |
| btl-backend-execution | 1 | 0 | 0 | 3 | 0 | 0 |
| btl-backend-decision | 12 | 0 | 0 | 0 | 1 | 0 |
| btl-backend-payment | 1 | 0 | 0 | 0 | 3 | 0 |
| btl-backend-audit | 2 | 0 | 0 | 0 | 0 | 9 |
| btl-frontend | 66 | 66 | 0 | 3 | 3 | 8 |

Kiểm lại số commit duy nhất (chạy ở thư mục chứa các repo):

```bash
for r in btl-backend btl-backend-{identity,contract,signing,execution,decision,payment,audit} btl-frontend; do
  git -C "$r" log origin/main --no-merges --format='%H %an'
done | sort -u -k1,1 | cut -d' ' -f2- | sort | uniq -c | sort -rn
```

(TV1 xuất hiện dưới hai tên tác giả; cộng lại.)

Giới hạn chung của cả hai cách đếm:

- Dòng thay đổi gồm cả mã **chuyển từ dự án cũ**, tài liệu, tệp dịch; không phân biệt viết mới với chép.
- Gộp nhiều việc vào một commit hay chia nhỏ làm số commit chênh nhiều lần giữa các thói quen làm việc.
- PR chưa gộp tại thời điểm đếm (web #53–#55, contract #19 và #21, audit #10) không được tính.
- Việc không để lại commit (rà soát, họp, thiết kế, kiểm thử tay) không được tính.
- Git không cho biết phần nào do công cụ AI sinh.
