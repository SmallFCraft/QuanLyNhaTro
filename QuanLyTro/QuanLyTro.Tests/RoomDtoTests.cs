using System.Reflection;
using System.Text.Json;
using QuanLyTro.Server.Services;

namespace QuanLyTro.Tests;

[TestClass]
public class RoomDtoTests
{
    [TestMethod]
    public void RoomDto_PreservesResidentCountWithoutExposingManagerPrice()
    {
        var row = new Dictionary<string, object?>
        {
            ["id"] = 4, ["khu_tro_id"] = 2, ["so_phong"] = "M101",
            ["gia_thue"] = 2500000m, ["so_nguoi_toi_da"] = 3,
            ["so_nguoi_hien_tai"] = 2L, ["trang_thai"] = "DaThue", ["mo_ta"] = null
        };
        var method = typeof(RoomService).GetMethod("RoomDto", BindingFlags.NonPublic | BindingFlags.Static)!;
        var dto = JsonSerializer.SerializeToElement(method.Invoke(null, [row, false]));
        Assert.AreEqual(2, dto.GetProperty("soNguoiHienTai").GetInt32());
        Assert.AreEqual(JsonValueKind.Null, dto.GetProperty("giaThue").ValueKind);
    }
}
