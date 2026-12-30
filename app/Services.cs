using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;

namespace DevStar;

/// <summary>What the app itself must know of the settings; the interface sends them when they change.</summary>
internal sealed class AppSettings
{
    public string DownloadFolder { get; set; } = "";
    public bool AskWhereToSave { get; set; }
    public bool AdBlock { get; set; }
    public string[] AdBlockAllow { get; set; } = [];
    public bool HttpsOnly { get; set; }
    public bool DoNotTrack { get; set; }
    public bool BlockPopups { get; set; } = true;
    public bool Spellcheck { get; set; } = true;
    public bool SavePasswords { get; set; } = true;
    public bool AutofillForms { get; set; } = true;
    // These two count from the start of the app.
    public bool HardwareAcceleration { get; set; } = true;
    public bool SmoothScrolling { get; set; } = true;
}

/// <summary>What the interface can ask for besides pages and windows (see Call).</summary>
internal sealed partial class BrowserWindow
{
    public AdFilter Ads => Browser.Ads;
    public AppSettings Settings => Browser.Settings;
    private Task<CoreWebView2> Helper() => Browser.Helper();

    private async Task<object?> More(string method, JsonElement a)
    {
        switch (method)
        {
            case "settings": Browser.SetSettings(a[0].Deserialize<AppSettings>(Json)!); return null;
            case "cdp":
                var web = a[0].GetInt32() is > 0 and var id ? pages.GetValueOrDefault(id)?.Core ?? throw new InvalidOperationException("The page is not ready.") : await Helper();
                using (var answer = JsonDocument.Parse(await web.CallDevToolsProtocolMethodAsync(a[1].GetString()!, a[2].GetRawText()))) return answer.RootElement.Clone();

            case "download.do": Browser.Downloads.Act(a[0].GetString()!, a[1].GetString()!); return null;
            case "download.start": await Browser.Downloads.Start(a[0].GetString()!, a[1].GetString()!, this); return null;
            case "download.open": return Downloads.Open(a[0].GetString()!, a[1].GetBoolean());

            case "permission.answer": foreach (var p in pages.Values) if (p.Permit(a[0].GetInt32(), a[1].GetBoolean(), a[2].GetBoolean())) break; return null;
            case "permission.forget":
                var kind = a[1].GetString() switch
                {
                    "camera" => CoreWebView2PermissionKind.Camera,
                    "microphone" => CoreWebView2PermissionKind.Microphone,
                    "location" => CoreWebView2PermissionKind.Geolocation,
                    "notifications" => CoreWebView2PermissionKind.Notifications,
                    _ => throw new ArgumentException("Unknown permission.")
                };
                await (await Helper()).Profile.SetPermissionStateAsync(kind, a[0].GetString()!, CoreWebView2PermissionState.Default);
                return null;

            case "http.send": var request = a[0]; return await Task.Run(() => Send(request));

            case "extension.list": return (await (await Helper()).Profile.GetBrowserExtensionsAsync()).Select(e => new { e.Id, e.Name });
            case "extension.add":
                var folder = a[0].GetString()!;
                using (var manifest = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(folder, "manifest.json"))))
                {
                    var added = await (await Helper()).Profile.AddBrowserExtensionAsync(folder);
                    return new { added.Id, added.Name, version = manifest.RootElement.TryGetProperty("version", out var v) ? v.GetString() : "" };
                }
            case "extension.store":
                var (key, code) = (a[0].GetString()!, Env.BrowserVersionString.Split(' ')[0]);
                return await Task.Run(() => ExtensionStore.Get(key, code, data.ProfileDir(data.Profile)));
            case "extension.popup": var at = a[0].GetString()!; return await Task.Run(() => ExtensionStore.Popup(at));
            case "extension.remove":
                foreach (var e in await (await Helper()).Profile.GetBrowserExtensionsAsync()) if (e.Id == a[0].GetString()) await e.RemoveAsync();
                return null;
            case "extension.discard": ExtensionStore.Discard(a[0].GetString()!, data.ProfileDir(data.Profile)); return null;
            case "spelling.learn": Spelling.Learn(a[0].GetString()!); return null;
            case "file.exists": return File.Exists(a[0].GetString());

