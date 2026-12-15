using QuanLyTro.Server.Config;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Network;

/// <summary>
/// Router RBAC deny-by-default: action lạ → từ chối chung; action có quyền → dispatch service.
/// Kiểm tra quyền TRƯỚC khi chạm service.
/// </summary>
public sealed class RequestRouter
{
    public sealed record TableChange(string[] Topics, int? SiteId, long Revision, int? RoomId = null, int? AccountId = null);
    public event Action<TableChange>? DataChanged;
    private long _tableRevision;
    public async Task<string?> ChangeForAsync(string token, TableChange change, bool serverConsole)
    {
        var session = await _sessions.GetAsync(token);
        if (session is null || (session.VaiTro == VaiTroNguoiDung.Administrator) != serverConsole) return null;
        var account = (await _db.QueryAsync("SELECT vai_tro,khu_tro_id,bi_khoa FROM tai_khoan WHERE id=@id", new { id = session.TaiKhoanId })).SingleOrDefault();
        int? site = account?["khu_tro_id"] is null or DBNull ? null : Convert.ToInt32(account["khu_tro_id"]);
        if (account is null || Convert.ToInt32(account["bi_khoa"]) != 0 ||
            (string)account["vai_tro"]! != session.VaiTro.ToString() || site != session.KhuTroId) return null;
        if (session.VaiTro == VaiTroNguoiDung.QuanLy && (site is null || change.SiteId != site)) return null;
        if (session.VaiTro == VaiTroNguoiDung.KhachThue)
        {
            var room = await _db.ScalarT<int?>("SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = session.TaiKhoanId });
            if (change.AccountId != session.TaiKhoanId && (room is null || change.RoomId != room)) return null;
        }
        if (session.VaiTro == VaiTroNguoiDung.NhanVien)
        {
            if (change.AccountId != session.TaiKhoanId && (change.RoomId is null ||
                await _db.ScalarT<int>("SELECT COUNT(*) FROM lich_kiem_tra WHERE phong_id=@room AND nhan_vien_id=@id AND trang_thai IN ('DaDuyet','DangLam','HoanThanh')", new { room = change.RoomId, id = session.TaiKhoanId }) == 0)) return null;
        }
        var actions = await AccountService.EffectiveActionsAsync(_db, session.VaiTro);
        var topics = change.Topics.Where(topic => topic switch
        {
            "rooms" => actions.Contains(ActionNames.PHONG_LAY_TAT_CA),
            "tenants" => actions.Contains(ActionNames.KHACH_THUE_LAY_THEO_PHONG),
            "sites" => actions.Contains(ActionNames.KHU_TRO_LAY_TAT_CA),
            "accounts" => actions.Contains(ActionNames.TAI_KHOAN_LAY_TAT_CA),
            "contracts" => actions.Contains(ActionNames.HopDongLayTatCa) || actions.Contains(ActionNames.HopDongCuaToi),
            "proposals" => actions.Contains(ActionNames.DeXuatLayTatCa),
            "incidents" => actions.Contains(ActionNames.SuCoLayTheoKhu),
            "invoices" => actions.Contains(ActionNames.HOA_DON_LAY_TAT_CA) || actions.Contains(ActionNames.HOA_DON_CUA_TOI),
            "bookings" => actions.Contains(ActionNames.DatLichLay),
            "tasks" => actions.Contains(ActionNames.LichKiemTraLay) || actions.Contains(ActionNames.LichKiemTraCuaToi),
            "residence" => actions.Contains(ActionNames.XuatHoSoTamTru),
            "permissions" => true,
            _ => false
        }).Distinct().ToArray();
        if (topics.Length == 0 || await _sessions.GetAsync(token) != session) return null;
        return JsonDefaults.Serialize(new { requestId = "", eventType = "dataChanged", topics, revision = change.Revision });
    }
    private readonly Database _db;
    private readonly SessionStore _sessions;
    private readonly AccountService _accounts;
    private readonly SiteService _sites;
    private readonly RoomService _rooms;
    private readonly TenantService _tenants;
    private readonly DatLichService _datLich;
    private readonly LichKiemTraService _lichKiemTra;
    private readonly LuuTruService _luuTru;
    private readonly HopDongService _hopDongs;
    private readonly DienNuocService _dienNuoc;
    private readonly HoaDonService _hoaDon;
    private readonly DeXuatService _deXuat;
    private readonly SuCoService _suCo;
    private readonly BaoCaoService _baoCao;
    private readonly NhatKyService _nhatKy;
    internal Func<Task<ServerMonitorSnapshot?>>? MonitorSnapshot { private get; set; }
    private readonly TamTruFileService _tamTruFiles;
    private readonly ContractDocumentService _contractDocuments;
    private readonly EmailVerification _emailVerification;
    private readonly EmailSettingsService _emailSettings;

    private static readonly HashSet<string> PublicActions = new(StringComparer.Ordinal)
    { ActionNames.DANG_NHAP, ActionNames.KHACH_THUE_DANG_KY, ActionNames.KHACH_THUE_GUI_MA_EMAIL, ActionNames.KHACH_THUE_DANG_KY_TRANG_THAI, ActionNames.PhongLayTrongPublic, ActionNames.KhachThueDatLich, ActionNames.DatLichTraCuu };

    public RequestRouter(Database db, SessionStore sessions,
        Repositories.SiteRepository? siteRepo = null,
        Repositories.RoomRepository? roomRepo = null,
        Repositories.TenantRepository? tenantRepo = null,
        EmailVerification? emailVerification = null, EmailQueue? emailQueue = null,
        SePayClient? sePayClient = null, EmailSettingsService? emailSettings = null)
    {
        _db = db;
        _sessions = sessions;
        _accounts = new AccountService(db, sessions);
        siteRepo ??= new Repositories.SiteRepository(db);
        roomRepo ??= new Repositories.RoomRepository(db);
        tenantRepo ??= new Repositories.TenantRepository(db);
        _emailVerification = emailVerification ?? new EmailVerification(new SmtpEmailSender(new SmtpOptions()));
        // Không nhận service thì dùng bản rỗng, không chạm CSDL trong constructor.
        _emailSettings = emailSettings ?? new EmailSettingsService(new SmtpOptions());
        _sites = new SiteService(siteRepo, roomRepo, sessions);
        _rooms = new RoomService(roomRepo, siteRepo);
        _tenants = new TenantService(tenantRepo, roomRepo, siteRepo, _emailVerification, emailQueue, () => _emailSettings.YeuCauXacThuc);
        _datLich = new DatLichService(new Repositories.DatLichRepository(db), roomRepo, emailQueue);
        _lichKiemTra = new LichKiemTraService(new Repositories.LichKiemTraRepository(db), emailQueue);
        _luuTru = new LuuTruService(db);
        _hopDongs = new HopDongService(new Repositories.HopDongRepository(db), roomRepo, tenantRepo);
        var dienNuocRepo = new Repositories.DienNuocRepository(db);
        var hoaDonRepo = new Repositories.HoaDonRepository(db);
        _dienNuoc = new DienNuocService(dienNuocRepo, roomRepo);
        _hoaDon = new HoaDonService(hoaDonRepo, dienNuocRepo, roomRepo, sePayClient);
        var deXuatRepo = new Repositories.DeXuatRepository(db);
        var suCoRepo = new Repositories.SuCoRepository(db);
        _deXuat = new DeXuatService(deXuatRepo, roomRepo, tenantRepo, new Repositories.HopDongRepository(db));
        _suCo = new SuCoService(suCoRepo, roomRepo, tenantRepo);
        _baoCao = new BaoCaoService(db);
        _nhatKy = new NhatKyService();
        _tamTruFiles = new TamTruFileService(db);
        _contractDocuments = new ContractDocumentService(db);
    }

    private async Task<bool> RoleAllowsAsync(VaiTroNguoiDung role, string action)
    {
        if (!DefaultPermissions.IsRegisteredAction(action)) return false;
        if (action == ActionNames.PHAN_QUYEN_CUA_TOI) return true;
        return (await AccountService.EffectiveActionsAsync(_db, role)).Contains(action);
    }

    public Task<ResponsePacket> HandleAsync(RequestPacket packet, ClientContext ctx) => HandleCoreAsync(packet, ctx, false);

    public Task<ResponsePacket> HandleConsoleAsync(RequestPacket packet) =>
        HandleCoreAsync(packet, new ClientContext("server-console"), true);

    private async Task<ResponsePacket> HandleCoreAsync(RequestPacket packet, ClientContext ctx, bool serverConsole)
    {
        try
        {
            // 1. Action phải có handler đăng ký
            if (!IsRegistered(packet.Action))
                return Deny(packet.RequestId);
            if (serverConsole && PublicActions.Contains(packet.Action) && packet.Action != ActionNames.DANG_NHAP)
                return Deny(packet.RequestId);

            // 2. Phiên: public action không cần token, còn lại bắt buộc token hợp lệ
            SessionInfo? session = null;
            if (!PublicActions.Contains(packet.Action) ||
                (packet.Action == ActionNames.KhachThueDatLich && !string.IsNullOrEmpty(packet.Token)))
            {
                if (string.IsNullOrEmpty(packet.Token))
                    return Deny(packet.RequestId);
                session = await _sessions.GetAsync(packet.Token);
                if (session is null)
                    return ResponsePacket.InvalidSession(packet.RequestId);
                var accounts = await _db.QueryAsync(
                    "SELECT vai_tro, khu_tro_id, bi_khoa FROM tai_khoan WHERE id=@id",
                    new { id = session.TaiKhoanId });
                var account = accounts.SingleOrDefault();
                int? currentSite = account?["khu_tro_id"] is null or DBNull
                    ? null : Convert.ToInt32(account["khu_tro_id"]);
                if (account is null || Convert.ToInt32(account["bi_khoa"]) != 0 ||
                    (string)account["vai_tro"]! != session.VaiTro.ToString() || currentSite != session.KhuTroId)
                {
                    await _sessions.RemoveAsync(packet.Token);
                    return ResponsePacket.InvalidSession(packet.RequestId);
                }
            }

            // Phiên quản trị chỉ đi qua cửa sổ server, không qua socket client.
            if (session is not null && (session.VaiTro == VaiTroNguoiDung.Administrator) != serverConsole)
                return Deny(packet.RequestId);

            // 3. RBAC: vai trò phải được phép với action (default permissions, chạy mỗi request)
            if (session is not null && !await RoleAllowsAsync(session.VaiTro, packet.Action))
                return Deny(packet.RequestId);
            if (session is not null && packet.Action == ActionNames.HOA_DON_TAO &&
                packet.Data.ValueKind == System.Text.Json.JsonValueKind.Object &&
                packet.Data.TryGetProperty("chiSo", out _) &&
                !await RoleAllowsAsync(session.VaiTro, ActionNames.DIEN_NUOC_GHI_SO))
                return Deny(packet.RequestId);

            if (TableQuery.IsTable(packet.Data) && packet.Action != ActionNames.NhatKyLay)
            {
                if (session is null || !TableListService.Supports(packet.Action)) throw new NotFoundOrDeniedException();
                return ResponsePacket.Ok(packet.RequestId, await new TableListService(_db).ListAsync(packet.Action, session, packet.Data));
            }

            int? changedSite = null;
            var roomWrite = packet.Action is ActionNames.PHONG_THEM or ActionNames.PHONG_CAP_NHAT or ActionNames.PHONG_XOA;
            if (roomWrite)
                changedSite = packet.Action == ActionNames.PHONG_THEM
                    ? AccountService.GetInt(packet.Data, "khuTroId")
                    : await _db.ScalarT<int?>("SELECT khu_tro_id FROM phong WHERE id=@id", new { id = AccountService.GetInt(packet.Data, "phongId") });

            // 4. Dispatch
            var data = packet.Action switch
            {
                ActionNames.DANG_NHAP => await _accounts.LoginAsync(packet.Data, serverConsole),
                ActionNames.DANG_XUAT => await _accounts.LogoutAsync(session!, packet.Token!),
                ActionNames.DOI_MAT_KHAU => await _accounts.ChangePasswordAsync(session!, packet.Data),
                ActionNames.TAI_KHOAN_LAY_TAT_CA => await _accounts.ListAsync(session!, packet.Data),
                ActionNames.TAI_KHOAN_TAO => await _accounts.CreateAsync(session!, packet.Data),
                ActionNames.TAI_KHOAN_CAP_NHAT => await _accounts.UpdateAsync(session!, packet.Data),
                ActionNames.TAI_KHOAN_KHOA => await _accounts.LockAsync(session!, packet.Data),
                ActionNames.TAI_KHOAN_MO_KHOA => await _accounts.UnlockAsync(session!, packet.Data),
                ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU => await _accounts.ResetPasswordAsync(session!, packet.Data),
                ActionNames.TAI_KHOAN_XOA => await _accounts.DeleteAsync(session!, packet.Data),
                ActionNames.PHAN_QUYEN_CUA_TOI => await _accounts.GetMyPermissionsAsync(session!),
                ActionNames.PHAN_QUYEN_LAY_MA_TRAN => await _accounts.GetPermissionMatrixAsync(session!),
                ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO => await _accounts.UpdateRolePermissionsAsync(session!, packet.Data),
                ActionNames.CAU_HINH_LAY => await _accounts.GetConfigAsync(session!, withSecret: false),
                ActionNames.CAU_HINH_DAY_DU => await _accounts.GetConfigAsync(session!, withSecret: true),
                ActionNames.CAU_HINH_CAP_NHAT => await _accounts.UpdateConfigAsync(session!, packet.Data),
                ActionNames.CAU_HINH_EMAIL_LAY => _emailSettings.View(session!),
                ActionNames.CAU_HINH_EMAIL_LUU => await _emailSettings.SaveAsync(session!, _db, packet.Data),
                ActionNames.CAU_HINH_EMAIL_XOA => await _emailSettings.DeleteAsync(session!, _db),
                ActionNames.CAU_HINH_EMAIL_XAC_THUC => await _emailSettings.SetVerificationAsync(session!, _db, packet.Data),
                // M2: khu trọ
                ActionNames.KHU_TRO_LAY_TAT_CA => await _sites.ListAsync(session!, packet.Data),
                ActionNames.KHU_TRO_THEM => await _sites.CreateAsync(session!, packet.Data),
                ActionNames.KHU_TRO_CAP_NHAT => await _sites.UpdateAsync(session!, packet.Data),
                ActionNames.KHU_TRO_PHAN_CONG_QUAN_LY => await _sites.AssignManagerAsync(session!, packet.Data),
                ActionNames.KHU_TRO_UY_QUYEN => await _sites.GrantDelegationAsync(session!, packet.Data),
                ActionNames.KHU_TRO_THU_HOI_UY_QUYEN => await _sites.RevokeDelegationAsync(session!, packet.Data),
                ActionNames.KHU_TRO_UY_QUYEN_CUA_TOI => await _sites.MyDelegationAsync(session!),
                ActionNames.KHU_TRO_XOA => await _sites.DeleteAsync(session!, packet.Data),
                ActionNames.KHU_TRO_NGUNG_HOAT_DONG => await _sites.SuspendAsync(session!, packet.Data),
                // M2: phòng
                ActionNames.PHONG_LAY_TAT_CA => await _rooms.ListAsync(session!, packet.Data),
                ActionNames.PHONG_LAY_CHI_TIET => await _rooms.GetDetailAsync(session!, packet.Data),
                ActionNames.PHONG_THEM => await _rooms.CreateAsync(session!, packet.Data),
                ActionNames.PHONG_CAP_NHAT => await _rooms.UpdateAsync(session!, packet.Data),
                ActionNames.PHONG_XOA => await _rooms.DeleteAsync(session!, packet.Data),
                // M2: người thuê
                ActionNames.KHACH_THUE_GUI_MA_EMAIL => await _emailVerification.RequestCodeAsync(QuanLyTro.Server.Services.Email.EmailAddress.Normalize(AccountService.GetString(packet.Data, "email"))),
                ActionNames.KHACH_THUE_DANG_KY_TRANG_THAI => new { xacThucEmail = _emailSettings.YeuCauXacThuc },
                ActionNames.KHACH_THUE_DANG_KY => await _tenants.RegisterAsync(packet.Data),
                ActionNames.KHACH_THUE_THEM => await _tenants.AddAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_CAP_NHAT => await _tenants.UpdateAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_CAP_NHAT_TAM_TRU => await _tenants.UpdateTamTruAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_CHUYEN_PHONG => await _tenants.MoveRoomAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_TRA_PHONG => await _tenants.CheckOutAsync(session!, packet.Data),

                ActionNames.HOP_DONG_MAU_LAY => await _contractDocuments.ListTemplatesAsync(session!, packet.Data),
                ActionNames.HOP_DONG_MAU_LUU => await _contractDocuments.SaveTemplateAsync(session!, packet.Data),
                ActionNames.HOP_DONG_TAI_LIEU_DU_LIEU => await _contractDocuments.DataAsync(session!, packet.Data),
                ActionNames.HOP_DONG_TAI_LIEU_TAO => await _contractDocuments.GenerateAsync(session!, packet.Data),
                ActionNames.HOP_DONG_TAI_LIEU_LAY => await _contractDocuments.ListDocumentsAsync(session!, packet.Data),
                ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU => await _contractDocuments.SaveFileAsync(session!, packet.Data),
                ActionNames.HOP_DONG_TAI_LIEU_TEP_TAI => await _contractDocuments.DownloadAsync(session!, packet.Data),
                // M3: hop dong + qr/pin nhan phong
                ActionNames.HopDongTao => await _hopDongs.CreateAsync(session!, packet.Data),
                ActionNames.HopDongGiaHan => await _hopDongs.GiaHanAsync(session!, packet.Data),
                ActionNames.HopDongChamDut => await _hopDongs.ChamDutAsync(session!, packet.Data),
                ActionNames.HopDongLayTatCa => await _hopDongs.GetAllAsync(session!, packet.Data),
                ActionNames.HopDongSinhQr => await _hopDongs.SinhQrAsync(session!, packet.Data),
                ActionNames.HopDongCapNhatDieuKhoan => await _hopDongs.CapNhatDieuKhoanAsync(session!, packet.Data),
                ActionNames.HopDongGhiNhanCoc => await _hopDongs.GhiNhanCocAsync(session!, packet.Data),
                ActionNames.HopDongDongY => await _hopDongs.DongYDieuKhoanAsync(session!, packet.Data),
                ActionNames.HopDongTuChoi => await _hopDongs.TuChoiDieuKhoanAsync(session!, packet.Data),
                ActionNames.PhuLucLay => await _hopDongs.PhuLucLayAsync(session!, packet.Data),
                ActionNames.PhuLucCapNhat => await _hopDongs.PhuLucCapNhatAsync(session!, packet.Data),
                ActionNames.KhachThueNhanPhongQr => await _hopDongs.NhanPhongQrAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_XOA => await _tenants.DeleteAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_TIM_KIEM => await _tenants.SearchAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_HO_SO_CUA_TOI => await _tenants.GetMyProfileAsync(session!),
                ActionNames.KHACH_THUE_CAP_NHAT_LIEN_HE => await _tenants.UpdateLienHeAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_LAY_THEO_PHONG => await _tenants.GetByPhongAsync(session!, packet.Data),
                ActionNames.KHACH_THUE_LAY_TRANG => await _tenants.ListPageAsync(session!, packet.Data),
                // M6: hồ sơ tạm trú dạng tệp (nội dung tệp đi qua TCP JSON)
                ActionNames.TamTruFileNop => await _tamTruFiles.UploadAsync(session!, packet.Data),
                ActionNames.TamTruFileDanhSach => await _tamTruFiles.ListAsync(session!, packet.Data),
                ActionNames.TamTruFileLay => await _tamTruFiles.DownloadAsync(session!, packet.Data),
                ActionNames.TamTruFileXoa => await _tamTruFiles.DeleteAsync(session!, packet.Data),
                // M4a: điện nước + hóa đơn + đối soát
                ActionNames.DIEN_NUOC_LAY_KY_TRUOC => await _dienNuoc.LayKyTruocAsync(session!, packet.Data),
                ActionNames.DIEN_NUOC_GHI_SO => await _dienNuoc.GhiSoAsync(session!, packet.Data),
                ActionNames.HOA_DON_TAO => await _hoaDon.TaoAsync(session!, packet.Data),
                ActionNames.HOA_DON_LAY_TAT_CA => await _hoaDon.LayTatCaAsync(session!, packet.Data),
                ActionNames.HOA_DON_THANH_TOAN => await _hoaDon.ThanhToanAsync(session!, packet.Data),
                ActionNames.HOA_DON_CUA_TOI => await _hoaDon.CuaToiAsync(session!, packet.Data),
                ActionNames.HOA_DON_KIEM_TRA => await _hoaDon.KhachThueKiemTraAsync(session!),
                ActionNames.DOI_SOAT_CHAY => await _hoaDon.DoiSoatAsync(session!, packet.Data),
                // M5: đặt lịch public + lịch kiểm tra + lưu trú công an
                ActionNames.PhongLayTrongPublic => await _datLich.GetVacantRoomsPublicAsync(),
                ActionNames.KhachThueDatLich => await _datLich.BookPublicAsync(packet.Data, session),
                ActionNames.HopDongCuaToi => await _datLich.MyContractAsync(session!),
                ActionNames.DatLichTraCuu => await _datLich.LookupAsync(packet.Data),
                ActionNames.DatLichNhan => await _datLich.ClaimAsync(session!, packet.Data),
                ActionNames.DatLichCuaToi => await _datLich.MineAsync(session!),
                ActionNames.DatLichLay => await _datLich.ListAsync(session!),
                ActionNames.DatLichNhuCau => await _datLich.RecordInterestAsync(session!, packet.Data),
                ActionNames.DatLichChuyenThue => await _datLich.ForwardAsync(session!, packet.Data),
                ActionNames.DatLichXacNhan => await _datLich.ConfirmAsync(session!, packet.Data),
                ActionNames.LichKiemTraLay => await _lichKiemTra.ListAsync(session!),
                ActionNames.LichKiemTraDuyet => await _lichKiemTra.ApproveAsync(session!, packet.Data),
                ActionNames.LichKiemTraTuChoi => await _lichKiemTra.RejectAsync(session!, packet.Data),
                ActionNames.LichKiemTraNhanVien => await _lichKiemTra.ListEmployeesAsync(session!),
                ActionNames.LichKiemTraGanNv => await _lichKiemTra.AssignEmployeeAsync(session!, packet.Data),
                ActionNames.LichKiemTraCuaToi => await _lichKiemTra.ListMineAsync(session!),
                ActionNames.LichKiemTraNhanViec => await _lichKiemTra.AcceptTaskAsync(session!, packet.Data),
                ActionNames.LichKiemTraHoanThanh => await _lichKiemTra.CompleteTaskAsync(session!, packet.Data),
                ActionNames.XuatHoSoTamTru => await _luuTru.XuatHoSoTamTruAsync(session!, packet.Data),
                ActionNames.LichSuCuTruLay => await _luuTru.LichSuCuTruLayAsync(session!, packet.Data),
                // M4b: đề xuất + sự cố + báo cáo
                ActionNames.DeXuatTao => await _deXuat.TaoAsync(session!, packet.Data),
                ActionNames.DeXuatLayTatCa => await _deXuat.LayTatCaAsync(session!),
                ActionNames.DeXuatDuyet => await _deXuat.DuyetAsync(session!, packet.Data),
                ActionNames.DeXuatTuChoi => await _deXuat.TuChoiAsync(session!, packet.Data),
                ActionNames.SuCoTao => await _suCo.TaoAsync(session!, packet.Data),
                ActionNames.SuCoLayTheoKhu => await _suCo.LayTheoKhuAsync(session!, packet.Data),
                ActionNames.SuCoCapNhatTrangThai => await _suCo.CapNhatTrangThaiAsync(session!, packet.Data),
                ActionNames.BaoCaoTongQuan => await _baoCao.TongQuanAsync(session!, packet.Data),
                ActionNames.NhatKyLay => await _nhatKy.ListAsync(packet.Data, MonitorSnapshot is null ? null : await MonitorSnapshot()),
                _ => throw new NotFoundOrDeniedException(),
            };
            var topics = TableChangeTopics.For(packet.Action);
            if (topics.Length > 0)
            {
                try
                {
                    var result = System.Text.Json.JsonSerializer.SerializeToElement(data, JsonDefaults.Options);
                    int? roomId = packet.Action == ActionNames.PHONG_THEM
                        ? AccountService.GetOptionalInt(result, "phongId")
                        : AccountService.GetOptionalInt(packet.Data, "phongId");
                    if (packet.Action is ActionNames.DatLichNhuCau or ActionNames.DatLichChuyenThue)
                        roomId = await _db.ScalarT<int?>("SELECT phong_id FROM dat_lich_xem_phong WHERE id=@id",
                            new { id = AccountService.GetInt(packet.Data, "datLichId") });
                    if (packet.Action == ActionNames.KHACH_THUE_CAP_NHAT_LIEN_HE && session is not null)
                    {
                        var target = session.VaiTro == VaiTroNguoiDung.KhachThue ? session.TaiKhoanId : AccountService.GetInt(packet.Data, "taiKhoanId");
                        roomId = await _db.ScalarT<int?>("SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@target", new { target });
                    }
                    if (changedSite is null && roomId is not null)
                        changedSite = await _db.ScalarT<int?>("SELECT khu_tro_id FROM phong WHERE id=@roomId", new { roomId });
                    var change = new TableChange(topics, changedSite ?? session?.KhuTroId, Interlocked.Increment(ref _tableRevision), roomId, session?.TaiKhoanId);
                    if (DataChanged is { } handlers)
                        foreach (Action<TableChange> handler in handlers.GetInvocationList())
                            try { handler(change); }
                            catch { ServerLog.Write("WARN", "Không phát được thông báo cập nhật bảng; client sẽ đồng bộ định kỳ."); }
                }
                catch { ServerLog.Write("WARN", "Không tạo được thông báo cập nhật bảng; thao tác đã hoàn tất."); }
            }
            return ResponsePacket.Ok(packet.RequestId, data);
        }
        catch (NotFoundOrDeniedException ex)
        {
            return ResponsePacket.Fail(packet.RequestId, ex.Message);
        }
        catch (AuthorizationException ex)
        {
            return ResponsePacket.Fail(packet.RequestId, ex.Message);
        }
        catch (AuthenticationFailedException ex)
        {
            return ResponsePacket.Fail(packet.RequestId, ex.Message);
        }
        catch (AccountLockedException ex)
        {
            return ResponsePacket.Fail(packet.RequestId, ex.Message);
        }
        catch (ValidationException ex)
        {
            return ResponsePacket.Fail(packet.RequestId, ex.Message);
        }
        catch (BusinessRuleException ex)
        {
            return ResponsePacket.Fail(packet.RequestId, ex.Message);
        }
        catch (Exception)
        {
            ServerLog.Write("ERROR", $"{ctx.ConnectionId} | {SafeActionForLog(packet.Action)} | Lỗi xử lý ngoài dự kiến");
            return ResponsePacket.Fail(packet.RequestId, "Lỗi hệ thống. Vui lòng thử lại sau.");
        }
    }

    /// <summary>Đối soát SePay định kỳ do server khởi động (Program.Main).</summary>
    public Task<bool> DoiSoatTuDongAsync() => _hoaDon.DoiSoatTuDongAsync();

    private static string SafeActionForLog(string? value) =>
        value is not null && DefaultPermissions.AllActionNames.Contains(value) ? value : "(không xác định)";

    private static bool IsRegistered(string action) =>
        DefaultPermissions.AllActionNames.Contains(action);

    private static ResponsePacket Deny(string requestId) =>
        ResponsePacket.Fail(requestId, new NotFoundOrDeniedException().Message);
}
