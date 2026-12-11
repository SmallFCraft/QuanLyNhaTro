using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using MySqlConnector;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
[DoNotParallelize]
public sealed class ContractDocumentTests
{
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value, JsonDefaults.Options);
    private static readonly byte[] Pdf = Encoding.ASCII.GetBytes("%PDF-1.4\ncontract fixture\n%%EOF");

    [TestMethod]
    public void Rules_TemplatesRejectUnknownMalformedHtmlAndMissingFields()
    {
        Assert.AreEqual("Hello {{ khachHoTen }}", ContractDocumentRules.ValidateTemplate(" Hello {{ khachHoTen }} "));
        Assert.AreEqual("Hello Tenant", ContractDocumentRules.Render("Hello {{ khachHoTen }}", new Dictionary<string, string> { ["khachHoTen"] = "Tenant" }));
        foreach (var invalid in new[] { "", "{{unknown}}", "{{khachHoTen}", "{{ khach-ho-ten }}", "<script>alert(1)</script>", "text\0", new string('x', ContractDocumentRules.MaxTextLength + 1) })
            Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.ValidateTemplate(invalid), invalid[..Math.Min(invalid.Length, 60)]);
        Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Render("{{khachHoTen}}", new Dictionary<string, string>()));
        Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Render("{{khachHoTen}}", new Dictionary<string, string> { ["khachHoTen"] = " " }));
    }

    [TestMethod]
    public void Rules_FieldsAreBoundedWhitelistedAndCannotOverwriteTrustedValues()
    {
        foreach (var invalid in new[] { "{\"boSung\":[]}", "{\"boSung\":{\"unknown\":\"x\"}}", "{\"boSung\":{\"giaThue\":1}}", "{\"boSung\":{\"dienTich\":\"a\",\"dienTich\":\"b\"}}", "{\"boSung\":{\"dienTich\":\"<b>30</b>\"}}" })
        {
            using var document = JsonDocument.Parse(invalid);
            Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Fields(document.RootElement, "boSung"));
        }
        Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Fields(Json(new { boSung = new { dienTich = new string('x', 2001) } }), "boSung"));
        var oversized = ContractDocumentRules.Tokens.Take(9).ToDictionary(t => t, _ => new string('x', 2000));
        Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Fields(Json(new { boSung = oversized }), "boSung"));
        var trusted = new Dictionary<string, string> { ["giaThue"] = "2500000", ["khachHoTen"] = "Tenant", ["dienTich"] = "" };
        var extra = ContractDocumentRules.Fields(Json(new { boSung = new { giaThue = "1", khachHoTen = "Forged", dienTich = "30" } }), "boSung");
        var merged = ContractDocumentRules.Merge(trusted, extra);
        Assert.AreEqual("2500000", merged["giaThue"]);
        Assert.AreEqual("Tenant", merged["khachHoTen"]);
        Assert.AreEqual("30", merged["dienTich"]);
        Assert.AreEqual("", trusted["dienTich"]);
    }

    [TestMethod]
    public void Rules_PdfChecksMagicExtensionBase64AndExactSizeBoundary()
    {
        var maximum = new byte[1572864];
        Pdf.CopyTo(maximum, 0);
        CollectionAssert.AreEqual(maximum, ContractDocumentRules.Pdf(Convert.ToBase64String(maximum), "contract.PDF"));
        foreach (var invalid in new[] { "", "%%%", Convert.ToBase64String(Encoding.ASCII.GetBytes("not a PDF")) })
            Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Pdf(invalid, "contract.pdf"));
        Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Pdf(Convert.ToBase64String(Pdf), "contract.html"));
        var oversized = new byte[1572865];
        Pdf.CopyTo(oversized, 0);
        Assert.ThrowsException<ValidationException>(() => ContractDocumentRules.Pdf(Convert.ToBase64String(oversized), "contract.pdf"));
    }

    [TestMethod]
    public async Task IsolatedDatabase_RealTcp_VersionsSnapshotsAuthorizationAndAppendOnlyAttachments()
    {
        var databaseName = "quanly_contract_e2e_" + Guid.NewGuid().ToString("N");
        var connection = new MySqlConnectionStringBuilder(TestDb.ConnectionString) { Database = "", Pooling = false };
        var created = false;
        TcpServer? server = null;
        using var cancellation = new CancellationTokenSource();
        try
        {
            await using (var admin = new MySqlConnection(connection.ConnectionString))
            {
                await admin.OpenAsync();
                await using var command = admin.CreateCommand();
                command.CommandText = $"CREATE DATABASE `{databaseName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci";
                await command.ExecuteNonQueryAsync();
                created = true;
            }
            connection.Database = databaseName;
            var db = new Database(connection.ConnectionString);
            Assert.AreEqual(databaseName, await db.ScalarT<string>("SELECT DATABASE()"));
            await new SchemaInitializer(db).InitializeAsync();
            var sessions = new SessionStore();
            var router = new RequestRouter(db, sessions);
            server = new TcpServer(new ServerOptions { TcpPort = 0 }, router.HandleAsync, sessions);
            await server.StartAsync(cancellation.Token);
            var port = (await server.MonitorAsync("127.0.0.1"))!.CongTcp;
            var site = await db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Contract A','Site A address')");
            var otherSite = await db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Contract B','Site B address')");
            var room = await db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@site,'A101',2500000,2)", new { site });
            async Task<SessionInfo> Account(string name, VaiTroNguoiDung role, int? siteId = null)
            {
                var id = await db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES (@name,'unused-session-fixture',@name,@role,@siteId)", new { name, role = role.ToString(), siteId });
                if (role == VaiTroNguoiDung.KhachThue)
                    await db.ExecuteAsync("INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan) VALUES (@id,@cccd,'2000-01-01','0900000000','Tenant address')", new { id, cccd = id.ToString("D12") });
                var session = new SessionInfo(id, name, role, siteId, null, Guid.NewGuid().ToString("N"));
                await sessions.AddAsync(session);
                return session;
            }
            var owner = await Account("owner", VaiTroNguoiDung.ChuTro);
            var manager = await Account("manager-a", VaiTroNguoiDung.QuanLy, site);
            var crossSiteManager = await Account("manager-b", VaiTroNguoiDung.QuanLy, otherSite);
            var tenant = await Account("tenant", VaiTroNguoiDung.KhachThue);
            var unrelatedTenant = await Account("unrelated", VaiTroNguoiDung.KhachThue);
            var staff = await Account("staff", VaiTroNguoiDung.NhanVien);
            await db.ExecuteAsync("UPDATE khu_tro SET quan_ly_tai_khoan_id=@manager WHERE id=@site", new { manager = manager.TaiKhoanId, site });
            var contract = await db.ExecuteAsync("INSERT INTO hop_dong (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc) VALUES (@room,@tenant,'2026-01-01','2027-01-01',2500000,5000000)", new { room, tenant = tenant.TaiKhoanId });
            async Task<ResponsePacket> Send(SessionInfo user, string action, object payload)
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
                using var client = new TcpClient();
                await client.ConnectAsync(IPAddress.Loopback, port, timeout.Token);
                var request = RequestPacket.Create(action, user.Token, payload);
                await client.GetStream().WriteAsync(Encoding.UTF8.GetBytes(JsonDefaults.Serialize(request) + "\n"), timeout.Token);
                using var reader = new StreamReader(client.GetStream(), Encoding.UTF8);
                var line = await reader.ReadLineAsync(timeout.Token);
                Assert.IsNotNull(line, action);
                var response = JsonDefaults.Deserialize<ResponsePacket>(line)!;
                Assert.AreEqual(request.RequestId, response.RequestId);
                return response;
            }
            async Task<JsonElement> Ok(SessionInfo user, string action, object payload)
            {
                var response = await Send(user, action, payload);
                Assert.IsTrue(response.Success, action + ": " + response.Message);
                return Json(response.Data!);
            }
            async Task Denied(SessionInfo user, string action, object payload)
            {
                var response = await Send(user, action, payload);
                Assert.IsFalse(response.Success, action);
                Assert.IsFalse(response.SessionInvalid, "Expected authorization/validation denial, not invalid session.");
            }
            object Template(string text, string landlord = "Owner original") => new { khuTroId = site, ten = "Lease", noiDung = text, thongTinChuTro = new { chuTroHoTen = landlord }, tenFile = "source.pdf", noiDungBase64 = Convert.ToBase64String(Pdf) };
            const string templateText = "{{chuTroHoTen}} | {{khachHoTen}} | {{khachCccd}} | {{soPhong}} | {{giaThue}} | {{tienCoc}} | {{dienTich}}";
            var firstTemplate = await Ok(owner, ActionNames.HOP_DONG_MAU_LUU, Template(templateText));
            var firstTemplateId = firstTemplate.GetProperty("id").GetInt32();
            Assert.AreEqual(1, firstTemplate.GetProperty("phienBan").GetInt32());
            var data = await Ok(manager, ActionNames.HOP_DONG_TAI_LIEU_DU_LIEU, new { hopDongId = contract });
            Assert.AreEqual("A101", data.GetProperty("duLieu").GetProperty("soPhong").GetString());
            Assert.AreEqual("", data.GetProperty("duLieu").GetProperty("khachDiaChi").GetString(), "Que quan is not the tenant's current address.");
            Assert.AreEqual("", data.GetProperty("soUyQuyenHienTai").GetString());
            object Generate(int templateId) => new { hopDongId = contract, mauId = templateId, boSung = new { dienTich = "30", giaThue = "1", khachHoTen = "Forged", khachCccd = "000000000000", soPhong = "FORGED", chuTroHoTen = "Forged owner" } };
            await Denied(manager, ActionNames.HOP_DONG_TAI_LIEU_TAO, Generate(firstTemplateId));
            await db.ExecuteAsync("INSERT INTO khu_tro_uy_quyen (khu_tro_id,quan_ly_tai_khoan_id,nguoi_cap_tai_khoan_id,so_van_ban,ngay_bat_dau,ngay_ket_thuc) VALUES (@site,@manager,@owner,'E2E-DELEGATION',DATE_SUB(CURDATE(),INTERVAL 1 DAY),DATE_ADD(CURDATE(),INTERVAL 1 DAY))", new { site, manager = manager.TaiKhoanId, owner = owner.TaiKhoanId });
            data = await Ok(manager, ActionNames.HOP_DONG_TAI_LIEU_DU_LIEU, new { hopDongId = contract });
            Assert.AreEqual("E2E-DELEGATION", data.GetProperty("soUyQuyenHienTai").GetString());
            var firstDocument = await Ok(manager, ActionNames.HOP_DONG_TAI_LIEU_TAO, Generate(firstTemplateId));
            var documentId = firstDocument.GetProperty("id").GetInt32();
            var values = firstDocument.GetProperty("duLieu");
            Assert.AreEqual("tenant", values.GetProperty("khachHoTen").GetString());
            Assert.AreEqual(tenant.TaiKhoanId.ToString("D12"), values.GetProperty("khachCccd").GetString());
            Assert.AreEqual("A101", values.GetProperty("soPhong").GetString());
            Assert.AreEqual(2500000m, decimal.Parse(values.GetProperty("giaThue").GetString()!, System.Globalization.CultureInfo.InvariantCulture));
            Assert.AreEqual("Owner original", values.GetProperty("chuTroHoTen").GetString());
            Assert.AreEqual("30", values.GetProperty("dienTich").GetString());
            Assert.AreEqual("E2E-DELEGATION", values.GetProperty("soUyQuyen").GetString());
            var snapshot = await db.ScalarT<string>("SELECT du_lieu FROM hop_dong_tai_lieu WHERE id=@id", new { id = documentId });
            var secondPdf = Encoding.ASCII.GetBytes("%PDF-1.4\nsecond template source\n%%EOF");
            var secondTemplate = await Ok(owner, ActionNames.HOP_DONG_MAU_LUU, new { khuTroId = site, ten = "Lease changed", noiDung = "Changed {{khachHoTen}}", thongTinChuTro = new { chuTroHoTen = "Owner changed", soUyQuyen = "PROFILE-REFERENCE" }, tenFile = "second.pdf", noiDungBase64 = Convert.ToBase64String(secondPdf) });
            Assert.AreEqual(2, secondTemplate.GetProperty("phienBan").GetInt32());
            Assert.AreNotEqual(firstTemplateId, secondTemplate.GetProperty("id").GetInt32());
            Assert.AreEqual(templateText, await db.ScalarT<string>("SELECT noi_dung FROM hop_dong_mau WHERE id=@id", new { id = firstTemplateId }));
            data = await Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_DU_LIEU, new { hopDongId = contract });
            Assert.AreEqual("E2E-DELEGATION", data.GetProperty("soUyQuyenHienTai").GetString());
            Assert.AreEqual("E2E-DELEGATION", data.GetProperty("duLieu").GetProperty("soUyQuyen").GetString());
            Assert.AreEqual("PROFILE-REFERENCE", data.GetProperty("mau")[0].GetProperty("thongTinChuTro").GetProperty("soUyQuyen").GetString());
            var thirdTemplate = await Ok(owner, ActionNames.HOP_DONG_MAU_LUU, new { khuTroId = site, mauNguonId = firstTemplateId, ten = "Historical source", noiDung = templateText, thongTinChuTro = new { chuTroHoTen = "Owner original", soUyQuyen = "PROFILE-REFERENCE" } });
            Assert.AreEqual(3, thirdTemplate.GetProperty("phienBan").GetInt32());
            foreach (var (template, expected) in new[] { (firstTemplate, Pdf), (secondTemplate, secondPdf), (thirdTemplate, Pdf) })
            {
                var download = await Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_TEP_TAI, new { khuTroId = site, mauId = template.GetProperty("id").GetInt32() });
                CollectionAssert.AreEqual(expected, Convert.FromBase64String(download.GetProperty("noiDungBase64").GetString()!), "Historical source must determine inherited PDF.");
            }
            foreach (var encoded in new string?[] { null, Convert.ToBase64String(secondPdf) })
                await Denied(owner, ActionNames.HOP_DONG_MAU_LUU, new { khuTroId = otherSite, mauNguonId = firstTemplateId, ten = "Cross site", noiDung = templateText, tenFile = "replacement.pdf", noiDungBase64 = encoded });
            Assert.AreEqual(0, await db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_mau WHERE khu_tro_id=@otherSite", new { otherSite }));
            await db.ExecuteAsync("UPDATE tai_khoan SET ho_ten='Tenant changed' WHERE id=@id", new { id = tenant.TaiKhoanId });
            Assert.AreEqual(snapshot, await db.ScalarT<string>("SELECT du_lieu FROM hop_dong_tai_lieu WHERE id=@id", new { id = documentId }));
            var stored = (await Ok(tenant, ActionNames.HOP_DONG_TAI_LIEU_LAY, new { hopDongId = contract }))[0];
            Assert.AreEqual(firstDocument.GetProperty("noiDung").GetString(), stored.GetProperty("noiDung").GetString());
            Assert.AreEqual("Owner original", stored.GetProperty("duLieu").GetProperty("chuTroHoTen").GetString());
            var concurrent = await Task.WhenAll(Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_TAO, Generate(firstTemplateId)), Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_TAO, Generate(firstTemplateId)));
            CollectionAssert.AreEquivalent(new[] { 2, 3 }, concurrent.Select(x => x.GetProperty("phienBan").GetInt32()).ToArray());
            foreach (var user in new[] { crossSiteManager, unrelatedTenant, staff })
            {
                await Denied(user, ActionNames.HOP_DONG_TAI_LIEU_LAY, new { hopDongId = contract });
                await Denied(user, ActionNames.HOP_DONG_TAI_LIEU_TAO, Generate(firstTemplateId));
            }
            await Denied(manager, ActionNames.HOP_DONG_MAU_LUU, Template(templateText));
            await Denied(tenant, ActionNames.HOP_DONG_TAI_LIEU_TAO, Generate(firstTemplateId));
            await db.ExecuteAsync("UPDATE khu_tro_uy_quyen SET ngay_bat_dau=DATE_SUB(CURDATE(),INTERVAL 2 DAY),ngay_ket_thuc=DATE_SUB(CURDATE(),INTERVAL 1 DAY)");
            await Denied(manager, ActionNames.HOP_DONG_TAI_LIEU_TAO, Generate(firstTemplateId));
            data = await Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_DU_LIEU, new { hopDongId = contract });
            Assert.AreEqual("", data.GetProperty("soUyQuyenHienTai").GetString());
            Assert.AreEqual("PROFILE-REFERENCE", data.GetProperty("duLieu").GetProperty("soUyQuyen").GetString());
            Assert.AreEqual(3, await db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_tai_lieu"));
            object File(byte[] bytes, string kind = "BanDaKyTaiLen", string name = "signed.pdf") => new { hopDongId = contract, taiLieuId = documentId, loai = kind, tenFile = name, noiDungBase64 = Convert.ToBase64String(bytes) };
            var firstFile = await Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, File(Pdf));
            var changedPdf = Encoding.ASCII.GetBytes("%PDF-1.4\nsecond signed attachment\n%%EOF");
            var secondFile = await Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, File(changedPdf));
            Assert.AreEqual(1, firstFile.GetProperty("phienBan").GetInt32());
            Assert.AreEqual(2, secondFile.GetProperty("phienBan").GetInt32());
            Assert.AreNotEqual(firstFile.GetProperty("id").GetInt32(), secondFile.GetProperty("id").GetInt32());
            foreach (var (metadata, expected) in new[] { (firstFile, Pdf), (secondFile, changedPdf) })
            {
                var download = await Ok(tenant, ActionNames.HOP_DONG_TAI_LIEU_TEP_TAI, new { hopDongId = contract, tepId = metadata.GetProperty("id").GetInt32() });
                CollectionAssert.AreEqual(expected, Convert.FromBase64String(download.GetProperty("noiDungBase64").GetString()!));
            }
            var maximum = new byte[1572864];
            Pdf.CopyTo(maximum, 0);
            var maximumFile = await Ok(owner, ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, File(maximum, "BanPdf"));
            var maximumDownload = await Ok(tenant, ActionNames.HOP_DONG_TAI_LIEU_TEP_TAI, new { hopDongId = contract, tepId = maximumFile.GetProperty("id").GetInt32() });
            CollectionAssert.AreEqual(maximum, Convert.FromBase64String(maximumDownload.GetProperty("noiDungBase64").GetString()!));
            await Denied(owner, ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, File(Encoding.ASCII.GetBytes("forged pdf")));
            await Denied(owner, ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, File(Pdf, name: "signed.html"));
            var tooLarge = new byte[1572865];
            Pdf.CopyTo(tooLarge, 0);
            await Denied(owner, ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, File(tooLarge));
            foreach (var user in new[] { tenant, unrelatedTenant, crossSiteManager, manager, staff })
                await Denied(user, ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, File(Pdf));
            await Denied(unrelatedTenant, ActionNames.HOP_DONG_TAI_LIEU_TEP_TAI, new { hopDongId = contract, tepId = firstFile.GetProperty("id").GetInt32() });
            Assert.AreEqual(3, await db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_tai_lieu_tep"));
            await new SchemaInitializer(db).InitializeAsync();
            Assert.AreEqual(3, await db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_mau"));
            Assert.AreEqual(3, await db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_tai_lieu"));
            Assert.AreEqual(3, await db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_tai_lieu_tep"));
        }
        finally
        {
            try
            {
                if (server is not null) await server.StopAsync();
            }
            finally
            {
                cancellation.Cancel();
                if (created)
                {
                    connection.Database = "";
                    await using var admin = new MySqlConnection(connection.ConnectionString);
                    await admin.OpenAsync();
                    await using var command = admin.CreateCommand();
                    command.CommandText = $"DROP DATABASE `{databaseName}`";
                    await command.ExecuteNonQueryAsync();
                    command.CommandText = "SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=@name";
                    command.Parameters.AddWithValue("@name", databaseName);
                    Assert.AreEqual(0L, Convert.ToInt64(await command.ExecuteScalarAsync()), "Owned E2E database must be removed.");
                }
            }
        }
    }
}