            case "import.sources": return await Task.Run(Importer.Sources);
            case "import.bookmarks": return Importer.Bookmarks(a[0].GetString()!);
            case "import.history": var from = a[0].GetString()!; var max = a[1].GetInt32(); return await Task.Run(() => Importer.History(from, max));

            case "profiles.state": return profiles.State(data.Picker ? null : data.Profile);
            case "profiles.open":
                if (!profiles.Has(a[0].GetString())) return null;
                if (!data.Picker && a[0].GetString() == data.Profile) ComeForward();
                else Profiles.Launch("--profile=" + a[0].GetString());
                PickerDone();
                return null;
            case "profiles.create": Profiles.Launch("--profile=" + profiles.Create(a[0].GetString() ?? "", a[1].GetString() ?? "")); PickerDone(); return null;
            case "profiles.update": profiles.Update(a[0].GetString()!, a[1].GetString(), a[2].GetString()); return null;
            case "profiles.remove": return !data.Picker && a[0].GetString() == data.Profile ? "This is the profile you are using." : profiles.Remove(a[0].GetString()!);
            case "profiles.showPicker": profiles.SetShowPicker(a[0].GetBoolean()); return null;
            case "profiles.manage": Profiles.Launch("--profile-picker"); return null;
            case "profiles.accounts": return profiles.Accounts(data.Profile);

            case "app.relaunch": Browser.Quit(true); return null;
            case "app.isDefault": return DefaultBrowser.IsDefault;
            case "app.makeDefault": DefaultBrowser.Choose(); return null;
            case "app.crashes": return File.Exists(CrashLog.FilePath) && Downloads.Open(CrashLog.FilePath, true);
            case "app.crashed": CrashLog.Add("interface", a[0].GetString()!); return null;

            case "update.check": return await Task.Run(Updates.Check);
            case "update.get": return await Updates.Get(a[0].GetString()!, part => Emit("update", part));
            case "update.install":
                if (Updates.Install(data.Profile)) Browser.Quit(false);
                return null;

            // What another window has to know: bookmarks, settings, history…
            case "share": Share(a[0].GetString()!, a[1]); return null;
            case "window.new": Browser.Open(new WindowStart(Urls: a[1].Deserialize<string[]>()), a[0].GetBoolean()); return null;
            case "window.session": Browser.Open(new WindowStart(Session: a[0].GetString()), false); return null;
            case "window.ready": Ready(); return null;
            case "window.fullScreen": wide = !wide; Cover(); WatchEdge(); Emit("fullScreen", wide); return null;
            // The sync of the account runs in one window.
            case "window.isFirst": return !Browser.Private && !IsApp && Browser.Windows.Where(w => !w.IsApp).Min(w => w.Number) == Number;
            // Dev Star Office, with files (of the downloads) to open in it.
            // The Files tool: slow work (a folder of many files, a big copy) off the window's thread.
            case "fs":
                var fsOp = a[0].GetString()!;
                var fsArgs = a[1].Clone();
                return fsOp is "trash" or "open" or "reveal" ? Files.Do(fsOp, fsArgs) : await Task.Run(() => Files.Do(fsOp, fsArgs));
            case "office.open": OpenOffice(Browser.Main, [.. (a[0].Deserialize<string?[]>() ?? []).OfType<string>().Where(f => System.IO.File.Exists(f) && Office.Opens(f))], a[1].ValueKind == JsonValueKind.String ? a[1].GetString() : null); return null;
            // From an app window: a link, or just a browser window.
            case "window.browse": Browse(a[0].ValueKind == JsonValueKind.String ? a[0].GetString() : null); return null;
            case "tab.move": return MoveTab(a[0].GetInt32(), a[1], a[2].GetBoolean());
            case "page.adopt":
                if (!arriving.Remove(a[1].GetString()!, out var came)) return false;
                pages[a[0].GetInt32()] = came;
                came.Adopted(a[0].GetInt32());
                return true;

