<div align="center">

# Quản lý nhà trọ · Ngũ Hành Sơn

**Phần mềm quản lý nhiều khu trọ · 6 vai trò · Client–Server qua TCP**

[![.NET 8](https://img.shields.io/badge/.NET-8-512BD4?logo=dotnet&logoColor=white)](https://dotnet.microsoft.com/download/dotnet/8.0) [![Giao diện](https://img.shields.io/badge/Giao%20di%E1%BB%87n-HTML%20%C2%B7%20CSS%20%C2%B7%20JS%20trong%20WebView2-1B335F)](QuanLyTro/Assets/wwwroot) [![MySQL 8.0](https://img.shields.io/badge/MySQL-8.0-4479A1?logo=mysql&logoColor=white)](https://dev.mysql.com/downloads/mysql/8.0.html) [![MSTest](https://img.shields.io/badge/Test-MSTest-512BD4?logo=.net)](QuanLyTro/QuanLyTro.Tests) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Ứng dụng Windows quản lý nhiều khu trọ cho đồ án **Lập trình mạng**. Khách xem phòng trống và đặt lịch xem ngay khi mở ứng dụng, không cần tài khoản; sau khi đăng nhập, mỗi vai trò có giao diện riêng để xử lý lịch hẹn, hợp đồng, hóa đơn hoặc hồ sơ cư trú.

[🚀 Bắt đầu](#bắt-đầu) · [🔑 Tài khoản mẫu](#tài-khoản-mẫu) · [👥 Vai trò](#vai-trò) · [🧩 Tính năng](#tính-năng) · [🏗️ Kiến trúc](#kiến-trúc) · [🧪 Kiểm thử](#kiểm-thử) · [📄 Tài liệu](#tài-liệu)

</div>

## Bắt đầu

### Cài đặt

Mở PowerShell, tải repo rồi vào thư mục gốc. **Mọi lệnh bên dưới đều chạy từ thư mục này.**

```powershell
git clone https://github.com/SmallFCraft/QuanLyNhaTro.git
```

```powershell
cd QuanLyNhaTro
```

### Chạy ứng dụng

**1. Bật MySQL**, rồi khởi động server:

```powershell
dotnet run --project QuanLyTro/QuanLyTro.Server/QuanLyTro.Server.csproj
```

Lệnh mở trực tiếp cửa sổ **Quản trị server**. Server kết nối MySQL, tạo cơ sở dữ liệu `quanly_nhatro` nếu chưa có, cập nhật schema và tạo **6 tài khoản mẫu** khi bảng `tai_khoan` còn trống. Chờ màn hình tạo tài khoản hoặc đăng nhập Administrator xuất hiện, rồi giữ cửa sổ mở để phục vụ client.

- Nếu CSDL chưa có tài khoản `Administrator`, màn hình **Tạo Administrator đầu tiên** xuất hiện. Bạn tự đặt tên đăng nhập và mật khẩu; bước này chỉ tạo tài khoản quản trị, không tạo lại CSDL và không ghi đè cấu hình hay tài khoản hiện có.
- Nếu đã có `Administrator`, ứng dụng chuyển thẳng đến **Đăng nhập Administrator**. Không cần tạo lại sau mỗi lần khởi động.
- Nếu server chưa sẵn sàng, nút gửi bị khóa. Kiểm tra MySQL, `QUANLYTRO_CONN` và nhật ký tại thư mục `logs` cạnh executable (hoặc `QUANLYTRO_LOG_DIR` nếu đã cấu hình), rồi khởi động lại server khi cần.

Administrator quản trị tại server; tài khoản này không đăng nhập qua client TCP. Chế độ không giao diện dành cho kiểm thử có thể chạy bằng `dotnet run --project QuanLyTro/QuanLyTro.Server/QuanLyTro.Server.csproj -- --headless`.

**2. Nạp dữ liệu mẫu** để có khu trọ, phòng, hợp đồng và hóa đơn để thử nghiệm. Tài khoản mẫu không đi kèm phòng; không có bước này thì danh sách phòng trống sẽ rỗng. Mở MySQL CLI **tại thư mục gốc của repo**:

```powershell
mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p
```

Tại dấu nhắc `mysql>` nhập:

```sql
SOURCE Database/seed_demo.sql
```

[seed_demo.sql](Database/seed_demo.sql) thêm dữ liệu giả lập có nhãn `[Mẫu]`. Trên một cơ sở dữ liệu mới, sau khi đã tạo tài khoản mẫu, tập lệnh tạo 2 khu trọ, 6 phòng, 1 hợp đồng đang hiệu lực, 2 hóa đơn, 3 lịch xem phòng, 3 sự cố và 3 đề xuất.

- **Chạy lại không ghi đè** dữ liệu bạn đã thao tác; tập lệnh tự nhận ra đã chạy rồi và thoát.
- **Ghi cố định vào DB `quanly_nhatro`**, không đọc `QUANLYTRO_CONN`. Nếu server của bạn dùng DB khác, hãy đổi tên DB trong tệp trước khi chạy.
- **Không tạo tài khoản** và cần đủ 4 tài khoản `chutro`, `quanly`, `letan`, `nhanvien` đúng vai trò; thiếu thì báo lỗi và dừng.
- Trên DB **đã có dữ liệu**, tập lệnh chỉ bổ sung phần còn thiếu: dùng lại khu mà `quanly` đang quản lý (nếu có), và chỉ lập hợp đồng cho khách thuê demo `100000000001` khi tài khoản này chưa có phòng và chưa có lịch đặt nào.

**3. Mở ứng dụng** trong cửa sổ PowerShell thứ hai:

```powershell
dotnet run --project QuanLyTro/QuanLyTro.Client/QuanLyTro.Client.csproj
```

Màn hình đầu tiên là **Xem phòng trọ quanh Ngũ Hành Sơn** — khách có thể đặt lịch xem ngay, không cần đăng nhập. Muốn thử theo vai trò, bấm **Đăng nhập**.

> [!NOTE]
> Giao diện chỉ hoạt động khi mở qua ứng dụng. Mở trực tiếp tệp `.html` bằng trình duyệt sẽ báo *"Vui lòng mở bằng ứng dụng Quản lý nhà trọ để sử dụng chức năng này."*, vì chỉ WebView2 mới nối được xuống server TCP.

### Cấu hình

Server đọc cấu hình từ biến môi trường của **cửa sổ chạy server**:

| Biến | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `QUANLYTRO_CONN` | `Server=localhost;Port=3306;Database=quanly_nhatro;Uid=root;CharSet=utf8mb4;AllowUserVariables=True;` | Chuỗi kết nối MySQL |
| `QUANLYTRO_PORT` | `8888` | Cổng TCP của server |
| `QUANLYTRO_MAX_PACKET` | `262144` | Giới hạn byte của mỗi gói tin (1024–3145728) |

Máy đã đặt mật khẩu cho `root` hoặc đổi cổng MySQL thì đặt biến trước khi chạy server:

```powershell
$env:QUANLYTRO_CONN = "Server=localhost;Port=3306;Database=quanly_nhatro;Uid=root;Pwd=<mật khẩu MySQL của bạn>;CharSet=utf8mb4;AllowUserVariables=True;"
```

Client đọc `QUANLYTRO_HOST` (mặc định `127.0.0.1`) và `QUANLYTRO_PORT` (mặc định `8888`). Đổi cổng server thì phải đặt `QUANLYTRO_PORT` ở **cả hai** cửa sổ.

### Email và xác minh tài khoản

Tự đăng ký khách thuê cần SMTP hoạt động: điền đầy đủ biểu mẫu, yêu cầu mã email rồi nhập mã 6 số để tạo tài khoản, trừ khi Administrator tắt xác thực email ở Quản trị server → SMTP. Mã có hiệu lực 10 phút; gửi lại sau ít nhất 60 giây. Dùng đúng email đã đặt lịch để tự gắn các lịch chưa thuộc tài khoản nào. Tài khoản có sẵn và thao tác thêm khách của nhân viên không cần bước này.

Điền cấu hình vào `.env` ở gốc repo (tham khảo `.env.example`), hoặc biến môi trường của tiến trình server. Biến môi trường ưu tiên hơn file, kể cả giá trị rỗng. Bộ đọc `.env` chỉ đọc SMTP, **không đọc cấu hình MySQL**; `QUANLYTRO_CONN` vẫn phải đặt trong môi trường. Server tìm gốc repo từ thư mục chứa server, đi lên tối đa sáu cấp; nếu không tìm thấy thì dùng `.env` cạnh server. Khởi động lại server sau khi đổi `.env` hoặc biến môi trường. Không đưa `.env` hay thông tin SMTP vào Git.

Administrator cũng có thể lưu cấu hình SMTP ngay trong ứng dụng ở **Quản trị server → SMTP**. Chưa lưu gì thì server dùng `.env` hoặc biến môi trường như trên; đã lưu thì bản lưu trong CSDL ghi đè `.env` và **có hiệu lực ngay, không cần khởi động lại**. Bấm **Xoá cấu hình đã lưu** để quay về `.env`. Mật khẩu SMTP không hiển thị lại: để trống ô mật khẩu khi lưu là giữ mật khẩu đang dùng; đổi máy chủ hoặc tài khoản thì phải nhập lại. Mật khẩu SMTP lưu **dạng rõ** trong MySQL; bản sao lưu CSDL chứa nó. Nếu vai trò Administrator đang dùng phân quyền tuỳ chỉnh, tích thêm bốn quyền `CAU_HINH_EMAIL_LAY`, `CAU_HINH_EMAIL_LUU`, `CAU_HINH_EMAIL_XOA`, `CAU_HINH_EMAIL_XAC_THUC` trong trang Phân quyền.

Ở cùng trang, **Xác thực email khi đăng ký** cho phép tắt bước nhập mã: khách tự đăng ký chỉ cần điền biểu mẫu (email vẫn bắt buộc). Mặc định là bật. Khi tắt, mọi người trong mạng đều đăng ký được mà không cần mã, email họ nhập không được kiểm chứng — kể cả việc tự gắn lịch đặt xem phòng — và server giữ trần 60 lượt/giờ cho cả server, chung bộ đếm với xin mã; khởi động lại server thì đếm lại. Chỉ nên dùng khi chạy thử. Thay đổi có hiệu lực ngay và được ghi vào CSDL.

| Biến | Ý nghĩa |
| :--- | :--- |
| `QUANLYTRO_SMTP_HOST` | Máy chủ SMTP; rỗng để tắt email |
| `QUANLYTRO_SMTP_PORT` | Mặc định 587; 465 dùng TLS ngay, cổng khác bắt buộc STARTTLS |
| `QUANLYTRO_SMTP_USER` | Tài khoản SMTP do người vận hành cung cấp |
| `QUANLYTRO_SMTP_PASS` | Mật khẩu SMTP do người vận hành cung cấp |
| `QUANLYTRO_SMTP_FROM` | Địa chỉ gửi, mặc định dùng SMTP user nếu hợp lệ |
| `QUANLYTRO_SMTP_FROM_NAME` | Tên gửi, mặc định “Quản lý nhà trọ” |

Email là bắt buộc khi đặt lịch, kể cả trong modal sau đăng nhập. Giới hạn **3 lịch/ngày/email** tính mọi trạng thái, bên cạnh giới hạn 3 lịch chờ duyệt/ngày/SĐT. Email sửa trong modal chỉ áp dụng cho lịch đó, không đổi hồ sơ.

Thư xác nhận, duyệt/từ chối và gắn lịch được gửi best-effort qua hàng đợi trong tiến trình sau khi lưu thành công. SMTP lỗi, hàng đợi đầy hoặc server dừng có thể làm mất thư, nhưng không làm mất lịch. Nếu không thấy thư, kiểm tra thư rác rồi dùng **mã tra cứu lưu trên màn hình** hoặc danh sách lịch trong tài khoản; không xem email là bằng chứng duyệt lịch. SMTP lỗi khi gửi mã xác minh sẽ giữ biểu mẫu và không tạo tài khoản.

Ứng dụng dành cho máy phát triển hoặc **LAN tin cậy**, không phải dịch vụ Internet công khai. Chỉ gửi thử tới địa chỉ được phép sử dụng; không dùng tài khoản demo trên môi trường thật.

## Tài khoản mẫu

Server tạo sẵn **6 tài khoản** ở lần khởi động đầu tiên (khi bảng `tai_khoan` còn trống). **Mật khẩu trùng tên đăng nhập.**

| Vai trò | Tên đăng nhập | Mật khẩu | Dùng để thử |
| :--- | :--- | :--- | :--- |
| 👑 **Chủ trọ** | `chutro` | `chutro` | Toàn bộ hệ thống: khu trọ, phòng, hợp đồng, hóa đơn, doanh thu, duyệt đề xuất, tài khoản, phân quyền, cấu hình nhận tiền |
| 🧭 **Quản lý** | `quanly` | `quanly` | Phòng và người thuê trong khu được giao, lập hợp đồng, ghi điện nước, lập hóa đơn, duyệt lịch, gửi đề xuất |
| 📇 **Lễ tân** | `letan` | `letan` | Tra cứu phòng, duyệt/từ chối/phân công lịch kiểm tra, ghi nhận sự cố |
| 🛠️ **Nhân viên** | `nhanvien` | `nhanvien` | Nhận và hoàn thành việc xem phòng, xử lý sự cố của phòng được giao |
| 🧑 **Khách thuê** | `100000000001` | `100000000001` | Xem hợp đồng và hóa đơn của mình, nhận phòng bằng QR/PIN, báo sự cố |
| 🛡️ **Công an** | `congan` | `congan` | Tra cứu người ở theo phòng, lịch sử cư trú, xuất hồ sơ tạm trú |

> [!IMPORTANT]
> Các tài khoản trên chỉ dành cho **máy phát triển**. Tên đăng nhập của khách thuê là số CCCD; khách thuê thật tự đăng ký qua tab **Đăng ký khách thuê**, không cần tài khoản mẫu.

**Cách đăng nhập nhanh:** ở màn hình đăng nhập, mở danh sách **Tài khoản demo**, chọn vai trò — tên đăng nhập và mật khẩu được điền tự động — rồi bấm **Đăng nhập**.

Nếu cơ sở dữ liệu đã có tài khoản từ trước, server sẽ **không** tạo lại tài khoản mẫu. Muốn về trạng thái ban đầu, hãy xóa DB `quanly_nhatro` rồi chạy lại server.

## Vai trò

| Vai trò | Phạm vi công việc theo quyền mặc định |
| :--- | :--- |
| **Chủ trọ** | Được mọi thao tác trong hệ thống, kể cả quản lý tài khoản, phân quyền và xem doanh thu toàn hệ thống. |
| **Quản lý** | Quản lý phòng và người thuê trong **khu được giao**; lập hợp đồng, ghi điện nước, lập hóa đơn, điều phối lịch. Không quản lý tài khoản, không phân quyền, không có báo cáo doanh thu toàn hệ thống. |
| **Lễ tân** | Tra cứu phòng để tư vấn; duyệt, từ chối và phân công lịch kiểm tra; ghi nhận sự cố. |
| **Nhân viên** | Xem việc được giao, nhận và hoàn thành việc xem phòng; xử lý sự cố của phòng được giao. |
| **Khách thuê** | Đặt lịch, xem hợp đồng và hóa đơn của mình; nhận phòng bằng QR/PIN; gửi đề xuất, báo sự cố. |
| **Công an** | Tra cứu người ở theo phòng, xem lịch sử cư trú và xuất hồ sơ tạm trú. **Chỉ đọc**, không chỉnh sửa dữ liệu cư trú. |

Quyền được kiểm tra ở server theo nguyên tắc **deny-by-default**: thao tác không được cấp quyền sẽ bị từ chối. Chủ trọ có thể chỉnh ma trận quyền trong mục **Phân quyền**. Chi tiết nằm ở [ActionNames.cs](QuanLyTro/QuanLyTro.Shared/Protocol/ActionNames.cs) (83 action) và [DefaultPermissions.cs](QuanLyTro/QuanLyTro.Shared/Protocol/DefaultPermissions.cs).

## Tính năng

| Phân hệ | Những gì làm được |
| :--- | :--- |
| 🔐 **Tài khoản & phân quyền** | Đăng nhập, đăng ký khách thuê, đổi mật khẩu, khóa/mở khóa tài khoản, đặt lại mật khẩu, ma trận quyền theo vai trò |
| 🏘️ **Khu trọ – Phòng – Người thuê** | Thêm/sửa/xóa khu trọ và phòng, phân công quản lý khu, hồ sơ khách thuê, tạm trú, chuyển phòng, trả phòng |
| 📅 **Đặt lịch xem phòng** | Trang public không cần đăng nhập, nhận mã tra cứu, duyệt/từ chối, gán nhân viên, chuyển thành hợp đồng |
| 📝 **Hợp đồng & nhận phòng** | Lập hợp đồng, điều khoản, ghi nhận tiền cọc, gia hạn/chấm dứt, phụ lục, nhận phòng bằng QR/PIN |
| ⚡ **Điện nước & Hóa đơn** | Ghi chỉ số, tính tiền điện/nước, lập hóa đơn theo kỳ, đánh dấu đã thu, xem hóa đơn của phòng mình |
| 🛠️ **Đề xuất & Sự cố** | Gửi đề xuất sửa chữa/mua sắm/sửa giá chờ chủ trọ duyệt; báo và xử lý sự cố theo phòng |
| 👮 **Lưu trú** | Lịch sử biến động cư trú, tra cứu theo phòng, xuất hồ sơ tạm trú cho công an |
| 📊 **Thống kê** | Doanh thu, tình trạng phòng và các chỉ số vận hành cho chủ trọ |

## Kiến trúc

```mermaid
flowchart LR
    subgraph Client["Ứng dụng WinForms"]
        UI["Giao diện<br/>HTML · CSS · JS"]
        Bridge["Client C#<br/>TcpClientTransport"]
        UI -- "window.bridge.call" --> Bridge
    end
    Bridge -- "JSON qua TCP<br/>(mỗi gói kết thúc bằng \\n)" --> Server["Máy chủ C#<br/>TcpServer · RequestRouter"]
    Server -- "Session + RBAC" --> Services["Dịch vụ nghiệp vụ"]
    Services -- "SQL" --> DB[("MySQL<br/>quanly_nhatro")]
```

Ứng dụng gồm 3 project chính trong [QuanLyTro.slnx](QuanLyTro/QuanLyTro.slnx):

| Project | Vai trò |
| :--- | :--- |
| [`QuanLyTro.Server`](QuanLyTro/QuanLyTro.Server) | Máy chủ TCP đa client, toàn bộ nghiệp vụ và phân quyền, truy cập MySQL |
| [`QuanLyTro.Client`](QuanLyTro/QuanLyTro.Client) | WinForms + WebView2, chuyển tiếp yêu cầu từ giao diện xuống server |
| [`QuanLyTro.Shared`](QuanLyTro/QuanLyTro.Shared) | Gói tin, danh mục action, ma trận quyền mặc định dùng chung |
| [`QuanLyTro.Tests`](QuanLyTro/QuanLyTro.Tests) | Bộ kiểm thử MSTest |

Giao diện web chạy trên host ảo `https://app.quanlytro.local` bên trong WebView2 và **không kết nối trực tiếp đến MySQL**. Mỗi lần người dùng thao tác:

1. JavaScript gọi `window.bridge.call(action, data)` — xem [bridge.js](QuanLyTro/Assets/wwwroot/shared/js/bridge.js).
2. WebView2 chuyển tin nhắn sang C# ([Form1.cs](QuanLyTro/QuanLyTro.Client/Form1.cs)), client đóng gói và gửi qua TCP với một `requestId` riêng ([Bridge.cs](QuanLyTro/QuanLyTro.Client/Network/Bridge.cs)).
3. [TcpServer](QuanLyTro/QuanLyTro.Server/Network/TcpServer.cs) tách gói theo ký tự xuống dòng; [RequestRouter](QuanLyTro/QuanLyTro.Server/Network/RequestRouter.cs) kiểm tra phiên và quyền **trước khi** gọi dịch vụ nghiệp vụ.
4. Phản hồi được gửi về đúng `requestId` và trả lại cho JavaScript.

<details>
<summary><strong>Ví dụ gói tin và luồng đặt lịch xem phòng</strong></summary>

<br>

Gói yêu cầu (client → server):

```json
{"requestId":"0123456789abcdef0123456789abcdef","action":"PHONG_LAY_TRONG_PUBLIC","token":null,"data":{}}
```

Gói phản hồi (server → client):

```json
{"requestId":"0123456789abcdef0123456789abcdef","success":true,"message":"","data":[]}
```

```mermaid
sequenceDiagram
    autonumber
    actor K as Khách
    participant L as Lễ tân
    participant N as Nhân viên
    participant Q as Quản lý
    K->>Server: Đặt lịch xem phòng
    Note over K,Server: Lịch ở trạng thái "Chờ duyệt"
    K->>Server: Tra cứu bằng mã tra cứu
    L->>Server: Duyệt lịch, gán nhân viên
    N->>Server: Nhận việc, hoàn thành
    Q->>Server: Chuyển thành hợp đồng
```

</details>

### Luồng đặt lịch xem phòng

1. **Khách** chọn phòng trống, nhập họ tên, số điện thoại, thời gian rồi bấm **Gửi yêu cầu**. Server ghi yêu cầu đặt lịch và lịch kiểm tra tương ứng, trả về **mã tra cứu**. Lịch mới ở trạng thái *Chờ duyệt*.
2. **Lễ tân, Quản lý hoặc Chủ trọ** mở **Lịch kiểm tra**, duyệt hoặc từ chối, rồi gán nhân viên.
3. **Nhân viên** mở **Việc được giao**, nhận việc và đánh dấu hoàn thành sau buổi xem.
4. **Quản lý hoặc Chủ trọ** chuyển yêu cầu thành hợp đồng cho khách thuê.

## Bảo mật

- Mật khẩu băm bằng **PBKDF2-SHA256, 600.000 vòng**, salt riêng cho mỗi lần băm — xem [PasswordHasher.cs](QuanLyTro/QuanLyTro.Server/Security/PasswordHasher.cs).
- Đăng nhập sai **5 lần liên tiếp** thì tài khoản bị tạm khóa **1 phút**.
- Mỗi tài khoản chỉ giữ **một phiên**: đăng nhập ở nơi khác sẽ thay phiên cũ ngay lập tức.
- Toàn bộ nghiệp vụ và kiểm tra quyền nằm ở server; giao diện không thể tự cấp quyền cho mình.

## Kiểm thử

> [!WARNING]
> Bộ test tích hợp **xóa rồi tạo lại `quanly_nhatro_test`** trên MySQL cục bộ. [TestDb.cs](QuanLyTro/QuanLyTro.Tests/TestHelpers/TestDb.cs) dùng kết nối riêng (root, không mật khẩu) và không đọc `QUANLYTRO_CONN`. Chỉ chạy khi chắc chắn DB này dùng để test; không lưu dữ liệu cần giữ trong đó.

Chạy toàn bộ bộ MSTest (cần MySQL đang bật):

```powershell
dotnet test QuanLyTro/QuanLyTro.Tests/QuanLyTro.Tests.csproj
```

Chỉ kiểm tra hợp đồng giao diện HTML/JS, **không cần MySQL**:

```powershell
dotnet test QuanLyTro/QuanLyTro.Tests/QuanLyTro.Tests.csproj --filter "FullyQualifiedName~UiContractTests"
```

Các test này đọc tệp nguồn chứ không mở cửa sổ WebView2. Ngoài ra còn có:

| Cách chạy | Nội dung |
| :--- | :--- |
| [RealServerE2E.cs](QuanLyTro/QuanLyTro.Tests/E2E/RealServerE2E.cs) | Kiểm thử qua server TCP thật; bị bỏ qua mặc định, chạy thủ công khi cần |
| `node --test "QuanLyTro/Assets/wwwroot/tests/*.test.cjs"` | 488 bài test JavaScript cho logic giao diện, chỉ cần Node.js |

## Cấu trúc thư mục

```
QuanLyNhaTro/
├── Database/
│   └── seed_demo.sql              # Dữ liệu mẫu cho DB phát triển
├── docs/                          # Kế hoạch đề tài, báo cáo, phân công
├── QuanLyTro/
│   ├── Assets/wwwroot/            # Giao diện: HTML/CSS/JS, mỗi vai trò một thư mục
│   │   ├── auth/                  # Đăng nhập, đăng ký khách thuê
│   │   ├── chutro/  quanly/  letan/
│   │   ├── nhanvien/  khachthue/  congan/
│   │   ├── datlich.html           # Trang public đặt lịch xem phòng
│   │   ├── shared/                # bridge.js, CSS dùng chung
│   │   └── tests/                 # Test JavaScript (node --test)
│   ├── QuanLyTro.Client/          # WinForms + WebView2, gửi TCP
│   ├── QuanLyTro.Server/          # TCP server, services, repositories, schema
│   ├── QuanLyTro.Shared/          # Gói tin, action, ma trận quyền
│   └── QuanLyTro.Tests/           # MSTest
├── README.md
└── LICENSE
```

## Câu hỏi thường gặp

<details>
<summary><strong>Đăng nhập không được, báo "Tên đăng nhập hoặc mật khẩu không đúng"</strong></summary>

<br>

Kiểm tra xem bạn đã dùng đúng tài khoản trong bảng [Tài khoản mẫu](#tài-khoản-mẫu) chưa — mật khẩu trùng tên đăng nhập. Nếu đã đổi mật khẩu hoặc khóa tài khoản khi thử nghiệm, hãy đăng nhập bằng `chutro` để đặt lại, hoặc xóa DB `quanly_nhatro` và chạy lại server để tạo lại tài khoản mẫu.

</details>

<details>
<summary><strong>Mở ứng dụng thấy màn hình trống hoặc báo "Vui lòng mở bằng ứng dụng..."</strong></summary>

<br>

Cửa sổ trắng: chưa cài [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) — cài lại rồi mở lại ứng dụng. Thông báo *"Vui lòng mở bằng ứng dụng..."* xuất hiện khi mở tệp `.html` trực tiếp bằng trình duyệt; hãy chạy client bằng lệnh `dotnet run` như hướng dẫn.

</details>

<details>
<summary><strong>Server báo "Không thể kết nối MySQL"</strong></summary>

<br>

MySQL chưa bật, hoặc chuỗi kết nối sai. Bật MySQL, rồi đặt `QUANLYTRO_CONN` đúng với máy của bạn ở cửa sổ chạy server trước khi chạy lệnh `dotnet run` (xem [Cấu hình](#cấu-hình)).

</details>

<details>
<summary><strong>Không thấy phòng nào để đặt lịch</strong></summary>

<br>

Bạn chưa nạp [seed_demo.sql](Database/seed_demo.sql). Chạy tập lệnh như mục [Chạy ứng dụng](#chạy-ứng-dụng), hoặc đăng nhập `chutro` để tự thêm khu trọ và phòng.

</details>

<details>
<summary><strong>Đăng nhập tài khoản <code>quanly</code> nhưng không thấy dữ liệu khu nào</strong></summary>

<br>

Tài khoản `quanly` chỉ thấy dữ liệu của khu mình được giao. Hãy chạy [seed_demo.sql](Database/seed_demo.sql): tập lệnh gán tài khoản này làm quản lý của khu mẫu (hoặc khu mà tài khoản đang quản lý sẵn). Nếu vẫn không thấy, đăng nhập `chutro` rồi vào **Khu trọ** để phân công quản lý.

</details>

<details>
<summary><strong>Mã QR thanh toán trên hóa đơn có phải đã thu tiền?</strong></summary>

<br>

Không. Mã QR thanh toán dùng thông tin nhận tiền đã cấu hình; hiển thị mã không có nghĩa là hệ thống đã xác nhận thu tiền. **Đối soát tự động với SePay chưa được tích hợp** — chức năng đối soát hiện chỉ báo "chưa có nguồn giao dịch ngân hàng".

</details>

## Tài liệu

| Tài liệu | Nội dung |
| :--- | :--- |
| [Kế hoạch thực thi đề tài](docs/KEHOACH_THUC_THI_DE_TAI.md) | Mục tiêu, phạm vi, thiết kế dữ liệu, giao thức TCP và phân quyền |
| [Báo cáo đồ án](docs/Bao_cao_QuanLyPhongTro.docx) | Báo cáo tổng hợp của đồ án |
| [Ghi chú giao diện WebView2](QuanLyTro/Assets/wwwroot/README_WEBVIEW2.md) | Nguyên tắc giao diện glassmorphism và các ID bắt buộc của shell khách thuê |
| [Giấy phép MIT](LICENSE) | Điều khoản sử dụng mã nguồn |

## Đóng góp

Đồ án nhóm làm theo pull request: mỗi thành viên làm việc trên nhánh riêng, rồi mở PR vào `main`. Hãy chạy bộ test ở mục [Kiểm thử](#kiểm-thử) trước khi gửi PR.

## Giấy phép

Giấy phép [MIT](LICENSE) © 2026 Pham Huy. Ảnh minh họa trong [assets](QuanLyTro/Assets/wwwroot/assets) có nguồn và giấy phép riêng, ghi trong các tệp `*.credit.txt` cạnh ảnh.
