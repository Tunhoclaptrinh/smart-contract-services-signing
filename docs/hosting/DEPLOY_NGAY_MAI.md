# Ngày mai: bấm từng bước để deploy miễn phí

**Ngày dùng dự kiến: 10/12/2026. Đối chiếu tài liệu: 09/12/2026 (Asia/Bangkok).**

Đọc theo thứ tự, đánh dấu xong rồi chuyển bước. Hướng dẫn tên nút theo tài liệu chính thức hiện
có; bốn dashboard riêng đều đang yêu cầu đăng nhập nên các màn sau đăng nhập chưa được quan
sát trực tiếp trong tài khoản của bạn. Nếu nhãn nút khác, dừng ở màn đó để đối chiếu lại, không
chọn một chức năng trả phí có tên gần giống. Mục [Nguồn kiểm tra](#nguồn-kiểm-tra) ghi rõ phạm vi.

## 0. Điều kiện để bạn không phải sửa code lúc deploy

Trước khi làm bước 1, phần mã cần được tích hợp theo đúng thứ tự. Các nhánh đã chuẩn bị:

| Việc | Nhánh / đích | Dấu hiệu đã sẵn sàng trên main |
| --- | --- | --- |
| Bộ Render/Neon | `core/render-neon-deploy` → `base` → sync `main` | Repo cha có `render.yaml` và thư mục `docs/hosting` |
| Gateway HTTPS | `fix/gateway-https-upstreams` → `main`, sau sync nền | Gateway dùng HTTPS cho URL Render; kiểm tra nhánh không còn lệch seed |
| Signing bền vững | `feat/signing-durable-cloud-storage` → `main` ở repo Signing | Có `service/src/document-blob-store.ts` |
| Web Vercel | `core/vercel-deploy` → `base` → sync `main` ở repo web | Có `vercel.json`, `scripts/configure-vercel.mjs` và các màn nghiệp vụ |

Cập nhật sau rà soát 09/12: backend #53 và web #103 đã sync, các PR hosting gốc đã merge.
Các nhánh đồng bộ bổ sung và hai sửa Blueprint mới đã kiểm cục bộ, chưa push/merge; xem
[báo cáo rà soát trước deploy](RA_SOAT_TRUOC_DEPLOY_20261209.md) để chốt đúng phiên bản.
Khi mục 0 chưa hoàn tất, đừng tạo Blueprint từ `main` vì bản đó
có thể thiếu file hoặc tính năng cần thiết. Chassis mới cũng cần được các repo service đồng bộ
qua quy trình hiện có. Đây là việc tích hợp mã cần chốt trước buổi deploy, không phải lỗi tài khoản cloud.

## 1. Mở sẵn bốn tab và đăng nhập

Bỏ qua tab nào bạn đã đăng nhập. Không gửi mật khẩu hoặc mã 2FA vào chat.

| Tab | Bấm | Bạn cần thấy |
| --- | --- | --- |
| [Neon](https://console.neon.tech/) | `GitHub` hoặc `Google`; hoàn tất xác minh của nhà cung cấp | Trang projects/onboarding |
| [CloudAMQP](https://customer.cloudamqp.com/) | Đăng nhập tài khoản đã xác minh; nếu chưa có chọn đăng ký | Danh sách instance |
| [Render](https://dashboard.render.com/) | `GitHub` hoặc `Google` trên trang Sign in | Workspace dashboard |
| [Vercel](https://vercel.com/dashboard) | `Continue with GitHub` hoặc `Continue with Google` | Workspace cá nhân dùng Hobby |

Vercel nên liên kết cùng GitHub sở hữu repo. Chọn workspace **Hobby**; không chuyển sang Pro
để xử lý một lỗi cấu hình. Khi GitHub hỏi quyền repo, cấp quyền cho các repo của dự án cần deploy.
Không cần tạo thêm tài khoản để vượt hạn mức.

## 2. Neon — tạo đúng một project

| # | Bạn bấm/điền | Kiểm tra trước khi tiếp tục |
| --- | --- | --- |
| N1 | `New Project` | Nếu tài khoản mới đang ở form tạo project đầu tiên, đi thẳng N2 |
| N2 | `Project name` → nhập `scw-demo` | Tên dễ nhận ra trong dashboard |
| N3 | `Region` → chọn vùng gần Render Singapore nhất trong các vùng Free đang có | Tên cloud provider có thể nằm ngay trong lựa chọn Region |
| N4 | Trong `Services`, mở `Postgres database`, chọn Postgres version `17` | Chỉ cần database; các sản phẩm tùy chọn khác không cần cho bộ này |
| N5 | `Create project` | Gói đang dùng là Free; sau tạo vào Overview |
| N6 | `Connect` trong thanh điều hướng Console | Modal `Connect to your branch` |
| N7 | Chọn branch mặc định, compute read-write, database `neondb`, role chủ như `neondb_owner` | Đây là URL admin dùng để tạo các role ứng dụng |
| N8 | Tắt `Connection pooling` | Host không có `-pooler` |
| N9 | Copy `Connection string` | Chỉ lấy URI `postgresql://...`; nếu snippet có `psql`/tên biến, lấy phần URI bên trong |

Ở máy, mở `.hosting/neon-admin.env`, dán URI sau `NEON_ADMIN_URL=` và lưu. File đã có sẵn nếu
đã chạy prepare. Không dán vào repo public, Vercel hay ô DATABASE_URL của mọi service.

## 3. CloudAMQP — tạo RabbitMQ Free

| # | Bạn bấm/điền | Kiểm tra |
| --- | --- | --- |
| Q1 | `Create New Instance` | Mở form chọn broker/plan |
| Q2 | Nhập name `scw-bus`, chọn **RabbitMQ** và **Little Lemur — Free** | Không chọn dedicated/trial trả phí |
| Q3 | `Select Region` | Chọn vùng Free gần Render nhất đang có |
| Q4 | Nếu có màn cấu hình trung gian: giữ mặc định shared plan rồi tiếp tục tới review | Gói Free không yêu cầu thông tin thanh toán |
| Q5 | `Review`/màn kiểm tra cuối → `Create Instance` | Tổng chi phí là Free trước khi xác nhận; nếu flow của shared plan ngắn hơn, bỏ qua màn không có |
| Q6 | Khi instance sẵn sàng, bấm tên `scw-bus` | Trang Instance details |
| Q7 | Trong phần kết nối, copy **AMQPS URL** đầy đủ | Có `amqps://`, user, password và vhost; không chỉ copy Host |
| Q8 | Mở nút RabbitMQ management ở góc trên trái theo tài liệu CloudAMQP, rồi copy HTTPS origin của trang quản lý | Dùng origin HTTPS, không dùng URL AMQPS hoặc chỉ tên trang customer portal |

Dán hai giá trị vào `.hosting/render-inputs.env`:

```text
BUS_URL=<AMQPS URI của bạn>
AUDIT_RABBITMQ_MANAGEMENT_URL=<HTTPS management origin>
```

Giữ nguyên username/vhost được cấp. Không đổi sang `/` hoặc import definition của stack local
vì broker shared dùng vhost riêng. Chưa có broker thật thì không bật bus bộ nhớ để giả hoàn thành.

## 4. Một lượt lệnh ở máy để tự tạo DB và bảng Copy

Trong repo cha đã tích hợp, chuẩn bị tên web dự định ở `WEB_ORIGIN` trong file riêng, ví dụ
`https://scw-ten-cua-ban.vercel.app`. Cuối quy trình phải kiểm lại domain Vercel thực tế.

Nếu chưa prepare, chỉ chạy một lần:

```bash
node scripts/prepare-cloud.mjs --prefix=scw-ten-cua-ban
```

Sau khi đã điền URI Neon/broker/Web origin, copy cả khối này vào terminal của repo cha:

```bash
node --env-file=.hosting/neon-admin.env scripts/provision-neon.mjs --apply
node --env-file=.hosting/render-inputs.env --env-file=.hosting/neon-services.env scripts/check-cloud-inputs.mjs
node scripts/hosting-copy-sheet.mjs
```

Chỉ chuyển bước nếu provisioning và preflight thành công. Bạn không tạo thủ công 7 database,
7 password hay 7 role trên UI. Script giữ lại credentials khi chạy lại.

Mở `.hosting/render-copy.html` bằng trình duyệt trên máy. Mỗi nhóm có tên service và đúng tên
biến Render; bấm **Copy**, sang Render dán vào đúng ô. Dữ liệu đang ẩn vẫn copy được. Các giá trị
YOUR-… hoặc chưa có DB sẽ bị chặn Copy để tránh đưa placeholder lên cloud. Nếu trình duyệt
chặn clipboard và hiện “Chưa copy được”, bấm Hiện/ẩn, chọn giá trị rồi Ctrl+C thủ công.

![Bảng Copy private có đánh số thao tác](anh/COPY-01.png)

1. Chọn đúng nhóm service.
2. Đối chiếu tên biến và trạng thái đã có dữ liệu.
3. Bấm Copy khi giá trị đã sẵn sàng; nút bị khóa khi chưa điền/provision.

Ảnh chụp thật công cụ cục bộ trước khi điền URI Neon; các secret đã ẩn. [Xem ảnh lớn/ảnh gốc](anh/index.html).
Đây không phải ảnh dashboard Render và không chứng minh tài nguyên cloud đã được tạo.

## 5. Render — một Blueprint cho cả backend

| # | Bạn bấm/điền | Kiểm tra |
| --- | --- | --- |
| R1 | Trong dashboard, `New` → `Blueprint` | Không chọn Web Service để tạo từng cái |
| R2 | Tìm `smart-contract-services` → `Connect` | Nếu chưa thấy repo, kết nối/cấp quyền GitHub theo màn hình Render rồi quay lại |
| R3 | Blueprint name → `scw-demo`, Branch → `main` | Mục 0 đã hoàn tất; main có mã triển khai |
| R4 | `Blueprint Path` → giữ `render.yaml` | Không chọn file compose |
| R5 | Đọc danh sách tạo mới | Đúng 8 Web Service; tất cả Free; không có disk/Render Postgres/private service trả phí |
| R6 | Điền các ô secret, theo bảng Copy bên dưới | Dùng nhóm service, không chỉ nhìn tên biến trùng nhau |
| R7 | `Deploy Blueprint` | Tên nút chính thức hiện được Render ghi như vậy, không phải lúc nào cũng là Apply |
| R8 | Theo dõi tiến trình; mở service nếu lỗi để xem logs | Deploy/build/cold start là thời gian chờ của nền tảng, không phải nút cần bấm lại liên tục |
| R9 | Mở service có tên kết thúc `-gateway`, copy URL HTTPS public | Chỉ cần **một URL gateway** cho các bước sau |

Tổng cộng **15 giá trị nhập**: 7 URI DB và 8 cấu hình còn lại. Render tự tham chiếu URL liên
service và sinh các khóa cặp/HMAC theo Blueprint; bạn không cần tự chép các URL nội bộ.

| Nhóm service trên Render | Copy từ nhóm tương ứng trong render-copy.html |
| --- | --- |
| identity | DATABASE_URL, BUS_URL, WEB_ORIGIN, JWT_PRIVATE_KEY, JWT_PUBLIC_KEY, SEED_PASSWORD |
| contract | DATABASE_URL |
| signing | DATABASE_URL, SIGNING_LOCAL_MASTER_KEY, AUDIT_ATTESTATION_PRIVATE_KEY |
| execution | DATABASE_URL |
| decision | DATABASE_URL |
| payment | DATABASE_URL |
| audit | DATABASE_URL, AUDIT_RABBITMQ_MANAGEMENT_URL |
| gateway | Không có ô secret phải tự điền trong Blueprint này |

Nếu Render đề nghị tạo bản sao do tên đã tồn tại, kiểm tra xem bạn đang tạo lại Blueprint cũ
hay lần đầu. Không bấm tạo thêm một hệ chỉ để xử lý một deployment bị lỗi.

## 6. Chỉ một URL để kiểm tra toàn backend

Trong repo cha:

```bash
node scripts/warm-gateway.mjs https://URL-GATEWAY-THUC-TE.onrender.com
```

Script kiểm tra qua endpoint health của gateway, gọi các upstream theo cấu hình sẵn, chờ cold
start và chỉ báo READY khi đủ **7 upstream** đều `ok`. Bạn không cần tạo services.json và chép
8 URL. Đây là thao tác chuẩn bị theo yêu cầu, không phải cron giữ service thức suốt ngày.

Nếu có `not-configured`, sửa env/deploy gateway; nếu còn `down`, xem logs service, kết nối Neon
và quota. Không chuyển sang bước web chỉ vì `/healthz` của gateway trả 200.

## 7. Vercel — một project web

Trước khi import, ở repo web đã tích hợp, chạy với URL gateway vừa lấy:

```bash
node scripts/configure-vercel.mjs https://URL-GATEWAY-THUC-TE.onrender.com
pnpm check:hosting
```

Đưa `vercel.json` đã cấu hình vào nhánh `main` theo quy trình Git. File này chỉ chứa URL gateway
public. Các secret vẫn ở backend. Khi bạn làm cùng agent, đây là phần agent có thể chuẩn bị
sau khi bạn cung cấp URL public của gateway; không cần gửi credential.

| # | Bạn bấm/điền | Kiểm tra |
| --- | --- | --- |
| V1 | Mở thẳng [vercel.com/new](https://vercel.com/new) | Tiết kiệm menu. Nếu đi từ dashboard, tài liệu hiện ghi `Create New` → `Project` |
| V2 | Chọn scope cá nhân/Hobby; chọn GitHub đang sở hữu repo | Không cần Pro để chạy bộ web này |
| V3 | Chọn repo `smart-contract-web` trong phần import | Nếu có nút `Import`, bấm ở đúng dòng repo |
| V4 | Project Name → tên bạn muốn; Framework → `Vite`; root thư mục repo web | Không chọn thư mục cha chứa cả backend |
| V5 | Xem Build and Output settings | Theo vercel.json: install pnpm frozen, build có guard, output `dist`; Node.js `24.x` |
| V6 | Environment variables | Không có secret nào cần nhập cho client web trong cấu hình này |
| V7 | `Deploy` trên màn xác nhận import | Nếu build guard báo gateway.invalid, URL public chưa được commit vào cấu hình |
| V8 | Khi Ready, mở domain production được gán | Ghi lại domain thật, không dùng Preview URL để trình diễn |

Nếu giao diện chỉ cho chọn Node version trong Project Settings, sau khi project được tạo vào
Settings phần build/runtime của project và kiểm `24.x`; package.json cũng đã khai báo Node 24.
Không tạo một project khác chỉ để đổi cấu hình Node.

## 8. Chốt origin và kiểm tra cuối

1. So domain Vercel thật với `WEB_ORIGIN` đã điền. Nếu trùng: bỏ qua bước cập nhật.
2. Nếu khác: Render → service Identity → `Environment` → sửa `WEB_ORIGIN` bằng origin HTTPS
   thật → lưu theo nút hiện tại của dashboard. Sau đó mở Blueprint → sync theo chức năng sync
   của Blueprint để các biến tham chiếu nhận giá trị mới, chờ deploy hoàn tất rồi chạy readiness lại.
   Các nút lưu/sync sau đăng nhập chưa được quan sát trực tiếp; cần đối chiếu màn thực tế lúc làm.
3. Trên web, đăng nhập bằng tài khoản seed và mật khẩu riêng; thử reload một route sâu, refresh
   phiên, mở PDF, tạo/ký một hợp đồng và xem thông báo. Không bật demo-login công khai để tránh
   nhập mật khẩu.
4. Sau khi thử, lưu lại URL web, URL gateway và backup .hosting riêng. Không public file Copy.

## Những phần đã giảm thao tác

- Một project Neon, script tự tạo 7 DB/role; một Blueprint tạo cả 8 backend service.
- Khóa đã được sinh một lần, không tự làm lại; bảng Copy có nhãn đúng từng service/field.
- Một URL gateway cho readiness và cấu hình web; các URL service khác tự nối bằng Blueprint.
- Vercel nhận build/output/rewrite từ cấu hình repo, không tạo proxy Function hoặc cấu hình CORS
  bên trình duyệt.

Thời gian bấm/lưu thông tin phụ thuộc trạng thái tài khoản; thời gian build và cold start phụ
thuộc nền tảng. Không cam kết một số phút cố định hoặc bảo đảm UI của ngày mai không thay đổi.

## Nguồn kiểm tra

| Nguồn | Phần đối chiếu | Trạng thái |
| --- | --- | --- |
| [Neon Manage projects](https://neon.com/docs/manage/projects) | New Project, Services/Postgres version, Create project | Tài liệu chính thức, đọc 09/12/2026; trang ghi cập nhật 01/12/2026 |
| [Neon connection details](https://github.com/neondatabase/website/blob/main/content/faqs/find-connection-details-neon-console.md) | Connect modal, database/role/branch, pooling toggle | Tài liệu chính thức, đọc 09/12/2026 |
| [Render Blueprint](https://render.com/docs/infrastructure-as-code) | New > Blueprint, Connect, Branch, Blueprint Path, Deploy Blueprint | Tài liệu chính thức, đọc 09/12/2026 |
| [Render env vars](https://render.com/docs/blueprint-spec) | Các ô sync:false và tham chiếu service | Tài liệu chính thức, đọc 09/12/2026 |
| [CloudAMQP Getting started](https://www.cloudamqp.com/docs/index.html), [RabbitMQ setup](https://www.cloudamqp.com/docs/rabbitmq-server/) và [Instance Overview](https://www.cloudamqp.com/docs/cloudamqp-overview/) | Tạo instance, chọn broker, Host/User/Vhost/AMQP URL | Tài liệu chính thức, đọc 09/12/2026; màn shared plan riêng chưa quan sát trực tiếp |
| [Vercel Managing projects](https://vercel.com/docs/projects/managing-projects) | Create New > Project, scope, import, framework/build settings | Tài liệu chính thức, đọc 09/12/2026 |
| Cửa sổ Chrome riêng | Trang đăng nhập của cả 4 nền tảng | Đã quan sát trực tiếp; dashboard sau đăng nhập chưa xác minh |

Đây là hướng dẫn chuẩn bị, không phải bằng chứng đã deploy thành công vào tài khoản thật. Các
phần xác minh account/dashboard sẽ được bổ sung sau khi đăng nhập, không dùng ảnh login thay
cho bằng chứng triển khai.