            case "passwords.list": return await Task.Run(() => Passwords.List(data));
            case "passwords.show": return await Passwords.Verify(Handle) ? await Task.Run(() => Passwords.Show(data, a[0].GetString()!)) : null;
            case "passwords.copy":
                if (!await Passwords.Verify(Handle) || await Task.Run(() => Passwords.Show(data, a[0].GetString()!)) is not { Length: > 0 } copied) return false;
                var clip = new DataObject(DataFormats.UnicodeText, copied);
                // Not for the clipboard history of Windows, nor its cloud.
                foreach (var mark in new[] { "ExcludeClipboardContentFromMonitorProcessing", "CanIncludeInClipboardHistory", "CanUploadToCloudClipboard" }) clip.SetData(mark, new MemoryStream(new byte[4]));
                Clipboard.SetDataObject(clip, true);
                return true;
            case "passwords.change":
                Passwords.Change(data, a[0]);
                // In a profile without any page yet this makes the engine create its file, which the next start needs.
                await Browser.Main.Helper();
                return null;
            case "app.readFile":
                // "Passwords saved from another browser", "CSV|*.csv": the file's kinds become what it accepts.
                var accept = string.Join(",", (a[1].GetString() ?? "").Split('|').Skip(1).SelectMany(p => p.Split(';')).Select(p => p.Trim().TrimStart('*')).Where(p => p.StartsWith('.')));
                var read = (await Pick(new { kind = "open", title = a[0].GetString(), accept, multiple = false }))?.FirstOrDefault();
                return read is not null && File.Exists(read) && new FileInfo(read).Length < 5_000_000 ? await File.ReadAllTextAsync(read) : null;
            case "app.forward": ComeForward(); return null;
            case "vpn.state": return Browser.Vpn.State();
            case "vpn.pick":
                using (var d = new OpenFileDialog { Title = "A WireGuard configuration from your VPN service", Filter = "WireGuard configuration|*.conf|All files|*.*" })
                    return d.ShowDialog(this) == DialogResult.OK && new FileInfo(d.FileName).Length < 100_000 ? Browser.Vpn.Add(Path.GetFileNameWithoutExtension(d.FileName), await File.ReadAllTextAsync(d.FileName)) ?? "" : null;
            case "vpn.add": return Browser.Vpn.Add(a[0].GetString()!, a[1].GetString()!);
            case "vpn.remove": Browser.Vpn.Remove(a[0].GetString()!); return null;
            case "vpn.rename": Browser.Vpn.Rename(a[0].GetString()!, a[1].GetString()!); return null;
            case "vpn.connect": Browser.Vpn.Connect(a[0].GetString()!); return null;
            case "vpn.disconnect": Browser.Vpn.Disconnect(); return null;
            case "vpn.options": Browser.Vpn.Options(a[0].GetBoolean(), a[1].Deserialize<string[]>()!); return null;
            case "vpn.where": Browser.Vpn.Where(); return null;
            // Readable only by this Windows user, on this computer.
            case "secret.lock": return Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(a[0].GetString()!), null, DataProtectionScope.CurrentUser));
            case "secret.unlock": return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(a[0].GetString()!), null, DataProtectionScope.CurrentUser));
            case "signIn.ask": return await AskGoogle(a[0].GetString()!, a[1].GetString()!);
            case "signIn.cancel": signIn?.Cancel(); return null;
#if DEBUG
            case "test": return await TestOther(a);
