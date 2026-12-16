<div align="center">

# Quản lý nhà trọ · Ngũ Hành Sơn

**Ứng dụng Windows · Nhiều khu trọ · 6 vai trò client + Administrator tại server · TCP**

[![.NET 8](https://img.shields.io/badge/.NET-8-512BD4?logo=dotnet&logoColor=white)](https://dotnet.microsoft.com/download/dotnet/8.0) [![Giao diện](https://img.shields.io/badge/Giao%20di%E1%BB%87n-HTML%20%C2%B7%20CSS%20%C2%B7%20JS%20trong%20WebView2-1B335F)](QuanLyTro/Assets/wwwroot) [![MySQL 8.0](https://img.shields.io/badge/MySQL-8.0-4479A1?logo=mysql&logoColor=white)](https://dev.mysql.com/downloads/mysql/8.0.html) [![MSTest](https://img.shields.io/badge/Test-MSTest-512BD4?logo=.net)](QuanLyTro/QuanLyTro.Tests) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Đồ án **Lập trình mạng** quản lý từ khách vãng lai đặt lịch xem phòng đến xác nhận danh tính, lập hợp đồng, nhận phòng, điện nước, thanh toán và hồ sơ cư trú. Giao diện nghiệp vụ chạy trong client WinForms/WebView2; quản trị kỹ thuật có cửa sổ riêng tại server.

[Bắt đầu](#bắt-đầu) · [Tài khoản mẫu](#tài-khoản-mẫu) · [Vai trò](#vai-trò) · [Luồng thuê phòng](#luồng-thuê-phòng) · [Thanh toán](#thanh-toán-và-đối-soát) · [Kiến trúc](#kiến-trúc) · [Kiểm thử](#kiểm-thử) · [Tài liệu](#tài-liệu)

</div>

## Bắt đầu

### Chuẩn bị

- Windows, .NET SDK có thể build các project đích `net8.0-windows`, và WebView2 Runtime.
- MySQL đang chạy; tài khoản MySQL được cấu hình cần quyền tạo CSDL và cập nhật schema.
- Node.js nếu muốn chạy bộ kiểm thử JavaScript; không cần để mở ứng dụng.
- SMTP và tài khoản SePay chỉ cần cho các chức năng gửi email, xác minh email và đối soát tương ứng.

Mở PowerShell, tải repo rồi vào thư mục gốc. **Các lệnh bên dưới chạy từ thư mục gốc repo.**

```powershell
git clone https://github.com/SmallFCraft/QuanLyNhaTro.git
```

```powershell
cd QuanLyNhaTro
```

### Chạy ứng dụng

**1. Bật MySQL, rồi khởi động server:**

```powershell
dotnet run --project QuanLyTro/QuanLyTro.Server/QuanLyTro.Server.csproj
```

Server tạo CSDL `quanly_nhatro` nếu chưa có, khởi tạo/cập nhật schema và tạo **6 tài khoản demo client khi bảng `tai_khoan` còn trống**. Lệnh mở cửa sổ **Quản trị server**:

- Chưa có Administrator: tạo tài khoản quản trị đầu tiên bằng thông tin do người vận hành tự đặt. Bước này không xóa CSDL hay ghi đè tài khoản đang có.
- Đã có Administrator: đăng nhập tài khoản quản trị hiện có.
- Giữ cửa sổ server mở để phục vụ client. Nếu khởi động lỗi, kiểm tra MySQL, `QUANLYTRO_CONN` và [nhật ký máy chủ](#nhật-ký-và-giám-sát).

**Administrator chỉ đăng nhập ở cửa sổ server, không qua client TCP.** Chế độ không giao diện dành cho kiểm thử:

```powershell
dotnet run --project QuanLyTro/QuanLyTro.Server/QuanLyTro.Server.csproj -- --headless
```

Không chạy đồng thời hai server trên cùng một cổng TCP.

**2. Nạp dữ liệu phát triển nếu cần demo:**

Server chỉ tự tạo tài khoản demo, **không tự tạo khu trọ/phòng**. Sau khi server khởi tạo schema, mở MySQL CLI tại thư mục gốc repo:

```powershell
mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u root -p
```

Tại dấu nhắc `mysql>`:

```sql
SOURCE Database/seed_demo.sql
```

[seed_demo.sql](Database/seed_demo.sql) tạo dữ liệu giả lập: hai khu trọ, phòng ở nhiều trạng thái, khách thuê, hợp đồng đang hiệu lực/chờ nhận phòng, điện nước, hóa đơn, lịch xem, sự cố và đề xuất.

> [!WARNING]
> Tập lệnh ghi cố định vào **`quanly_nhatro`**, không đọc `QUANLYTRO_CONN`. Chỉ dùng cho CSDL phát triển; không chạy trên dữ liệu thật. Nếu dùng CSDL khác, kiểm tra và sửa đích trong tập lệnh trước khi chạy.

- Cần các tài khoản demo nhân sự đúng vai trò và hồ sơ khách thuê demo hợp lệ do server tạo; tập lệnh không tự thay mật khẩu để sửa dữ liệu thiếu.
- Có tạo thêm tài khoản/hồ sơ khách thuê giả lập cho các tình huống demo, nhưng không cấu hình SMTP hay tài khoản nhận tiền.
- Dùng lại khu mà quản lý demo đang phụ trách nếu hợp lệ; gặp phân công mâu thuẫn, danh tính trùng hoặc seed cũ chưa chuyển đổi thì dừng thay vì ghi chồng.
- Chạy lại giữ nguyên dữ liệu đã thao tác nhờ dấu khởi tạo `development_seed_state`; không dùng như công cụ reset.

**3. Mở client trong cửa sổ PowerShell thứ hai:**

```powershell
dotnet run --project QuanLyTro/QuanLyTro.Client/QuanLyTro.Client.csproj
```

Màn hình đầu tiên là trang xem phòng trống và đặt lịch, không bắt buộc đăng nhập. Bấm **Đăng nhập** để dùng chức năng theo vai trò.

> [!NOTE]
> Không mở trực tiếp tệp `.html` để sử dụng nghiệp vụ. Giao diện cần bridge WebView2 của ứng dụng để gửi yêu cầu xuống server TCP; trình duyệt thông thường không thay thế được client.

### Cấu hình kết nối

Server đọc các biến sau từ môi trường của **tiến trình chạy server**:

| Biến | Mặc định | Ý nghĩa |
| :--- | :--- | :--- |
| `QUANLYTRO_CONN` | `Server=localhost;Port=3306;Database=quanly_nhatro;Uid=root;CharSet=utf8mb4;AllowUserVariables=True;` | Chuỗi kết nối MySQL |
| `QUANLYTRO_PORT` | `8888` | Cổng TCP; server lắng nghe trên các địa chỉ mạng |
| `QUANLYTRO_MAX_PACKET` | `3145728` | Giới hạn byte mỗi gói; giá trị hợp lệ từ 1024 đến 3145728 |
| `QUANLYTRO_LOG_DIR` | Thư mục `logs` cạnh executable server | Nơi ghi nhật ký theo ngày |

Nếu MySQL có mật khẩu hoặc dùng cấu hình khác, đặt chuỗi kết nối trước khi chạy server; thay phần giữ chỗ bằng thông tin của máy mình, không đưa thông tin thật vào Git:

```powershell
$env:QUANLYTRO_CONN = "Server=localhost;Port=3306;Database=quanly_nhatro;Uid=root;Pwd=<mật khẩu MySQL của bạn>;CharSet=utf8mb4;AllowUserVariables=True;"
```

Client đọc `QUANLYTRO_HOST` (mặc định `127.0.0.1`) và `QUANLYTRO_PORT` (mặc định `8888`). Nếu chạy client trên máy khác trong LAN, đặt `QUANLYTRO_HOST` thành IP của máy server và cho phép cổng TCP cần thiết qua tường lửa. Đổi cổng thì đặt `QUANLYTRO_PORT` ở **cả server lẫn client**.

## Tài khoản mẫu

Có **6 vai trò demo trên client**: Chủ trọ, Quản lý, Lễ tân, Nhân viên, Khách thuê và Công an. Ở màn hình đăng nhập, chọn vai trò trong danh sách **Tài khoản demo** để ứng dụng điền tài khoản phát triển đã cấu hình, rồi bấm **Đăng nhập**.

- Administrator không nằm trong danh sách demo: người vận hành tạo tài khoản đầu tiên tại cửa sổ server.
- Tài khoản demo chỉ được tạo khi bảng `tai_khoan` trống; server không tự tạo lại hay đặt lại mật khẩu khi CSDL đã có tài khoản.
- Khách thật tự đăng ký ở tab **Đăng ký khách thuê**. Giao diện dùng CCCD làm tên đăng nhập; khách cũng có thể đăng nhập bằng email đã đăng ký.
- Quản lý cần được Chủ trọ **giao khu** để có dữ liệu; thực hiện nghiệp vụ hợp đồng còn cần **ủy quyền có hiệu lực**.

Không dùng tài khoản demo trên môi trường thật. Nếu không đăng nhập được, dùng chức năng quản lý tài khoản phù hợp để kiểm tra/đặt lại; **không xóa CSDL chỉ để reset tài khoản**.

## Vai trò

Quyền mặc định kết hợp với kiểm tra vai trò, khu phụ trách, người được giao việc và điều kiện nghiệp vụ tại server:

| Vai trò | Phạm vi công việc |
| :--- | :--- |
| **Administrator** | Chỉ tại server: tài khoản hệ thống, ma trận quyền, cấu hình nhận tiền/SePay, SMTP, xác thực email và giám sát máy chủ. Không vận hành thuê phòng thay các vai trò nghiệp vụ. |
| **Chủ trọ** | Giám sát toàn hệ thống, quản lý khu, phân công/ủy quyền Quản lý, quản lý tài khoản nhân sự Quản lý–Lễ tân–Nhân viên, duyệt đề xuất, xem doanh thu, chấm dứt hợp đồng và quản lý mẫu tài liệu hợp đồng. Không quản trị kỹ thuật, phân công lịch xem, lập hóa đơn hay thu tiền hằng ngày. |
| **Quản lý** | Vận hành phòng và người thuê trong **khu được giao**, phân công người dẫn xem, xác nhận CCCD, ghi điện nước, xem hóa đơn và **đối soát chuyển khoản trong khu mình**. Lập/gia hạn hợp đồng, điều khoản, cọc và mã nhận phòng cần ủy quyền còn hiệu lực. Không lập hóa đơn, thu tiền mặt, sửa giá thuê phòng hiện có hay cấu hình cổng thanh toán. |
| **Lễ tân** | Tư vấn, xác nhận/từ chối lịch xem, ghi nhận nhu cầu sau buổi xem, chuyển hồ sơ thuê, hỗ trợ đối chiếu tài khoản, ghi điện nước, **thu tiền mặt** và chạy đối soát chuyển khoản. Không phân công nhân viên hay lập hợp đồng. |
| **Nhân viên** | Nhận/hoàn thành lịch xem được giao, ghi kết quả buổi xem, ghi điện nước và **lập hóa đơn**, báo/xử lý sự cố theo quyền. Không thu tiền hay chạy đối soát. |
| **Khách thuê** | Đặt/nhận lịch vào tài khoản, xem và phản hồi điều khoản, nhận phòng bằng QR/PIN, xem hóa đơn phòng mình, kiểm tra chuyển khoản, nộp hồ sơ tạm trú, gửi đề xuất và báo sự cố. |
| **Công an** | Tra cứu công dân và người ở theo phòng, xem tạm trú, thống kê phường, lịch sử biến động và xuất hồ sơ. **Chỉ đọc**, không sửa dữ liệu cư trú. |

Phân quyền **deny-by-default**: action không được cấp sẽ bị từ chối. **Administrator**, không phải Chủ trọ, chỉnh ma trận trong **Quản trị server → Phân quyền**. Quyền tùy chỉnh chỉ nằm trong trần hỗ trợ của vai trò; cấp action không bỏ qua kiểm tra phạm vi và điều kiện tại dịch vụ.

Nguồn đối chiếu: [DefaultPermissions.cs](QuanLyTro/QuanLyTro.Shared/Protocol/DefaultPermissions.cs), [ActionNames.cs](QuanLyTro/QuanLyTro.Shared/Protocol/ActionNames.cs) và [RequestRouter.cs](QuanLyTro/QuanLyTro.Server/Network/RequestRouter.cs).

## Tính năng

| Phân hệ | Nội dung |
| :--- | :--- |
| **Tài khoản và quản trị** | Đăng nhập/đăng ký, đổi mật khẩu, khóa/mở khóa, đặt lại mật khẩu, phân quyền theo vai trò; tách Administrator khỏi client nghiệp vụ |
| **Khu trọ – Phòng – Người thuê** | Quản lý nhiều khu, giao khu và ủy quyền, phòng theo sức chứa/trạng thái, hồ sơ khách, chuyển/trả phòng |
| **Lịch xem và tiếp nhận thuê** | Khách vãng lai đặt lịch, mã tra cứu, xác nhận lịch, phân công dẫn xem, lưu kết quả, chờ phản hồi/không thuê/đồng ý thuê, đối chiếu CCCD |
| **Hợp đồng và bàn giao** | Điều khoản có phiên bản, phản hồi của khách, ghi nhận cọc, người ở cùng, QR/PIN một lần, gia hạn/chấm dứt |
| **Tài liệu hợp đồng** | Mẫu theo khu, phiên bản tài liệu, dữ liệu hợp đồng và tệp PDF đính kèm |
| **Điện nước và hóa đơn** | Chỉ số liên tục theo kỳ, tiền điện/nước, phí khác, lập hóa đơn, thu tiền mặt, QR chuyển khoản và đối soát SePay |
| **Đề xuất và sự cố** | Gửi đề xuất để Chủ trọ phê duyệt, báo sự cố và theo dõi kết quả xử lý |
| **Cư trú** | Hồ sơ tạm trú và tệp đính kèm, tra cứu người đại diện/người ở cùng, lịch sử nhận/chuyển/trả phòng, xuất hồ sơ |
| **Thống kê và giám sát** | Doanh thu/tình trạng phòng cho Chủ trọ; thống kê cư trú cho Công an; trạng thái server và nhật ký cho Administrator |

## Luồng thuê phòng

**Xác nhận lịch xem, phân công người dẫn và xác nhận người thuê là ba việc khác nhau.** Hoàn thành buổi xem không tự tạo hợp đồng hay đồng nghĩa khách đã thuê.

1. **Khách vãng lai hoặc khách đã đăng nhập** chọn phòng trống, nhập họ tên, SĐT, **email**, thời gian tương lai và số người ở. Server kiểm tra sức chứa, tạo lịch *Chờ xác nhận* và trả **mã tra cứu**. Giữ mã để theo dõi khi chưa có tài khoản.
2. **Lễ tân xác nhận hoặc từ chối lịch**. Xác nhận chỉ chốt cuộc hẹn, không chọn người dẫn xem và không phê duyệt hợp đồng. Quản lý cũng có quyền xử lý lịch trong khu mình.
3. **Quản lý phân công Nhân viên** sau khi lịch được xác nhận. Nhân viên nhận việc, dẫn xem và ghi kết quả để hoàn thành; không tự phân công cho người khác.
4. Sau buổi xem, **Lễ tân ghi nhận quyết định của khách**: *Chờ phản hồi*, *Khách không thuê*, hoặc *Khách đồng ý thuê — chuyển quản lý*. Quyết định thuê được lưu riêng, không xóa kết quả buổi xem; có thể xử lý tiếp lịch đang chờ phản hồi.
5. **Khách đăng ký tài khoản** nếu chưa có. Dùng đúng email đặt lịch để tự gắn các lịch chưa có chủ tài khoản; cũng có thể nhận lịch bằng mã tra cứu. **Quản lý đối chiếu trực tiếp CCCD với tài khoản** trước khi lập hợp đồng, không suy danh tính chỉ từ SĐT.
6. **Quản lý được Chủ trọ ủy quyền** lập hợp đồng cho yêu cầu đã xác nhận trong khu mình. Hợp đồng chờ nhận phòng có điều khoản, **chưa cấp QR/PIN ngay khi tạo**.
7. **Khách đọc và đồng ý hoặc từ chối điều khoản** trong tài khoản. Trước khi cấp mã, cần đồng ý phiên bản hiện tại, ghi nhận đủ cọc nếu hợp đồng có cọc và khai báo đủ người ở cùng theo số người trong hợp đồng.
8. **Quản lý cấp mã nhận phòng**. Khách dùng QR/PIN đúng hợp đồng để nhận phòng; server kiểm tra lại điều kiện, chuyển hợp đồng sang hiệu lực và ghi nhận cư trú. Mã có hạn, chỉ dùng một lần; cấp lại mã làm mã cũ mất hiệu lực. Đổi điều khoản phải lấy lại sự đồng ý của khách trước khi cấp mã.

> [!NOTE]
> Phân công quản lý khu không tự đồng nghĩa có quyền đại diện lập hợp đồng. Chủ trọ ghi nhận văn bản và thời hạn ủy quyền ở nghiệp vụ khu trọ; Quản lý chỉ thực hiện các thao tác hợp đồng cần ủy quyền khi còn hiệu lực.

## Thanh toán và đối soát

### Cấu hình nhận tiền

Hiện hệ thống dùng **một cấu hình tài khoản ngân hàng nhận tiền chung**, không phải mỗi khu một tài khoản riêng. **Administrator** lưu ngân hàng, số tài khoản, chủ tài khoản, mẫu QR và API token SePay tại **Quản trị server → Cấu hình**. Chủ trọ và Quản lý không có quyền sửa cấu hình này; token không trả cho client nghiệp vụ.

Chưa có token SePay vẫn có thể hiển thị QR tĩnh nếu đủ thông tin ngân hàng, nhưng **không đối soát được**. Token và tài khoản ngân hàng phải do người vận hành cung cấp; không dùng thông tin giả để thử chuyển tiền.

### Ghi nhận thanh toán

- **Nhân viên** chốt chỉ số/lập hóa đơn theo kỳ. Quản lý và Lễ tân có thể ghi chỉ số theo quyền; không tự lập hóa đơn bằng quyền này.
- **Tiền mặt:** chỉ Lễ tân bấm **Thu tiền mặt**. Quản lý không có quyền này.
- **Chuyển khoản:** khách hoặc Lễ tân mở thông tin QR của hóa đơn. Hiển thị QR **không có nghĩa đã thu tiền**; không có nút tự đánh dấu chuyển khoản thành công.
- **SePay đã được tích hợp:** server tự đối soát mỗi phút khi cấu hình hợp lệ. Lễ tân và Quản lý có thể bấm **Đối soát chuyển khoản**; Quản lý chỉ đối soát hóa đơn trong khu phụ trách. Khách có thể kiểm tra thanh toán cho phòng của mình.
- Chỉ ghi nhận khi giao dịch vào đúng ngân hàng/tài khoản, **khớp chính xác số tiền và nội dung mã hóa đơn + kỳ cước**. Mã giao dịch không được sử dụng để thu trùng; hóa đơn đã thu không thu lại.
- Thiếu cấu hình, mất kết nối, hết thời gian chờ hoặc giao dịch chưa khớp không được xem là thanh toán thành công. Kiểm tra thông báo và trạng thái hóa đơn trước khi xác nhận với khách.

Đối soát hóa đơn không thay thế bước ghi nhận tiền cọc trong luồng hợp đồng.

## Email và xác minh tài khoản

Email bắt buộc khi đặt lịch và tự đăng ký khách thuê. Theo mặc định, đăng ký cần xin mã email 6 số; mã có hiệu lực 10 phút, gửi lại sau ít nhất 60 giây. Email trùng lịch vãng lai được dùng để gắn các lịch chưa thuộc tài khoản nào.

**Administrator → SMTP → Xác thực email khi đăng ký** cho phép tắt riêng bước nhập mã:

- Tắt xác thực thì email vẫn bắt buộc, nhưng khách có thể đăng ký khi không có SMTP hoạt động.
- **Tắt SMTP không tự tắt xác thực email**, và xóa cấu hình SMTP đã lưu cũng không đổi công tắc xác thực.
- Đổi công tắc có hiệu lực ngay và lưu qua lần khởi động sau. Khi tắt, email và việc gắn lịch theo email không được kiểm chứng; chỉ nên dùng để chạy thử. Server vẫn giới hạn lượt đăng ký.

### Nguồn cấu hình SMTP

Ưu tiên từ cao xuống thấp:

1. Bản lưu ở **Quản trị server → SMTP** trong CSDL: lưu/xóa có hiệu lực ngay, không cần khởi động lại.
2. Biến môi trường của tiến trình server, kể cả khi giá trị rỗng.
3. Tệp `.env` ở gốc repo; xem [.env.example](.env.example). Không tìm thấy gốc repo thì dùng `.env` cạnh server.

Bộ đọc `.env` **chỉ đọc SMTP**, không đọc `QUANLYTRO_CONN` hay cấu hình TCP. Đổi `.env`/biến môi trường cần khởi động lại server; bản lưu trong CSDL vẫn được ưu tiên nếu chưa xóa.

| Biến | Ý nghĩa |
| :--- | :--- |
| `QUANLYTRO_SMTP_HOST` | Máy chủ SMTP; rỗng để ngừng gửi khi không có bản lưu CSDL ghi đè |
| `QUANLYTRO_SMTP_PORT` | Mặc định 587; 465 dùng TLS ngay, các cổng khác dùng STARTTLS |
| `QUANLYTRO_SMTP_USER` | Tài khoản SMTP do người vận hành cung cấp |
| `QUANLYTRO_SMTP_PASS` | Mật khẩu SMTP |
| `QUANLYTRO_SMTP_FROM` | Địa chỉ gửi; mặc định lấy SMTP user nếu là email hợp lệ |
| `QUANLYTRO_SMTP_FROM_NAME` | Tên gửi; mặc định “Quản lý nhà trọ” |

Mật khẩu SMTP không hiển thị lại qua giao diện; để trống khi lưu là giữ mật khẩu cũ, đổi máy chủ/tài khoản thì phải nhập lại. Mật khẩu SMTP lưu **dạng rõ trong MySQL**; bảo vệ bản sao lưu CSDL và không đưa `.env`, mật khẩu hay API token vào Git.

Email thông báo đặt lịch được gửi best-effort sau khi lưu nghiệp vụ: SMTP lỗi, hàng đợi đầy hoặc server dừng có thể làm mất thư, **không làm mất lịch**. Dùng mã tra cứu/danh sách lịch để xem trạng thái; email không thay thế kết quả tại server. Xin mã xác minh thất bại thì không tạo tài khoản.

Giới hạn đặt lịch: **3 lịch/ngày/email** tính mọi trạng thái, cùng giới hạn **3 yêu cầu chờ duyệt/ngày/SĐT**. Sửa email trong một lịch không tự đổi email hồ sơ.

## Nhật ký và giám sát

Administrator mở **Quản trị server → Giám sát máy chủ** để xem trạng thái TCP/CSDL, số client kết nối, IP LAN và nhật ký; có lọc mức độ, ngày, action, kết quả, IP client và tìm kiếm. Nhật ký tự cập nhật, có thể tạm dừng khi đọc.

- Tệp: `logs/server-yyyy-MM-dd.log` cạnh executable server, hoặc thư mục đặt bằng `QUANLYTRO_LOG_DIR`.
- Khi chạy Debug từ nguồn, đường dẫn thường là `QuanLyTro/QuanLyTro.Server/bin/Debug/net8.0-windows/logs/`.
- Nhật ký kỹ thuật phục vụ chẩn đoán kết nối/request/lỗi, không thay thế dữ liệu hợp đồng, hóa đơn hay lịch sử cư trú trong CSDL.

## Kiến trúc

```mermaid
flowchart LR
    subgraph Client["Client WinForms / WebView2"]
        UI["HTML · CSS · JS"]
        Bridge["Bridge C#"]
        UI -- "window.bridge.call" --> Bridge
    end
    Bridge -- "JSON qua TCP, kết thúc bằng newline" --> Router["TcpServer · RequestRouter"]
    Admin["Administrator tại cửa sổ server"] -- "HandleConsoleAsync" --> Router
    Router -- "Session · RBAC · phạm vi" --> Services["Dịch vụ nghiệp vụ"]
    Services -- "SQL" --> DB[("MySQL")]
```

Có ba project ứng dụng và một project kiểm thử trong [QuanLyTro.slnx](QuanLyTro/QuanLyTro.slnx):

| Project | Vai trò |
| :--- | :--- |
| [QuanLyTro.Server](QuanLyTro/QuanLyTro.Server) | TCP server, quản trị tại máy chủ, nghiệp vụ, phân quyền, MySQL, email và đối soát |
| [QuanLyTro.Client](QuanLyTro/QuanLyTro.Client) | WinForms/WebView2, bridge và kết nối TCP |
| [QuanLyTro.Shared](QuanLyTro/QuanLyTro.Shared) | Gói tin, action, mô hình và quyền mặc định |
| [QuanLyTro.Tests](QuanLyTro/QuanLyTro.Tests) | MSTest: logic, tích hợp, TCP và kiểm tra hợp đồng giao diện |

Client dùng host ảo `https://app.quanlytro.local`; cửa sổ quản trị dùng `https://admin.quanlytro.local`. Đây là nội dung cục bộ trong WebView2, **không phải website HTTP để mở thay cho ứng dụng**, và giao diện không kết nối trực tiếp tới MySQL.

Mỗi yêu cầu đi từ [bridge.js](QuanLyTro/Assets/wwwroot/shared/js/bridge.js) qua [client C#](QuanLyTro/QuanLyTro.Client/Network/Bridge.cs), tới [RequestRouter](QuanLyTro/QuanLyTro.Server/Network/RequestRouter.cs), rồi tới dịch vụ. Gói JSON có `requestId`, `action`, `token`, `data`; phản hồi tương ứng có `success`, `message`, `data`. Server kiểm tra phiên và quyền trước khi thực thi.

## Bảo mật và phạm vi triển khai

- Mật khẩu tài khoản băm bằng **PBKDF2-SHA256, 600.000 vòng**, salt riêng; xem [PasswordHasher.cs](QuanLyTro/QuanLyTro.Server/Security/PasswordHasher.cs).
- Sai đăng nhập 5 lần liên tiếp thì tạm khóa 1 phút; mỗi tài khoản chỉ giữ một phiên, đăng nhập nơi khác thay thế phiên cũ.
- Server kiểm tra quyền và phạm vi mỗi yêu cầu; ẩn nút ở giao diện không phải cơ chế bảo vệ duy nhất.
- Mã tra cứu, mã nhận phòng và API token cần được bảo vệ. Tra cứu public không trả thông tin liên hệ hay định danh tài khoản.
- Mô hình hiện tại dành cho **máy phát triển/LAN tin cậy**, không phải dịch vụ Internet công khai. Sao lưu dữ liệu trước khi thử seed, migration hoặc kiểm thử có thao tác xóa CSDL; không dùng thông tin demo cho vận hành thật.

## Kiểm thử

> [!WARNING]
> Một phần bộ test tích hợp **xóa rồi tạo lại `quanly_nhatro_test`**. [TestDb.cs](QuanLyTro/QuanLyTro.Tests/TestHelpers/TestDb.cs) dùng kết nối MySQL cục bộ riêng, không đọc `QUANLYTRO_CONN`. Chỉ chạy khi chắc chắn CSDL này dùng để test, không chứa dữ liệu cần giữ. Các test luồng cô lập còn tạo schema tên `quanly_nhatro_test_flow_…` và tự dọn sau khi chạy.

Chạy MSTest khi MySQL đã bật và CSDL test có thể xóa:

```powershell
dotnet test QuanLyTro/QuanLyTro.Tests/QuanLyTro.Tests.csproj
```

Chỉ kiểm tra hợp đồng giao diện HTML/JS, không cần MySQL:

```powershell
dotnet test QuanLyTro/QuanLyTro.Tests/QuanLyTro.Tests.csproj --filter "FullyQualifiedName~UiContractTests"
```

Chạy test JavaScript bằng Node.js:

```powershell
node --test "QuanLyTro/Assets/wwwroot/tests/*.test.cjs"
```

Phân biệt mức kiểm chứng:

| Loại | Chứng minh được |
| :--- | :--- |
| `UiContractTests` và test JavaScript | Cấu trúc nguồn, quyền/nút và logic giao diện trong môi trường test; **không mở cửa sổ WebView2 thật** |
| Test tích hợp dịch vụ/MySQL | Quy tắc nghiệp vụ, phạm vi dữ liệu, transaction và lưu trữ |
| [DienNuocHoaDonTcpE2ETests](QuanLyTro/QuanLyTro.Tests/E2E/DienNuocHoaDonTcpE2ETests.cs) và [XacThucEmailTcpE2ETests](QuanLyTro/QuanLyTro.Tests/E2E/XacThucEmailTcpE2ETests.cs) | Khởi động server thật và gửi yêu cầu qua TCP trên dữ liệu cô lập; không đồng nghĩa đã thao tác UI native |
| [RealServerE2E.cs](QuanLyTro/QuanLyTro.Tests/E2E/RealServerE2E.cs) | Test kết nối server có sẵn, được đánh dấu bỏ qua mặc định; không xem là đã chạy khi bộ test chỉ báo skipped |
| E2E native | Cần mở client WinForms/WebView2 và thao tác các vai trò với server/MySQL; build hay test nguồn không thay thế bước này |

Không cố định tổng số test trong README vì thay đổi theo mã nguồn; xem kết quả thực tế của mỗi lần chạy.

## Cấu trúc thư mục

```text
QuanLyNhaTro/
├── Database/seed_demo.sql         # Dữ liệu giả lập cho DB phát triển
├── docs/                          # Kế hoạch đề tài, báo cáo, phân công
├── QuanLyTro/
│   ├── Assets/wwwroot/
│   │   ├── administrator/         # Chỉ cửa sổ server sử dụng
│   │   ├── auth/                  # Đăng nhập, đăng ký khách thuê
│   │   ├── chutro/  quanly/  letan/
│   │   ├── nhanvien/  khachthue/  congan/
│   │   ├── datlich.html           # Xem phòng và đặt lịch public
│   │   ├── shared/                # Bridge, bảng, lịch, thành phần dùng chung
│   │   └── tests/                 # Test JavaScript
│   ├── QuanLyTro.Client/          # WinForms/WebView2, kết nối TCP
│   ├── QuanLyTro.Server/          # Quản trị, TCP, nghiệp vụ, MySQL
│   ├── QuanLyTro.Shared/          # Gói tin, action, quyền
│   └── QuanLyTro.Tests/           # MSTest
├── .env.example                   # Mẫu cấu hình SMTP, không chứa khóa thật
├── README.md
└── LICENSE
```

## Câu hỏi thường gặp

**Không đăng nhập được?** Kiểm tra server và đúng vai trò trong danh sách demo. Tài khoản đã đổi mật khẩu hoặc bị khóa cần được xử lý bằng chức năng quản lý tài khoản phù hợp; server không tự reset tài khoản cũ. Administrator đăng nhập ở cửa sổ server, không phải client.

**Cửa sổ trắng hoặc báo “Vui lòng mở bằng ứng dụng…”?** Kiểm tra WebView2 Runtime nếu khởi tạo cửa sổ thất bại. Nếu đang mở tệp HTML bằng trình duyệt, hãy chạy client theo hướng dẫn.

**Server không kết nối MySQL?** Bật MySQL, kiểm tra `QUANLYTRO_CONN` trong môi trường của tiến trình server, rồi đọc log khởi động. Đặt chuỗi kết nối MySQL trong `.env` sẽ không có hiệu lực.

**Không thấy phòng trống?** Có thể chưa có dữ liệu hoặc phòng đang thuê/bảo trì/được giữ theo hợp đồng. Nạp seed trên CSDL phát triển; nếu tạo dữ liệu thủ công thì Chủ trọ tạo khu/giao Quản lý, Quản lý thêm phòng trong khu mình.

**Quản lý không thấy khu hoặc không lập được hợp đồng?** Chủ trọ cần giao khu; hợp đồng còn cần ủy quyền đúng quản lý, đúng khu và còn hạn. Có quyền xem phòng không đồng nghĩa có quyền sửa cấu hình nhận tiền hay thu tiền mặt.

**Đã có QR tại sao hóa đơn vẫn chưa thu?** QR chỉ là hướng dẫn chuyển khoản. Trạng thái chỉ đổi sau khi Lễ tân ghi nhận tiền mặt hoặc SePay xác nhận giao dịch phù hợp. Kiểm tra cấu hình và bấm đối soát đúng phạm vi; không tự sửa trạng thái để bỏ qua đối soát.

**SMTP tắt nhưng đăng ký vẫn yêu cầu mã?** SMTP và công tắc xác thực là hai cấu hình riêng. Khi demo không dùng email, Administrator phải tắt **Xác thực email khi đăng ký**; email vẫn là trường bắt buộc.

## Tài liệu

| Tài liệu | Nội dung |
| :--- | :--- |
| [Kế hoạch thực thi đề tài](docs/KEHOACH_THUC_THI_DE_TAI.md) | Bối cảnh, phạm vi và kế hoạch đồ án; có thể phản ánh giai đoạn thiết kế trước |
| [Báo cáo đồ án](docs/Bao_cao_QuanLyPhongTro.docx) | Báo cáo tổng hợp; đối chiếu mã hiện tại khi có khác biệt |
| [Giấy phép MIT](LICENSE) | Điều khoản sử dụng mã nguồn |

## Đóng góp

Đồ án nhóm tích hợp thay đổi bằng pull request vào `main`. Giữ thay đổi đúng phạm vi, không đưa cấu hình/mật khẩu thật vào Git, cập nhật tài liệu khi đổi nghiệp vụ và chạy các kiểm thử liên quan trước khi gửi PR.

## Giấy phép

Giấy phép [MIT](LICENSE) © 2026 Pham Huy. Ảnh minh họa trong [assets](QuanLyTro/Assets/wwwroot/assets) có nguồn và giấy phép riêng, ghi trong các tệp `*.credit.txt` cạnh ảnh.
