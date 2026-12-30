using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;

namespace DevStar;

/// <summary>
/// Dev Star Office (PDF tools, Sheets, Docs) at https://office.devstar/, served from the app's
/// office folder to its pages. Its pages may ask, at /native/…, for what only the app can do:
/// make a PDF with the engine's printing, and give it files from the downloads. Nothing on the
/// web can: those answers go only to the office itself.
/// </summary>
internal static partial class Office
{
    public const string Name = "Dev Star Office";
    public const string Host = "office.devstar";
    private const string PrintHost = "print.devstar";
    public const string Origin = "https://" + Host;
    private static readonly string Root = Path.Combine(AppContext.BaseDirectory, "office");

    /// <summary>The kinds of file the office opens.</summary>
    public static readonly string[] Kinds = [".pdf", ".docx", ".xlsx", ".csv", ".tsv", ".md", ".txt", ".html", ".htm", ".png", ".jpg", ".jpeg", ".webp", ".pptx"];
    public static bool Opens(string path) => Kinds.Contains(Path.GetExtension(path).ToLowerInvariant());

    public static bool Is(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == "https" && u.Host == Host;

    /// <summary>The address of the office, with files to open and the part to show ("docs", "pdf/merge"…). The window adds its theme.</summary>
    public static string Address(IEnumerable<string> files, string? part = null)
    {
        var query = string.Join("&", files.Select(f => "open=" + Hand(f)));
        return $"{Origin}/{(query.Length > 0 ? "?" + query : "")}{Route(part)}";
    }

    /// <summary>The office's own address for a part of it, after the #; empty for its home or a part it does not have.</summary>
    public static string Route(string? part) => part is not null && PartName().IsMatch(part) ? "#/" + part : "";

    [GeneratedRegex("^(pdf(/[a-z0-9-]{1,40})?|sheets|docs|files)$")]
    private static partial Regex PartName();

    /* ---------------- Files handed over ---------------- */

    private static readonly ConcurrentDictionary<string, (string Path, DateTime Until)> handed = new();

    /// <summary>A file for the office to fetch, by a token good for a while.</summary>
    public static string Hand(string path)
    {
        foreach (var (k, v) in handed) if (v.Until < DateTime.UtcNow) handed.TryRemove(k, out _);
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
        handed[token] = (path, DateTime.UtcNow.AddMinutes(15));
        return token;
    }

    /* ---------------- Serving ---------------- */

    public static void Attach(CoreWebView2 web) => web.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);

