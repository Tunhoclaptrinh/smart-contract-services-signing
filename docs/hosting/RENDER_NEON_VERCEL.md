# Triển khai miễn phí: Vercel + Render + Neon

Bộ cấu hình giữ **7 service nghiệp vụ + gateway**, database/role riêng, broker thật, tài liệu ký
bền vững và web cùng origin với API. Các gói Free có sleep/quota: đây là bản triển khai đầy đủ
chức năng để học và demo, không có cam kết luôn sẵn sàng như production trả phí.

Bản thao tác theo từng nút: [DEPLOY_NGAY_MAI.md](DEPLOY_NGAY_MAI.md).

## 1. Những gì cần chuẩn bị

| Nền tảng | Tạo gì | Chi phí cấu hình trong bộ này |
| --- | --- | --- |
| Vercel Hobby | Một project từ `smart-contract-web`, nhánh `main` | Hobby; Vite static, API external rewrite |
| Render Free | Blueprint tạo 8 Web Service: 7 nghiệp vụ và gateway | Tất cả `plan: free`, không disk, không Render Postgres |
| Neon Free | Một project PostgreSQL 17; script tạo 7 database/role trong project | Chọn Free; dùng URL direct/TLS cho khởi tạo schema |
| CloudAMQP | Little Lemur (RabbitMQ) Free | Broker AMQPS, management HTTPS; không chọn trial trả phí |

