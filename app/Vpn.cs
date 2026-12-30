using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace DevStar;

/// <summary>
/// The VPN: WireGuard servers the person adds (a .conf file from a VPN service or their own
/// server). devstar-vpn.exe (vpn/) is a proxy on this computer that the engine sends every
/// connection to; it lets them out directly, or through the tunnel while the VPN is on.
/// Only Dev Star's pages use it; nothing needs administrator rights.
/// The engine learns of the proxy when it starts, so the first server added needs one restart.
/// </summary>
internal sealed class Vpn(Browser browser)
{
    public sealed class Server
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Endpoint { get; set; } = "";
        /// <summary>Two letters, learnt the first time it connects.</summary>
        public string Country { get; set; } = "";
        /// <summary>The configuration, with its private key: readable only by this Windows user (DPAPI).</summary>
        public string Secret { get; set; } = "";
    }

    private sealed class Saved
    {
        public List<Server> Servers { get; set; } = [];
        public string Selected { get; set; } = "";
        /// <summary>On when Dev Star closed: on again at the next start.</summary>
        public bool On { get; set; }
        /// <summary>While the VPN is on but not connected, pages wait instead of going out without it.</summary>
        public bool Strict { get; set; } = true;
        /// <summary>Sites that never use the VPN (a bank that blocks VPNs…).</summary>
        public string[] Bypass { get; set; } = [];
    }

    private const string File = "vpn.json";
    public static string Exe => Path.Combine(AppContext.BaseDirectory, "devstar-vpn.exe");
    public static bool Included => System.IO.File.Exists(Exe);

    private Saved saved = new();
    private Process? helper;
    private int port;
    private bool engineStarted, closing, failed;
    private string phase = "off", error = "", ip = "", country = "";
    private long rx, tx, since;
    private bool stale;

    /// <summary>Flags for the engine: through the proxy, if there is a server. Starts the proxy.</summary>
    public async Task<string> Start()
    {
        engineStarted = true;
        if (browser.Data.Picker || !Included) return "";
        Load();
        if (saved.Servers.Count == 0) return "";
        if (!await Launch(0))
        {
            failed = true;
            phase = "error";
            error = "The VPN could not start on this computer. Security software may have stopped devstar-vpn.exe.";
            return "";
        }
        // Pages on this computer and the home network do not use it; UDP that would pass it (WebRTC) is not sent.
        // (The tests' site is on this computer: for them, that goes through it too.)
        var loopback = Environment.GetEnvironmentVariable("DEVSTAR_TEST") is null ? "" : ";<-loopback>";
        var flags = $" --proxy-server=socks5://127.0.0.1:{port} --proxy-bypass-list=<local>;*.local;10.0.0.0/8;172.16.0.0/12;192.168.0.0/16;169.254.0.0/16{loopback} --force-webrtc-ip-handling-policy=disable_non_proxied_udp";
        if (saved.On && Find(saved.Selected) is { } s) Connect(s);
        return flags;
    }

    private void Load()
    {
        try
        {
            saved = JsonSerializer.Deserialize<Saved>(browser.Data.Read(File) ?? "{}", BrowserWindow.Json) ?? new();
        }
        catch (JsonException)
        {
            saved = new();
        }
    }

    private void Save() => browser.Data.Write(File, JsonSerializer.Serialize(saved, BrowserWindow.Json));

    private Server? Find(string id) => saved.Servers.FirstOrDefault(s => s.Id == id);

    /// <summary>Starts the proxy, on the port the engine already uses if it starts again.</summary>
    private async Task<bool> Launch(int at)
    {
        var listening = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        var p = new Process
        {
            StartInfo = new ProcessStartInfo(Exe, $"--port={at}")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                StandardOutputEncoding = Encoding.UTF8
            },
            EnableRaisingEvents = true
        };
        p.OutputDataReceived += (_, e) =>
        {
            if (e.Data is not { Length: > 0 } line) return;
            JsonNode? ev;
            try
            {
                ev = JsonNode.Parse(line);
            }
            catch (JsonException)
            {
                return;
            }
            if ((string?)ev?["ev"] == "listening") listening.TrySetResult((int)ev["port"]!);
            else if (ev is not null) browser.Later(() => Heard(ev));
        };
        p.Exited += (_, _) =>
        {
            listening.TrySetResult(0);
            browser.Later(() => Lost(p));
        };
        try
        {
            p.Start();
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            CrashLog.Add("vpn", e.Message);
            return false;
        }
        p.BeginOutputReadLine();
        var got = await Task.WhenAny(listening.Task, Task.Delay(8000)) == listening.Task ? listening.Task.Result : 0;
        if (got == 0)
        {
            try { p.Kill(); } catch (InvalidOperationException) { }
            return false;
        }
        helper = p;
        port = got;
        Tell(new { op = "strict", strict = saved.Strict });
        Tell(new { op = "bypass", hosts = saved.Bypass });
        return true;
    }

    /// <summary>The proxy stopped (it should not): start it again, on the same port, as it was.</summary>
    private async void Lost(Process p)
    {
        if (p != helper || closing) return;
        helper = null;
        CrashLog.Add("vpn", "The VPN helper stopped (exit code " + p.ExitCode + ").");
        await Task.Delay(1000);
        if (closing || !await Launch(port)) return;
        if (phase is "on" or "connecting" && Find(saved.Selected) is { } s) Connect(s);
    }

    private void Tell(object command)
    {
        try
        {
            helper?.StandardInput.WriteLine(JsonSerializer.Serialize(command));
            helper?.StandardInput.Flush();
        }
        catch (Exception e) when (e is IOException or InvalidOperationException)
        {
            // It has gone; Lost starts it again.
        }
    }

    private void Heard(JsonNode ev)
    {
        switch ((string?)ev["ev"])
        {
            case "connecting": phase = "connecting"; error = ""; break;
            case "up":
                phase = "on";
                since = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                stale = false;
                Tell(new { op = "where" });
                break;
            case "error": phase = "error"; error = (string?)ev["msg"] ?? "The VPN could not connect."; break;
            case "down": phase = "off"; break;
            case "stats":
                rx = (long?)ev["rx"] ?? 0;
                tx = (long?)ev["tx"] ?? 0;
                if ((bool?)ev["stale"] == stale) return;
                stale = (bool?)ev["stale"] ?? false;
                break;
            case "where":
                if (ev["error"] is not null) return;
                ip = (string?)ev["ip"] ?? "";
                country = (string?)ev["country"] ?? "";
                if (phase == "on" && Find(saved.Selected) is { } s && s.Country != country && country.Length == 2)
                {
                    s.Country = country;
                    Save();
                }
                break;
            default: return;
        }
        Changed();
    }

    private void Changed()
    {
        var state = State();
        foreach (var w in browser.Windows.Concat(browser.Everyone)) w.Emit("vpn", state);
    }

    public object State() => new
    {
        included = Included,
        // The engine goes through the proxy: the VPN can be turned on and off at once.
        ready = helper is not null,
        restart = engineStarted && helper is null && !failed && saved.Servers.Count > 0 && Included,
        phase,
        error,
        server = saved.Selected,
        servers = saved.Servers.Select(s => new { s.Id, s.Name, s.Endpoint, s.Country }),
        strict = saved.Strict,
        bypass = saved.Bypass,
        ip = phase == "on" ? ip : "",
        country = phase == "on" ? country : "",
        rx,
        tx,
        since,
        stale
    };

    /// <summary>A .conf file's text; the error, or null.</summary>
    public string? Add(string name, string text)
    {
        if (text.Length > 100_000) return "That file is too big to be a WireGuard configuration.";
        string? endpoint = null;
        bool key = false, peer = false;
        foreach (var raw in text.Split('\n'))
        {
            var line = raw.Split('#')[0].Trim();
            var at = line.IndexOf('=');
            if (at < 0) continue;
            var k = line[..at].Trim().ToLowerInvariant();
            var v = line[(at + 1)..].Trim();
            if (k == "privatekey") key = v.Length > 40;
            else if (k == "publickey") peer = v.Length > 40;
            else if (k == "endpoint") endpoint = v;
        }
        if (!key || !peer || string.IsNullOrEmpty(endpoint)) return "This is not a WireGuard configuration: it needs a PrivateKey, a [Peer] with a PublicKey and an Endpoint.";
        var host = endpoint.Contains(']') ? endpoint[1..endpoint.IndexOf(']')] : endpoint.Split(':')[0];
        var server = new Server
        {
            Id = Guid.NewGuid().ToString("N")[..10],
            Name = string.IsNullOrWhiteSpace(name) ? host : name.Trim()[..Math.Min(name.Trim().Length, 60)],
            Endpoint = host,
            Secret = Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(text), null, DataProtectionScope.CurrentUser))
        };
        saved.Servers.Add(server);
        if (Find(saved.Selected) is null) saved.Selected = server.Id;
        Save();
        Changed();
        return null;
    }

    public void Remove(string id)
    {
        if (Find(id) is not { } s) return;
        if (saved.Selected == id && phase != "off") Disconnect();
        saved.Servers.Remove(s);
        if (saved.Selected == id) saved.Selected = saved.Servers.FirstOrDefault()?.Id ?? "";
        Save();
        Changed();
    }

    public void Rename(string id, string name)
    {
        if (Find(id) is not { } s || string.IsNullOrWhiteSpace(name)) return;
        s.Name = name.Trim()[..Math.Min(name.Trim().Length, 60)];
        Save();
        Changed();
    }

    public void Connect(string id)
    {
        if (Find(id) is not { } s) return;
        saved.Selected = id;
        saved.On = true;
        Save();
        if (helper is null)
        {
            // Turned on at the next start.
            Changed();
            return;
        }
        Connect(s);
    }

    private void Connect(Server s)
    {
        string conf;
        try
        {
            conf = Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(s.Secret), null, DataProtectionScope.CurrentUser));
        }
        catch (CryptographicException)
        {
            phase = "error";
            error = "This server was saved by another Windows user or computer. Add its file again.";
            Changed();
            return;
        }
        phase = "connecting";
        error = ip = country = "";
        rx = tx = 0;
        Changed();
        Tell(new { op = "up", conf });
    }

    public void Disconnect()
    {
        saved.On = false;
        Save();
        phase = "off";
        error = ip = country = "";
        Tell(new { op = "down" });
        Changed();
    }

    public void Options(bool strict, string[] bypass)
    {
        saved.Strict = strict;
        saved.Bypass = [.. bypass.Select(b => b.Trim().ToLowerInvariant()).Where(b => b.Length > 0).Distinct().Take(500)];
        Save();
        Tell(new { op = "strict", strict = saved.Strict });
        Tell(new { op = "bypass", hosts = saved.Bypass });
        Changed();
    }

    public void Where() => Tell(new { op = "where" });

    /// <summary>Dev Star closes. The proxy also ends by itself when Dev Star has gone.</summary>
    public void Stop()
    {
        closing = true;
        try
        {
            helper?.StandardInput.Close();
            if (helper is { } p && !p.WaitForExit(1500)) p.Kill();
        }
        catch (Exception e) when (e is InvalidOperationException or IOException or System.ComponentModel.Win32Exception)
        {
        }
    }
}