    private static readonly Dictionary<string, string> Types = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8", [".js"] = "text/javascript; charset=utf-8", [".mjs"] = "text/javascript; charset=utf-8",
        [".css"] = "text/css; charset=utf-8", [".json"] = "application/json", [".wasm"] = "application/wasm", [".woff2"] = "font/woff2",
        [".woff"] = "font/woff", [".ttf"] = "font/ttf", [".otf"] = "font/otf", [".svg"] = "image/svg+xml", [".png"] = "image/png",
        [".jpg"] = "image/jpeg", [".gif"] = "image/gif", [".webp"] = "image/webp", [".ico"] = "image/x-icon", [".txt"] = "text/plain; charset=utf-8"
    };

    /// <summary>Answers a request for the office, if it is one. `fromOffice`: the page asking shows the office.</summary>
    public static bool Serve(CoreWebView2WebResourceRequestedEventArgs e, BrowserWindow window, bool fromOffice)
    {
        var env = window.Env;
        var browser = window.Browser;
        var address = e.Request.Uri;
        if (!address.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase) || !Uri.TryCreate(address, UriKind.Absolute, out var u) || u.Host != Host) return false;
        var path = Uri.UnescapeDataString(u.AbsolutePath);
        if (!path.StartsWith("/native/"))
        {
            e.Response = File(env, path, true);
            return true;
        }
        // Only the office itself asks: from its page (which shows nothing of other sites), never by
        // opening the address (a link, a form or the address bar), and from no other origin when the
        // engine says where a request comes from.
        var headers = e.Request.Headers;
        var site = headers.Contains("Sec-Fetch-Site") ? headers.GetHeader("Sec-Fetch-Site") : "same-origin";
        var origin = headers.Contains("Origin") ? headers.GetHeader("Origin") : Origin;
        if (!fromOffice || e.ResourceContext == CoreWebView2WebResourceContext.Document || site != "same-origin" || origin != Origin)
        {
            e.Response = Text(env, 403, "Forbidden", "Only Dev Star Office may ask this.");
            return true;
        }
        switch (path)
        {
            case "/native/ping":
                e.Response = Text(env, 200, "OK", "devstar-office 1");
                break;
            case "/native/file":
                var token = System.Web.HttpUtility.ParseQueryString(u.Query)["token"] ?? "";
                if (!handed.TryGetValue(token, out var file) || file.Until < DateTime.UtcNow || !System.IO.File.Exists(file.Path))
                {
                    e.Response = Text(env, 404, "Not Found", "That file is no longer there.");
                    break;
                }
                try
                {
                    var bytes = System.IO.File.ReadAllBytes(file.Path);
                    e.Response = env.CreateWebResourceResponse(new MemoryStream(bytes), 200, "OK", $"Content-Type: application/octet-stream\r\nX-File-Name: {Uri.EscapeDataString(Path.GetFileName(file.Path))}\r\nX-File-Path: {Uri.EscapeDataString(file.Path)}\r\nCache-Control: no-store");
                }
                catch (Exception x) when (x is IOException or UnauthorizedAccessException)
                {
                    e.Response = Text(env, 500, "Error", "The file could not be read: " + x.Message);
                }
                break;
            case "/native/pdf" when e.Request.Method == "POST":
                var job = Read(e.Request.Content);
                var wait = e.GetDeferral();
                browser.Later(async () =>
                {
                    try
                    {
                        var pdf = await Print(job, browser);
                        e.Response = env.CreateWebResourceResponse(new MemoryStream(pdf), 200, "OK", "Content-Type: application/pdf\r\nCache-Control: no-store");
                    }
                    catch (Exception x)
                    {
                        e.Response = Text(env, 500, "Error", x.Message);
                    }
                    finally
                    {
                        wait.Complete();
                    }
                });
                break;
            // The office's Files: { op, args } as the browser's Files tool sends them, and "hand" for a file to open in an app.
            case "/native/fs" when e.Request.Method == "POST":
                var ask = ReadJson(e.Request.Content);
                var later = e.GetDeferral();
                browser.Later(async () =>
                {
                    try
                    {
                        var op = ask.GetProperty("op").GetString()!;
                        var args = ask.GetProperty("args");
                        object? result = op switch
                        {
                            "hand" => HandFile(args[0].GetString()),
                            // Dev Star's file dialog, for the office's Open and Save as.
                            "pick" => await window.Pick(args[0].Clone()),
                            "trash" or "open" or "reveal" => Files.Do(op, args),
                            _ => await Task.Run(() => Files.Do(op, args))
                        };
                        e.Response = env.CreateWebResourceResponse(new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(result, BrowserWindow.Json)), 200, "OK", "Content-Type: application/json\r\nCache-Control: no-store");
                    }
                    catch (Exception x)
                    {
                        e.Response = Text(env, 400, "Error", x.Message);
                    }
                    finally
                    {
                        later.Complete();
                    }
                });
                break;
            // Saving: the bytes of a file to a path the person picked or opened (?path=).
            case "/native/write" when e.Request.Method == "POST":
                try
                {
                    var target = System.Web.HttpUtility.ParseQueryString(u.Query)["path"] ?? "";
                    if (!Path.IsPathFullyQualified(target) || target.StartsWith(@"\\") || !Directory.Exists(Path.GetDirectoryName(target))) throw new IOException("That folder is no longer there.");
                    using var body = new MemoryStream();
                    e.Request.Content?.CopyTo(body);
                    System.IO.File.WriteAllBytes(target, body.ToArray());
                    e.Response = Text(env, 200, "OK", "saved");
                }
                catch (Exception x) when (x is IOException or UnauthorizedAccessException or ArgumentException)
                {
                    e.Response = Text(env, 500, "Error", x.Message);
                }
                break;
            default:
                e.Response = Text(env, 404, "Not Found", "");
                break;
        }
        return true;
    }

    private static string HandFile(string? path)
    {
        if (path is null || !Path.IsPathFullyQualified(path) || !System.IO.File.Exists(path)) throw new FileNotFoundException("That file is no longer there.");
        return Hand(path);
    }

    private static JsonElement ReadJson(Stream? body)
    {
        if (body is null) throw new InvalidDataException("Nothing asked.");
        using var copy = new MemoryStream();
        body.CopyTo(copy);
        using var doc = JsonDocument.Parse(copy.ToArray());
        return doc.RootElement.Clone();
    }

    private static CoreWebView2WebResourceResponse Text(CoreWebView2Environment env, int status, string reason, string text) =>
        env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(text)), status, reason, "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store");

    /// <summary>A file of the office folder. Any other address of the office is its page (the apps' addresses).</summary>
    private static CoreWebView2WebResourceResponse File(CoreWebView2Environment env, string path, bool page)
    {
        var rel = path.TrimStart('/');
        var full = Path.GetFullPath(Path.Combine(Root, rel.Length == 0 ? "index.html" : rel));
        if (!full.StartsWith(Root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return Text(env, 404, "Not Found", "");
        if (!System.IO.File.Exists(full))
        {
            if (!page || Path.HasExtension(rel)) return Text(env, 404, "Not Found", "");
            full = Path.Combine(Root, "index.html");
        }
        if (!System.IO.File.Exists(full)) return Text(env, 404, "Not Found", "Dev Star Office is not installed with this Dev Star.");
        var type = Types.GetValueOrDefault(Path.GetExtension(full), "application/octet-stream");
        var head = $"Content-Type: {type}\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff";
        if (type.StartsWith("text/html")) head += "\r\nX-Frame-Options: DENY\r\nContent-Security-Policy: frame-ancestors 'none'\r\nReferrer-Policy: no-referrer";
        try
        {
            return env.CreateWebResourceResponse(new MemoryStream(System.IO.File.ReadAllBytes(full)), 200, "OK", head);
        }
        catch (IOException)
        {
            return Text(env, 503, "Busy", "");
        }
    }

    /* ---------------- PDFs ---------------- */

    private sealed class Box
    {
        public double Top { get; set; }
        public double Right { get; set; }
        public double Bottom { get; set; }
        public double Left { get; set; }
        public double Width { get; set; }
        public double Height { get; set; }
    }

    private sealed class PdfJob
    {
        public string? Html { get; set; }
        public string? Url { get; set; }
        public Box? Paper { get; set; }
        public bool Landscape { get; set; }
        public Box? Margin { get; set; }
        public bool Background { get; set; } = true;
        public bool PreferCss { get; set; } = true;
        public double Scale { get; set; } = 1;
        public int Wait { get; set; }
    }

    private static PdfJob Read(Stream? body)
    {
        if (body is null) throw new InvalidDataException("Nothing to print.");
        using var copy = new MemoryStream();
        body.CopyTo(copy);
        return JsonSerializer.Deserialize<PdfJob>(copy.ToArray(), BrowserWindow.Json) ?? throw new InvalidDataException("Nothing to print.");
    }

    private static readonly ConcurrentDictionary<string, byte[]> printing = new();

    /// <summary>
    /// Prints a page into a PDF in a page of its own, out of sight. HTML from the office prints
    /// with scripts off, at an address of its own, so a file being turned into a PDF can do nothing.
    /// </summary>
    private static async Task<byte[]> Print(PdfJob job, Browser browser)
    {
        if (job.Html is null && !PageView.IsWeb(job.Url)) throw new InvalidDataException("Nothing to print.");
        var controller = await browser.Hidden();
        var token = "";
        try
        {
            controller.Bounds = new Rectangle(0, 0, 1280, 1600);
            var web = controller.CoreWebView2;
            web.Settings.IsScriptEnabled = job.Html is null;
            web.Settings.AreDefaultScriptDialogsEnabled = false;
            web.Settings.IsWebMessageEnabled = false;
            web.NewWindowRequested += (_, x) => x.Handled = true;
            web.DownloadStarting += (_, x) => x.Cancel = true;
            var loaded = new TaskCompletionSource<bool>();
            web.NavigationCompleted += (_, x) => loaded.TrySetResult(x.IsSuccess);
            string address;
            if (job.Html is not null)
            {
                token = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
                printing[token] = Encoding.UTF8.GetBytes(job.Html);
                web.AddWebResourceRequestedFilter($"https://{PrintHost}/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                var env = await browser.Engine();
                web.WebResourceRequested += (_, x) =>
                {
                    if (!Uri.TryCreate(x.Request.Uri, UriKind.Absolute, out var u) || u.Host != PrintHost) return;
                    var name = u.AbsolutePath.TrimStart('/');
                    x.Response = printing.TryGetValue(name, out var html)
                        ? env.CreateWebResourceResponse(new MemoryStream(html), 200, "OK", "Content-Type: text/html; charset=utf-8\r\nContent-Security-Policy: script-src 'none'; object-src 'none'; base-uri 'none'")
                        // Fonts and pictures of the office that the page names.
                        : File(env, u.AbsolutePath, false);
                };
                address = $"https://{PrintHost}/{token}";
            }
            else address = job.Url!;
            web.Navigate(address);
            if (await Task.WhenAny(loaded.Task, Task.Delay(45_000)) != loaded.Task) throw new TimeoutException("The page took too long to load.");
            if (!loaded.Task.Result && job.Html is null) throw new InvalidOperationException("The page could not be opened.");
            if (job.Html is null)
            {
                // Pictures that load as they come into view.
                await web.CallDevToolsProtocolMethodAsync("Runtime.evaluate", JsonSerializer.Serialize(new
                {
                    expression = "(async () => { const h = Math.min(document.documentElement.scrollHeight, 60000); for (let y = 0; y < h; y += innerHeight) { scrollTo(0, y); await new Promise(r => setTimeout(r, 50)) } scrollTo(0, 0); await document.fonts.ready })()",
                    awaitPromise = true
                }));
                await Task.Delay(Math.Clamp(job.Wait, 300, 10_000));
            }
            else await Task.Delay(250);

            var paper = job.Paper ?? new Box { Width = 8.27, Height = 11.69 };
            var margin = job.Margin ?? new Box { Top = 0.4, Right = 0.4, Bottom = 0.4, Left = 0.4 };
            var ask = JsonSerializer.Serialize(new
            {
                landscape = job.Landscape,
                printBackground = job.Background,
                scale = Math.Clamp(job.Scale, 0.1, 2),
                paperWidth = paper.Width,
                paperHeight = paper.Height,
                marginTop = margin.Top,
                marginRight = margin.Right,
                marginBottom = margin.Bottom,
                marginLeft = margin.Left,
                preferCSSPageSize = job.PreferCss,
                generateTaggedPDF = true,
                generateDocumentOutline = true
            });
            using var answer = JsonDocument.Parse(await web.CallDevToolsProtocolMethodAsync("Page.printToPDF", ask));
            return Convert.FromBase64String(answer.RootElement.GetProperty("data").GetString()!);
        }
        finally
        {
            if (token.Length > 0) printing.TryRemove(token, out _);
            controller.Close();
        }
    }

    /* ---------------- Its window: icon and button on the taskbar ---------------- */

    private static Icon? icon;

    /// <summary>The office's icon (office.ico, drawn by office-icon.ps1 from its logo).</summary>
    public static Icon? WindowIcon()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "office.ico");
        try
        {
            return icon ??= System.IO.File.Exists(path) ? new Icon(path) : null;
        }
        catch (Exception x) when (x is ArgumentException or IOException)
        {
            return null;
        }
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        void GetCount(out uint count);
        void GetAt(uint index, out PropertyKey key);
        void GetValue(ref PropertyKey key, out PropVariant value);
        void SetValue(ref PropertyKey key, ref PropVariant value);
        void Commit();
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PropertyKey
    {
        public Guid Format;
        public uint Id;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropVariant
    {
        public ushort Type;
        private readonly ushort r1, r2, r3;
        public IntPtr Value;
        private readonly IntPtr more;
    }

    [DllImport("shell32.dll")]
    private static extern int SHGetPropertyStoreForWindow(IntPtr window, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);

    /// <summary>
    /// A button of its own on the taskbar, with the office's icon; pinned, it starts the office.
    /// Windows wants this taken off again before the window goes (`on` false).
    /// </summary>
    public static void Identify(IntPtr window, bool on)
    {
        try
        {
            var iid = typeof(IPropertyStore).GUID;
            if (SHGetPropertyStoreForWindow(window, ref iid, out var store) != 0) return;
            try
            {
                var picture = Path.Combine(AppContext.BaseDirectory, "office.ico");
                // The ones for pinning first; the name of the app last, which makes them count.
                Set(store, 2 /* RelaunchCommand */, on ? $"\"{Environment.ProcessPath}\" --office" : null);
                Set(store, 4 /* RelaunchDisplayNameResource */, on ? Name : null);
                Set(store, 3 /* RelaunchIconResource */, on && System.IO.File.Exists(picture) ? picture + ",0" : null);
                Set(store, 5 /* ID */, on ? "DevStar.Office" : null);
                store.Commit();
            }
            finally
            {
                Marshal.ReleaseComObject(store);
            }
        }
        catch (Exception x) when (x is COMException or InvalidCastException)
        {
            // Then it shares Dev Star's button.
        }
    }

    private static void Set(IPropertyStore store, uint id, string? value)
    {
        // System.AppUserModel.*
        var key = new PropertyKey { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = id };
        var v = new PropVariant { Type = (ushort)(value is null ? 0 /* VT_EMPTY */ : 31 /* VT_LPWSTR */), Value = value is null ? IntPtr.Zero : Marshal.StringToCoTaskMemUni(value) };
        try
        {
            store.SetValue(ref key, ref v);
        }
        finally
        {
            if (v.Value != IntPtr.Zero) Marshal.FreeCoTaskMem(v.Value);
        }
    }
}
