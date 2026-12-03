using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using QuanLyTro.Client.Network;

namespace QuanLyTro.Tests;

[TestClass]
public class BridgeTransportTests
{
    [TestMethod]
    [DoNotParallelize]
    public async Task DefaultTransport_UsesConfiguredHostAndPortEnvironment()
    {
        var oldHost = Environment.GetEnvironmentVariable("QUANLYTRO_HOST");
        var oldPort = Environment.GetEnvironmentVariable("QUANLYTRO_PORT");
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        Environment.SetEnvironmentVariable("QUANLYTRO_HOST", "127.0.0.1");
        Environment.SetEnvironmentVariable("QUANLYTRO_PORT", port.ToString());
        try
        {
            using var transport = new TcpClientTransport();
            var accepted = listener.AcceptTcpClientAsync();
            var requestTask = transport.SendAsync("PING", null).WaitAsync(TimeSpan.FromSeconds(2));
            using var server = await accepted.WaitAsync(TimeSpan.FromSeconds(2));
            var reader = new StreamReader(server.GetStream(), Encoding.UTF8);
            var line = await reader.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(2));
            using var request = JsonDocument.Parse(line!);
            var requestId = request.RootElement.GetProperty("requestId").GetString();
            var response = JsonSerializer.Serialize(new { requestId, success = true, message = "pong", data = new { } }) + "\n";
            await server.GetStream().WriteAsync(Encoding.UTF8.GetBytes(response));
            Assert.IsTrue((await requestTask).Success);
        }
        finally
        {
            Environment.SetEnvironmentVariable("QUANLYTRO_HOST", oldHost);
            Environment.SetEnvironmentVariable("QUANLYTRO_PORT", oldPort);
        }
    }

    [TestMethod]
    public async Task SendAsync_WhenServerIsUnavailable_UsesVietnameseMessage()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        using var transport = new TcpClientTransport("127.0.0.1", port);

        var error = await Assert.ThrowsExceptionAsync<IOException>(() => transport.SendAsync("PING", null));
        Assert.AreEqual("Không thể kết nối tới hệ thống. Vui lòng thử lại sau hoặc liên hệ người quản lý.", error.Message);
    }

    [TestMethod]
    public async Task SendAsync_ReconnectsAfterServerClosesConnection()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        using var transport = new TcpClientTransport("127.0.0.1", port);

        var firstClient = listener.AcceptTcpClientAsync();
        var firstRequest = transport.SendAsync("PING", null).WaitAsync(TimeSpan.FromSeconds(2));
        using (var server = await firstClient.WaitAsync(TimeSpan.FromSeconds(2)))
        {
            var reader = new StreamReader(server.GetStream(), Encoding.UTF8);
            await reader.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(2));
        }
        await Assert.ThrowsExceptionAsync<IOException>(() => firstRequest);

        var secondClient = listener.AcceptTcpClientAsync();
        var secondRequest = transport.SendAsync("PING", null).WaitAsync(TimeSpan.FromSeconds(2));
        using (var server = await secondClient.WaitAsync(TimeSpan.FromSeconds(2)))
        {
            var reader = new StreamReader(server.GetStream(), Encoding.UTF8);
            var line = await reader.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(2));
            using var request = JsonDocument.Parse(line!);
            var requestId = request.RootElement.GetProperty("requestId").GetString();
            var response = JsonSerializer.Serialize(new { requestId, success = true, message = "pong", data = new { online = true } }) + "\n";
            var bytes = Encoding.UTF8.GetBytes(response);
            await server.GetStream().WriteAsync(bytes);
        }
        var result = await secondRequest;
        Assert.IsTrue(result.Success);
        Assert.AreEqual("pong", result.Message);
        Assert.IsNotNull(result.Data);
    }
}