#endif
            default: throw new NotSupportedException("Unknown: " + method);
        }
    }

    /// <summary>Bookmarks, settings and history are the same for every window; the rest is not for, or from, the private ones.</summary>
    private void Share(string name, JsonElement value)
    {
        var all = name is "bookmarks" or "settings" or "history";
        foreach (var w in Browser.Windows.Concat(all ? Browser.Everyone : [])) if (w != this) w.Emit("shared", name, value);
    }

    /* ---------------- Tabs between windows ---------------- */

    /// <summary>Pages on their way here, until this window's interface takes them.</summary>
    private readonly Dictionary<string, PageView> arriving = [];

    /// <summary>
    /// Moves a tab to the window under the mouse, or to a new one there. The page goes along as
    /// it is. False when the mouse is still over this window (and no new one was asked for).
    /// </summary>
    private bool MoveTab(int id, JsonElement tab, bool newWindow, BrowserWindow? to = null)
    {
        var mouse = Cursor.Position;
        if (!newWindow && to is null && Bounds.Contains(mouse)) return false;
        to ??= newWindow ? null : Enumerable.Reverse(Browser.Windows).FirstOrDefault(w => w != this && !w.IsApp && w.started && w.WindowState != FormWindowState.Minimized && w.Bounds.Contains(mouse));
        var token = pages.ContainsKey(id) ? Guid.NewGuid().ToString("N") : "";
        // A copy: the request is gone by the time the new window asks.
        var what = new { tab = tab.Clone(), token };
        // A little under the mouse, so it lies on the tab.
        to ??= Browser.Open(new WindowStart(Tabs: [what], At: newWindow ? null : new Point(mouse.X - 120, mouse.Y - 20)), Browser.Private);
        if (token != "" && pages.Remove(id, out var page))
        {
            if (full == page) FullScreen(page, false);
            page.MoveTo(to);
            to.arriving[token] = page;
        }
        if (to.started) to.Emit("tabs", (object)new[] { what });
        to.ComeForward();
        return true;
    }

    /// <summary>After the picker opens a profile it has done its job.</summary>
    private async void PickerDone()
    {
        if (!data.Picker) return;
        await Task.Delay(300);
        saved = true;
        Close();
    }

    /* ---------------- Requests of the tools ---------------- */

    private const int MaxResponse = 3_000_000;

    /// <summary>Sends one request as it is: cookies and redirects are up to the interface.</summary>
    private async Task<object> Send(JsonElement r)
    {
        var url = r.GetProperty("url").GetString();
        if (!PageView.IsWeb(url)) return new { error = "The address must start with http:// or https://" };
        using var limit = new CancellationTokenSource(r.GetProperty("timeout").GetInt32());
        try
        {
            using var ask = new HttpRequestMessage(new HttpMethod(r.GetProperty("method").GetString()!), url);
            var body = r.GetProperty("body").GetString();
            if (!string.IsNullOrEmpty(body)) ask.Content = new ByteArrayContent(Encoding.UTF8.GetBytes(body));
            foreach (var h in r.GetProperty("headers").EnumerateArray())
            {
                var (name, value) = (h[0].GetString()!, h[1].GetString());
                if (ask.Headers.TryAddWithoutValidation(name, value)) continue;
                ask.Content ??= new ByteArrayContent([]);
                ask.Content.Headers.Remove(name);
                ask.Content.Headers.TryAddWithoutValidation(name, value);
            }
            using var res = await Browser.Plain.SendAsync(ask, HttpCompletionOption.ResponseHeadersRead, limit.Token);
            var bytes = await res.Content.ReadAsByteArrayAsync(limit.Token);
            var type = res.Content.Headers.ContentType?.ToString() ?? "";
            var binary = Binary().IsMatch(type) && !type.Contains("svg");
            var full = r.TryGetProperty("raw", out var raw) && raw.GetBoolean();
            return new
            {
                status = (int)res.StatusCode,
                statusText = res.ReasonPhrase ?? "",
                size = bytes.Length,
                headers = res.Headers.Concat(res.Content.Headers).SelectMany(h => h.Value.Select(v => new[] { h.Key.ToLowerInvariant(), v })),
                body = full ? Convert.ToBase64String(bytes) : binary ? $"({type}, not shown)" : Encoding.UTF8.GetString(bytes, 0, Math.Min(bytes.Length, MaxResponse)),
                error = ""
            };
        }
        catch (OperationCanceledException)
        {
            return new { error = "timeout" };
        }
        catch (Exception e) when (e is HttpRequestException or IOException or FormatException or InvalidOperationException or ArgumentException)
        {
            return new { error = e.InnerException?.Message ?? e.Message };
        }
    }

    [GeneratedRegex(@"^(image|audio|video|font)/|octet-stream|pdf|zip", RegexOptions.IgnoreCase)]
    private static partial Regex Binary();

    /* ---------------- Signing in to Dev Star ---------------- */

    private CancellationTokenSource? signIn;

    /// <summary>
    /// Opens Google's sign-in in the default browser, and waits for the answer it sends to an
    /// address on this computer (the way Google asks desktop apps to do it).
    /// </summary>
    private async Task<object> AskGoogle(string address, string state)
    {
        signIn?.Cancel();
        using var stop = signIn = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        var began = Environment.TickCount64;
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var redirect = $"http://127.0.0.1:{((IPEndPoint)listener.LocalEndpoint).Port}";
        OpenOutside(address + "&redirect_uri=" + Uri.EscapeDataString(redirect));
        try
        {
            while (true)
            {
                using var caller = await listener.AcceptTcpClientAsync(stop.Token);
                var query = await Asked(caller, state, stop.Token);
                if (query is null) continue;
                return new { redirect, code = query.Get("code") ?? "", error = query.Get("error") ?? "" };
            }
        }
        catch (OperationCanceledException)
        {
            return new { redirect, code = "", error = Environment.TickCount64 - began > 299_000 ? "timeout" : "cancelled" };
        }
        finally
        {
            if (ReferenceEquals(signIn, stop)) signIn = null;
        }
    }

    /// <summary>Reads one request. Anything on this computer may knock: only Google's answer knows the state.</summary>
    private static async Task<System.Collections.Specialized.NameValueCollection?> Asked(TcpClient caller, string state, CancellationToken stop)
    {
        try
        {
            using var soon = CancellationTokenSource.CreateLinkedTokenSource(stop);
            soon.CancelAfter(3000);
            var stream = caller.GetStream();
            using var reader = new StreamReader(stream, Encoding.ASCII, false, 8192, true);
            var line = (await reader.ReadLineAsync(soon.Token) ?? "").Split(' ');
            while (await reader.ReadLineAsync(soon.Token) is { Length: > 0 }) { }
            var query = System.Web.HttpUtility.ParseQueryString(line.Length > 1 && line[1].IndexOf('?') is >= 0 and var at ? line[1][at..] : "");
            var ok = query.Get("state") == state && (query.Get("code") ?? query.Get("error")) is not null;
            var text = query.Get("code") is not null ? "You can close this tab and go back to Dev Star." : "The sign-in was cancelled. You can close this tab.";
            var page = ok ? $"<!doctype html><meta charset=\"utf-8\"><title>Dev Star</title><body style=\"font:16px system-ui;display:grid;place-items:center;height:90vh;margin:0\"><div style=\"text-align:center\"><h2>Dev Star</h2><p>{text}</p></div>" : "";
            var head = $"HTTP/1.1 {(ok ? "200 OK" : "404 Not Found")}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {Encoding.UTF8.GetByteCount(page)}\r\nConnection: close\r\n\r\n";
            await stream.WriteAsync(Encoding.UTF8.GetBytes(head + page), soon.Token);
            return ok ? query : null;
        }
        catch (Exception e) when (e is IOException or OperationCanceledException && !stop.IsCancellationRequested)
        {
            return null;
        }
    }
}