Một tài khoản hợp lệ trên mỗi nền tảng là đủ để bắt đầu trong hạn mức. Không cần chia nhiều tài
khoản để lách quota. Theo tài liệu được kiểm tra ngày 09/12/2026, Render Free ngủ sau 15 phút,
750 giờ instance/tháng được chia sẻ trong workspace và không có persistent disk. Vì có 8 instance,
không thể giữ toàn bộ hệ luôn chạy miễn phí cả tháng. [Giới hạn Render](https://render.com/docs/free).

Neon Free có quota compute/storage; giữ tập dữ liệu và PDF nhỏ, theo dõi Usage.
[Tài liệu Neon](https://neon.com/docs/introduction/plans). CloudAMQP Little Lemur có 20 connection,
100 queue và quota 1 triệu message/tháng tại thời điểm kiểm tra; nhiều service cùng dùng một vhost.
[CloudAMQP](https://www.cloudamqp.com/plans/). Giới hạn có thể thay đổi; kiểm tra Dashboard trước khi Apply.

## 2. Tích hợp mã trước khi tạo dịch vụ

Các thay đổi cần có ở nhánh triển khai:

- Repo cha: `render.yaml`, `scripts/{prepare-cloud,provision-neon,warm-cloud}.mjs` từ
  `core/render-neon-deploy`; đồng bộ `base` sang `main` để có cả gateway/compose và hạ tầng.
- Repo cha `main`: gateway hỗ trợ upstream HTTPS từ `fix/gateway-https-upstreams`.
- Repo Signing `main`: `feat/signing-durable-cloud-storage` để nhận `DOCUMENT_STORAGE_DRIVER`,
  khóa môi trường và lưu bytes PostgreSQL. Không deploy bản cũ với filesystem tạm.
- Repo web: cấu hình `core/vercel-deploy` vào `base`, đồng bộ `main` để có đầy đủ màn nghiệp vụ.

Thứ tự tích hợp: PR nền backend vào `base` → PR đồng bộ `base` sang `main` → cập nhật nhánh
sửa gateway từ `main`, kiểm CI rồi merge gateway. `main` hiện đã có cập nhật seed từ PR #49;
PR nền cloud đưa cùng nội dung đó về `base` để sửa lệch lịch sử, không đổi logic seed so với main.
Frontend cũng cần đồng bộ `base` sang `main` sau PR Vercel. PR Signing tích hợp vào `main` riêng.

Các repo service còn lại dùng `main` của mình. Chassis mới cần được đồng bộ theo quy trình repo;
không dùng bản `base` làm ứng dụng hoàn chỉnh. Bộ này không tự merge PR hay thay đổi tài khoản cloud.

## 3. Chuẩn bị một lần ở repo cha

Dùng Node.js 24/pnpm theo repo, trong checkout đã có các script:

```bash
corepack enable
pnpm install --frozen-lockfile
node scripts/prepare-cloud.mjs --prefix=scw-ten-cua-ban
```

Lệnh tạo `render.yaml` với tên riêng và `.hosting/render-inputs.env` quyền `0600` chứa khóa/mật
khẩu ngẫu nhiên. Chạy lại giữ nguyên khóa cũ. `.hosting/` đã bị Git bỏ qua. Cất bản sao riêng
của thư mục này; mất hoặc tự thay khóa sẽ ảnh hưởng token/chữ ký đã phát hành.

Sửa các giá trị chưa điền trong file riêng:

- `WEB_ORIGIN`: URL production dự định của Vercel, ví dụ `https://ten-web.vercel.app`.
- `BUS_URL`: **AMQPS URL đầy đủ** của CloudAMQP, có username, password và vhost.
- `AUDIT_RABBITMQ_MANAGEMENT_URL`: origin HTTPS management của broker, không phải URL AMQPS.

Khóa PEM cũng được tách thành `.hosting/jwt-private.pem`, `jwt-public.pem` và
`audit-attestation-private.pem` để bạn dán nguyên nội dung vào đúng ô Render.
Khóa PEM trong `.env` dùng chuỗi có `\n`. Khi nhập vào Render, lấy giá trị không kèm tên biến
và không kèm dấu ngoặc kép bao ngoài; ứng dụng giải mã `\n`. Có thể dán PEM nhiều dòng trực tiếp.
Không đưa nội dung file riêng vào Git, README hoặc frontend.

### Neon: từ một URL admin ra 7 URL service

1. Tạo project **Free**, PostgreSQL 17, chọn vùng gần Singapore nhất đang có.
2. Bấm **Connect**, tắt connection pooling, chép URL direct có `sslmode=require`.
3. Mở `.hosting/neon-admin.env` đã tạo sẵn, điền dòng `NEON_ADMIN_URL=<URL vừa chép>`; đặt quyền `0600`.
4. Chạy xem kế hoạch trước, rồi áp dụng:

```bash
node --env-file=.hosting/neon-admin.env scripts/provision-neon.mjs
node --env-file=.hosting/neon-admin.env scripts/provision-neon.mjs --apply
```

Script tạo `scw_identity` … `scw_audit`, mỗi database có login riêng không có quyền tạo role/DB;
thu hồi CONNECT từ PUBLIC trên bảy database. Mật khẩu lưu trong `.hosting/neon-plan.json` để
có thể tiếp tục khi gián đoạn, không tự đổi mật khẩu hoặc xóa database đang tồn tại. Database
đã có chủ khác bị từ chối. Kết quả private ở `.hosting/neon-services.env` gồm 7 URL tương ứng.

Neon Console/API có thể tạo role quản trị; script dùng SQL để tạo login hạn chế quyền.
[Xem vai trò Neon](https://neon.com/docs/manage/roles). DDL khởi tạo chạy qua URL direct;
không đổi sang URL pooler trước khi kiểm chứng migration và transaction của tất cả service.

### Kiểm tra thông tin trước khi build 8 service

```bash
node --env-file=.hosting/render-inputs.env --env-file=.hosting/neon-services.env scripts/check-cloud-inputs.mjs
```

Script kiểm tra cặp khóa JWT, khóa ký, kết nối database với role ứng dụng và AMQPS, không đọc/xóa
message hay in credential. Không chạy probe trước khi đã thay các giá trị YOUR-… bằng thông tin thật.

## 4. Deploy backend bằng Render Blueprint

1. Commit/push **chỉ** `render.yaml` đã đổi prefix; `.hosting/` phải ở ngoài Git.
2. Render → **New → Blueprint** → chọn `smart-contract-services`, nhánh `main`, file `render.yaml`.
3. Trong màn tạo, xác nhận cả 8 service đều Free; không có database/disk trả phí.
4. Điền các ô `sync: false`:

| Service | Biến cần nhập | Nguồn |
| --- | --- | --- |
| Mỗi service nghiệp vụ | `DATABASE_URL` | Dòng tương ứng trong `.hosting/neon-services.env` |
| Identity | `BUS_URL`, `WEB_ORIGIN`, `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`, `SEED_PASSWORD` | `.hosting/render-inputs.env` |
| Signing | `SIGNING_LOCAL_MASTER_KEY`, `AUDIT_ATTESTATION_PRIVATE_KEY` | `.hosting/render-inputs.env` |
| Audit | `AUDIT_RABBITMQ_MANAGEMENT_URL` | HTTPS management origin của CloudAMQP |

Các URL liên service, public key và biến dùng chung được tham chiếu tự động từ service tương
ứng bằng `RENDER_EXTERNAL_URL`. Không dùng private hostname vì Free service không nhận private
network traffic. Khóa cặp service và khóa HMAC riêng được Render sinh tự động; không sửa hoặc
xóa chúng tùy ý sau khi đã có dữ liệu.

5. Bấm `Deploy Blueprint`, chờ build/start. Cold start ban đầu có thể làm readiness thất bại tạm thời; xem logs.
6. Copy URL HTTPS thực tế của gateway. Không đoán URL nếu Render thêm hậu tố.
7. Chạy kiểm tra trước khi dùng:

```bash
node scripts/warm-gateway.mjs https://URL-GATEWAY-THUC-TE.onrender.com
```

Script kiểm health qua gateway theo yêu cầu của người vận hành, chờ cold start trong khoảng
5 phút và chỉ đạt khi đủ bảy upstream đều ok. Cách nâng cao dùng `warm-cloud.mjs` với
[services.example.json](services.example.json) vẫn được giữ. Nó không phải cron giữ thức liên tục.
Nếu Neon hoặc Render hết quota, script không nâng gói hay tạo tài khoản khác.

## 5. Deploy web lên Vercel

Ở repo `smart-contract-web`, sau khi cấu hình đã vào `main`:

```bash
corepack enable
pnpm install --frozen-lockfile
node scripts/configure-vercel.mjs https://URL-GATEWAY-THUC-TE.onrender.com
pnpm check:hosting
```

Commit/push `vercel.json` chứa **chỉ URL public của gateway**. Import repo vào Vercel, chọn
**Hobby**, framework Vite, production branch `main`, Node.js 24. Cấu hình install/build/output
đã nằm trong `vercel.json`. Chọn đúng root repo web, không phải thư mục cha.

`/api/*` rewrite đến gateway; các tuyến SPA về `index.html`. Cookie Secure/HttpOnly/SameSite
được nhận trên origin web; API không cache. Không đặt `DATABASE_URL`, JWT private key hay khóa
nội bộ trong Vercel/VITE. Build trên Vercel sẽ dừng nếu gateway vẫn là `gateway.invalid`.
[External rewrite Vercel](https://vercel.com/docs/routing/rewrites).

Sau khi có URL Vercel thật, cập nhật `WEB_ORIGIN` ở Identity nếu khác dự định, sync Blueprint
để các tham chiếu nhận giá trị mới và redeploy các service liên quan. Dùng URL production cố
định; Preview URL không tự nằm trong CORS allowlist.

## 6. Kiểm tra sử dụng và giới hạn chức năng

- Mở web, đăng nhập bằng tài khoản seed với `SEED_PASSWORD` trong file riêng. `DEMO_LOGIN=false`
  để không bật đăng nhập một click trên Internet. Có thể tự đăng ký tổ chức nếu đã bật signup.
- Kiểm tra đổi tuyến/reload SPA, đăng nhập/refresh, tải PDF, soạn/ký, thực hiện mốc và thông báo.
- Kiểm restart Signing rồi tải lại đúng tài liệu/kiểm chữ ký cũ. Bytes ở Neon; cache đĩa có thể mất.
- Ngân hàng là **simulator** chạy cùng container Payment, không chuyển tiền thật. Khởi động
  simulator bằng repository PostgreSQL và chờ init trước khi mở API; giao dịch ngân hàng mô
  phỏng, lệnh chi và reservation đều ở database Payment trên Neon, giữ qua restart. Đây vẫn
  là demo ngoại vi, không phải tích hợp ngân hàng production. Không gắn tài khoản tiền thật.
- Signing nhận `EXECUTION_URL` từ URL công khai của Execution để kiểm quyền trước khi ghi/đọc
  chứng từ; health xanh của Signing không thay thế việc kiểm luồng tải chứng từ.
- Ký local là provider mô phỏng Ed25519 có seed ổn định, không phải dịch vụ CA trả phí. Luồng
  chứng thư thực và OAuth/Gemini tùy chọn cần cấu hình nhà cung cấp riêng; không có key thì UI/API
  cần thể hiện tính năng chưa cấu hình, không điền giá trị giả.
- Không chạy `seed-demo.mjs` cũ trên cloud với `DEMO_LOGIN=false`: script đó dùng demo-login và
  một số trạng thái lịch sử. Người dùng seed đăng nhập bằng mật khẩu; tạo bản ghi qua luồng hiện
  tại. Khởi tạo dữ liệu hàng loạt chỉ thực hiện sau khi kiểm lại script với phiên bản API đang deploy.

Vercel external rewrite có giới hạn chờ upstream; cold start nhiều service nối tiếp có thể vượt
mức chờ. Warm-up khi chuẩn bị trình diễn, rồi thao tác lại nếu gặp 503/504; không coi đây là SLA.
[Giới hạn Vercel](https://vercel.com/docs/limits).

## Dọn và sao lưu

Sao lưu khóa/private env riêng, dùng backup/export Neon cho dữ liệu quan trọng. Xoay khóa ký cần
lưu public key lịch sử; không sinh lại master key trên database có chữ ký cũ. Khi ngừng demo,
tắt/xóa deployment theo dashboard để không tiêu quota; giữ Neon/khóa cho lần triển khai sau.
Các tài nguyên cloud thật chưa được tạo bởi bộ script khi chưa có thông tin tài khoản của bạn.
