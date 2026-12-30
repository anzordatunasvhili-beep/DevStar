using System.Diagnostics;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;

namespace DevStar;

/// <summary>
/// The window: the interface (one WebView2 of its own, with its own storage) over the
/// web pages. Where a page shows, the interface has a hole; menus close their part of it.
/// Only the interface can ask the app for anything.
/// </summary>
internal sealed partial class BrowserWindow : Form
{
    private const string UiHost = "devstar.ui";
    public static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    private readonly DataFolder data;
    private readonly Profiles profiles;
    private readonly WindowStart start;
    public Browser Browser { get; }
    /// <summary>Counts the windows of this run; names the tabs this one saves.</summary>
    public int Number { get; }
    /// <summary>Closed pages whose downloads are still under way.</summary>
    public HashSet<PageView> Leaving { get; } = [];
    private readonly Glass ui = new();
    private readonly Dictionary<int, PageView> pages = [];
    private readonly HttpClient http = new(new HttpClientHandler { UseCookies = false }) { Timeout = TimeSpan.FromSeconds(4), MaxResponseContentBufferSize = 1_000_000 };
    /// <summary>The browser's shortcuts, as "modifiers+key code", and the command of each.</summary>
    private Dictionary<string, JsonElement> keys = [];
    private CoreWebView2Controller? uiController;
    private bool saved;
    private bool wasMaximized;
    /// <summary>The interface was told what to open.</summary>
    private bool started;

    public CoreWebView2Environment Env { get; private set; } = null!;
    /// <summary>A window of an app of Dev Star's own (Dev Star Office): its one page, no tabs; links go to a browser window.</summary>
    public bool IsApp => start.App is not null;

    public BrowserWindow(Browser browser, WindowStart start)
    {
        Browser = browser;
        data = browser.Data;
        profiles = browser.Profiles;
        this.start = start;
        Number = browser.NextNumber();
        browser.Main.SettingsChanged += PagesChanged;
        Text = IsApp ? Office.Name : "Dev Star";
        Icon = (IsApp ? Office.WindowIcon() : null) ?? Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.None;
        BackColor = Color.FromArgb(0xFA, 0xFA, 0xF9);
        StartPosition = FormStartPosition.CenterScreen;
        var scale = DeviceDpi / 96.0;
        if (IsApp)
        {
            // Large, as for work on documents, but within the screen.
            var room = Screen.FromPoint(Cursor.Position).WorkingArea;
            Size = new Size(Math.Min((int)(1480 * scale), room.Width * 92 / 100), Math.Min((int)(940 * scale), room.Height * 92 / 100));
            MinimumSize = new Size((int)(760 * scale), (int)(520 * scale));
        }
        else
        {
            Size = new Size((int)((data.Picker ? 900 : 1360) * scale), (int)((data.Picker ? 640 : 860) * scale));
            MinimumSize = new Size((int)((data.Picker ? 560 : 720) * scale), (int)(480 * scale));
        }
        // A little aside from the last window, or where the tab was dropped.
        var last = browser.Windows.LastOrDefault(w => !w.IsApp);
        if (!IsApp && (start.At is { } at || (last is { WindowState: FormWindowState.Normal } && (at = last.Location + new Size(30, 30)) is { })))
        {
            StartPosition = FormStartPosition.Manual;
            var room = Screen.FromPoint(at).WorkingArea;
            Location = new Point(Math.Clamp(at.X, room.Left, Math.Max(room.Left, room.Right - Width)), Math.Clamp(at.Y, room.Top, Math.Max(room.Top, room.Bottom - Height)));
        }
        Controls.Add(ui);
        ui.Bounds = ClientRectangle;
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if (IsApp) Office.Identify(Handle, true);
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        if (IsApp) Office.Identify(Handle, false);
        base.OnHandleDestroyed(e);
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        try
        {
            await StartUi();
        }
        catch (Exception x)
        {
            MessageBox.Show(this, x.Message, "Dev Star could not start");
            saved = true;
            Close();
        }
    }

    private async Task StartUi()
    {
        Env = await Browser.Engine();
        var options = Env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "Interface";
        options.IsInPrivateModeEnabled = Browser.Private;
        uiController = await Env.CreateCoreWebView2ControllerAsync(ui.Handle, options);
        uiController.DefaultBackgroundColor = Color.Transparent;
        uiController.Bounds = ui.ClientRectangle;
        uiController.GotFocus += (_, _) => interfaceFocused = true;
        uiController.LostFocus += (_, _) => interfaceFocused = false;
        var web = uiController.CoreWebView2;
        var s = web.Settings;
        s.AreHostObjectsAllowed = false;
        s.AreBrowserAcceleratorKeysEnabled = false;
        s.AreDefaultContextMenusEnabled = false;
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        web.SetVirtualHostNameToFolderMapping(UiHost, Path.Combine(AppContext.BaseDirectory, "ui"), CoreWebView2HostResourceAccessKind.Deny);
        // The interface never leaves its own page and opens no windows.
        web.NavigationStarting += (_, x) =>
        {
            x.Cancel = !IsUi(x.Uri);
            if (x.Cancel) return;
            // The interface starts afresh, and with it the pages.
            if (full is not null) FullScreen(full, false);
            foreach (var page in pages.Values) page.Dispose();
            pages.Clear();
        };
        web.NewWindowRequested += (_, x) => x.Handled = true;
        web.WebMessageReceived += (_, x) =>
        {
            if (IsUi(x.Source)) _ = Answer(x.WebMessageAsJson);
        };
        web.DocumentTitleChanged += (_, _) => Text = web.DocumentTitle;
        web.ProcessFailed += (_, x) =>
        {
            if (x.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) web.Reload();
        };
        SelfTest(web);
        web.Navigate($"https://{UiHost}/index.html{(data.Picker ? "#picker" : IsApp ? "#" + start.App : "")}");
        uiController.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
    }

    private static bool IsUi(string uri) => Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme == "https" && u.Host == UiHost;

    /* ---------------- Talking to the interface ---------------- */

    /// <summary>Tells the interface that something happened.</summary>
    public void Emit(string name, params object?[] args) => Post(new { ev = name, args });

    private void Post(object message)
    {
        if (!IsDisposed && uiController is not null) uiController.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(message, Json));
    }

    private async Task Answer(string text)
    {
        using var message = JsonDocument.Parse(text);
        var m = message.RootElement;
        var id = m.GetProperty("id").GetInt32();
        try
        {
            Post(new { id, ok = true, r = await Call(m.GetProperty("m").GetString()!, m.GetProperty("a")) });
        }
        catch (Exception e)
        {
            Post(new { id, ok = false, r = e.Message });
        }
    }

    private async Task<object?> Call(string method, JsonElement a)
    {
        switch (method)
        {
            case "layout": Arrange(a[0], a[1]); return null;
            case "keys": keys = a[0].EnumerateObject().ToDictionary(p => p.Name, p => p.Value.Clone()); return null;
            case "theme": SetTheme(a[0].GetString()!, a[1].GetString()!); return null;

            case "page.new":
                var page = pages[a[0].GetInt32()] = new PageView(this, a[0].GetInt32());
                ui.BringToFront();
                await page.Start(Env);
                return null;
            case "page.close":
                if (!pages.Remove(a[0].GetInt32(), out var old)) return null;
                FullScreen(old, false);
                old.Dispose();
                return null;
            case "page.do":
                return pages.TryGetValue(a[0].GetInt32(), out var p) ? await p.Do(a[1].GetString()!, a[2]) : null;

            case "window.minimize": WindowState = FormWindowState.Minimized; return null;
            case "window.maximize": WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized; return null;
            case "window.close": Close(); return null;
            case "window.isMaximized": return WindowState == FormWindowState.Maximized;
            // The interface draws the title bar and the top edge: from there Windows takes over, with snapping.
            case "window.drag": Grab(2 /* HTCAPTION */); return null;
            case "window.resizeTop": Grab(12 /* HTTOP */); return null;

            // A private window leaves nothing behind but what is saved on purpose, and has no account.
            case "file.read": return Browser.Private && a[0].GetString() is "downloads.json" or "account.json" or "sync.json" or "permissions.json" ? null : data.Read(a[0].GetString()!);
            case "file.write": if (!Browser.Private || a[0].GetString() is "bookmarks.json" or "settings.json" or "history.json") data.Write(a[0].GetString()!, a[1].GetString()!); return null;
            case "saved": saved = true; BeginInvoke(Close); return null;

            case "app.info":
                started = true;
                return new
                {
                    version = Application.ProductVersion.Split('+')[0],
                    engine = Env.BrowserVersionString,
                    downloadsPath = Downloads.DefaultFolder,
                    run = Browser.Run,
                    number = Number,
                    @private = Browser.Private,
                    installed = Updates.Installed,
                    start = new { restore = start.Restore, urls = start.Urls ?? [], tabs = start.Tabs ?? [], session = start.Session, app = start.App }
                };
            case "app.openOutside":
                var url = a[0].GetString();
                if (PageView.IsWeb(url)) OpenOutside(url!);
                return null;
            case "app.pickFolder":
                return (await Pick(new { kind = "folder", start = a[0].GetString() ?? "", title = "Choose a folder" }))?.FirstOrDefault();
            case "pick.answer": Picked(a[0].GetInt32(), a[1]); return null;
            case "app.copy": Clipboard.SetText(a[0].GetString()!); return null;
            case "app.clear": await Clear(a[0]); return null;
            // Off the window's thread: finding the proxy can hold a request up for seconds.
            case "http.get": var address = a[0].GetString()!; return await Task.Run(() => http.GetStringAsync(address));
            case "devServers": return await Task.Run(DevServers);
            default: return await More(method, a);
        }
    }

    /// <summary>The command for a key pressed in a page goes to the interface; true keeps it from the page.</summary>
    public bool PageKey(CoreWebView2AcceleratorKeyPressedEventArgs e)
    {
        var down = e.KeyEventKind is CoreWebView2KeyEventKind.KeyDown or CoreWebView2KeyEventKind.SystemKeyDown;
        if (!down) return false;
        var mods = ModifierKeys;
        var name = $"{(mods.HasFlag(Keys.Control) ? "c" : "")}{(mods.HasFlag(Keys.Shift) ? "s" : "")}{(mods.HasFlag(Keys.Alt) ? "a" : "")}+{e.VirtualKey}";
        if (!keys.TryGetValue(name, out var command)) return false;
        // The interface is hidden behind a page in full screen.
        full?.LeaveFullScreen();
        Emit("command", command);
        return true;
    }

    /* ---------------- Layout ---------------- */

    /// <summary>
    /// `shown`: the pages on screen and where. `cuts`: in order from the back, parts of the
    /// interface that let the page through ([x, y, w, h, radius, 1]) or lie over it (… 0]).
    /// </summary>
    private void Arrange(JsonElement shown, JsonElement cuts)
    {
        var scale = uiController?.RasterizationScale ?? 1;
        Rectangle Rect(JsonElement r, int at)
        {
            int N(int i) => (int)Math.Round(r[at + i].GetDouble() * scale);
            var left = N(0);
            var top = N(1);
            return Rectangle.FromLTRB(left, top, (int)Math.Round((r[at].GetDouble() + r[at + 2].GetDouble()) * scale), (int)Math.Round((r[at + 1].GetDouble() + r[at + 3].GetDouble()) * scale));
        }
        var seen = new HashSet<int>();
        foreach (var r in shown.EnumerateArray())
        {
            var id = r[0].GetInt32();
            seen.Add(id);
            if (!pages.TryGetValue(id, out var page)) continue;
            page.Place(page == full ? ClientRectangle : Rect(r, 1), true);
            if (r[5].GetInt32() == 1) page.ToFront();
        }
        // Over every page, or the first click would land under the interface.
        ui.BringToFront();
        // Larger than any window, so stretching the window never cuts the interface off.
        var all = CreateRectRgn(0, 0, 30_000, 30_000);
        foreach (var c in cuts.EnumerateArray())
        {
            var r = Rect(c, 0);
            var round = (int)Math.Round(c[4].GetDouble() * scale * 2);
            var part = round > 0 ? CreateRoundRectRgn(r.Left, r.Top, r.Right + 1, r.Bottom + 1, round, round) : CreateRectRgn(r.Left, r.Top, r.Right, r.Bottom);
            CombineRgn(all, all, part, c[5].GetInt32() == 1 ? 4 /* RGN_DIFF */ : 2 /* RGN_OR */);
            DeleteObject(part);
        }
        // Windows owns the region from here.
        SetWindowRgn(ui.Handle, all, true);
        // Hidden last, so the page that takes its place is already there.
        foreach (var (id, page) in pages) if (!seen.Contains(id)) page.Place(Rectangle.Empty, false);
        if (full is null) return;
        if (seen.Contains(full.Id)) full.ToFront();
        else full.LeaveFullScreen();
    }

    /// <summary>The page that fills the screen, such as a video, and the window as it was before.</summary>
    private PageView? full;
    private (Rectangle Bounds, FormWindowState State) before;
    /// <summary>F11: the window fills the screen, with the interface around the page hidden.</summary>
    private bool wide;
    private bool covering;

    public void FullScreen(PageView page, bool on)
    {
        if (on == (full == page) || (on && full is not null)) return;
        full = on ? page : null;
        Cover();
        if (on)
        {
            page.Place(ClientRectangle, true);
            page.ToFront();
            return;
        }
        ui.BringToFront();
        Emit("layout");
    }

    /// <summary>Over the whole screen while a page or F11 asks for it.</summary>
    private void Cover()
    {
        var want = wide || full is not null;
        if (want == covering) return;
        if (want)
        {
            covering = true;
            before = (WindowState == FormWindowState.Normal ? Bounds : RestoreBounds, WindowState);
            var screen = Screen.FromControl(this).Bounds;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screen;
            return;
        }
        FormBorderStyle = FormBorderStyle.Sizable;
        Bounds = before.Bounds;
        WindowState = before.State;
        covering = false;
    }

    private System.Windows.Forms.Timer? edge;

    /// <summary>With F11 the title bar shows while the mouse is at the top edge of the screen.</summary>
    private void WatchEdge()
    {
        edge?.Dispose();
        edge = null;
        if (!wide) return;
        var shown = false;
        edge = new System.Windows.Forms.Timer { Interval = 120, Enabled = true };
        edge.Tick += (_, _) =>
        {
            var at = PointToClient(Cursor.Position);
            var want = ActiveForm == this && full is null && at.X >= 0 && at.X < Width && at.Y < (shown ? 90 * DeviceDpi / 96 : 2);
            if (want == shown) return;
            shown = want;
            Emit("topEdge", shown);
        };
    }

    private void SetTheme(string scheme, string background)
    {
        BackColor = ColorTranslator.FromHtml(background);
        var dark = scheme == "dark" ? 1 : 0;
        DwmSetWindowAttribute(Handle, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, ref dark, 4);
        Scheme = scheme switch { "dark" => CoreWebView2PreferredColorScheme.Dark, "light" => CoreWebView2PreferredColorScheme.Light, _ => CoreWebView2PreferredColorScheme.Auto };
        foreach (var page in pages.Values) page.SetScheme(Scheme);
    }

    public CoreWebView2PreferredColorScheme Scheme { get; private set; }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState == FormWindowState.Minimized) return;
        ui.Bounds = ClientRectangle;
        if (uiController is null) return;
        uiController.Bounds = ui.ClientRectangle;
        full?.Place(ClientRectangle, true);
        if (covering) return;
        var max = WindowState == FormWindowState.Maximized;
        if (max != wasMaximized) Emit("maximized", max);
        wasMaximized = max;
    }

    protected override void OnMove(EventArgs e)
    {
        base.OnMove(e);
        uiController?.NotifyParentWindowPositionChanged();
        foreach (var page in pages.Values) page.Moved();
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e)
    {
        base.OnDpiChanged(e);
        Emit("layout");
    }

    /* ---------------- Picking files ---------------- */

    private readonly Dictionary<int, TaskCompletionSource<string[]?>> picks = [];
    private int lastPick;

    /// <summary>
    /// Dev Star's own file dialog (the files explorer), in this window's interface instead of Windows'
    /// one. `kind`: "open" (`multiple`, `accept` as a file input has it), "folder" or "save" (`name`).
    /// Gives the paths picked, or null.
    /// </summary>
    public Task<string[]?> Pick(object request)
    {
        var id = ++lastPick;
        var answer = new TaskCompletionSource<string[]?>();
        picks[id] = answer;
        Emit("pick", id, request);
        uiController?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        return answer.Task;
    }

    private void Picked(int id, JsonElement paths)
    {
        if (!picks.Remove(id, out var answer)) return;
        answer.TrySetResult(paths.ValueKind == JsonValueKind.Array ? [.. paths.EnumerateArray().Select(p => p.GetString()).OfType<string>().Where(Path.IsPathFullyQualified)] : null);
    }

    private bool interfaceFocused;
    public void FocusInterface()
    {
        // Focusing it again would blur it first, which closes menus.
        if (!interfaceFocused) uiController?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
    }

    private void Grab(int part)
    {
        // Let go already? Then the window would stick to the mouse.
        if ((GetAsyncKeyState(GetSystemMetricsForDpi(23 /* SM_SWAPBUTTON */, 96) != 0 ? 2 : 1) & 0x8000) == 0) return;
        ReleaseCapture();
        // Posted: the call has to be answered before Windows' own loop for moving begins.
        PostMessage(Handle, 0xA1 /* WM_NCLBUTTONDOWN */, part, 0);
    }

    public void ComeForward()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    /// <summary>No title bar: the interface draws its own. The sides and bottom stay Windows', for resizing and snapping.</summary>
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x83 /* WM_NCCALCSIZE */ && m.WParam != 0)
        {
            var top = Marshal.ReadInt32(m.LParam, 4);
            base.WndProc(ref m);
            // Maximized, Windows places the window a frame's width off screen at the top.
            var frame = IsZoomed(Handle) ? GetSystemMetricsForDpi(33, (uint)DeviceDpi) + GetSystemMetricsForDpi(92, (uint)DeviceDpi) : 0;
            Marshal.WriteInt32(m.LParam, 4, top + frame);
            m.Result = 0;
            return;
        }
        base.WndProc(ref m);
    }

    /// <summary>In the default browser.</summary>
    private void OpenOutside(string url)
    {
#if DEBUG
        // A development check does not open windows of other programs.
        if (Environment.GetEnvironmentVariable("DEVSTAR_TEST") is not null)
        {
            Emit("opened", url);
            return;
        }
#endif
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })?.Dispose();
    }

    /* ---------------- Closing ---------------- */

    /// <summary>The interface saves what it still holds, then closes the window; it gets two seconds.</summary>
    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (saved || uiController is null || e.CloseReason == CloseReason.WindowsShutDown) return;
        e.Cancel = true;
        // Is this the last window, whose tabs come back next time? Before a restart all do. The office's window has no tabs to keep.
        Emit("closing", restarting ? "restart" : !IsApp && Browser.Windows.Count(w => !w.IsApp) == 1 ? "last" : "");
        await Task.Delay(2000);
        if (saved || IsDisposed) return;
        saved = true;
        Close();
    }

    private bool restarting;
    public void CloseForRestart()
    {
        restarting = true;
        Close();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        base.OnFormClosed(e);
        foreach (var answer in picks.Values) answer.TrySetResult(null);
        picks.Clear();
        edge?.Dispose();
        Browser.Main.SettingsChanged -= PagesChanged;
        foreach (var page in pages.Values.Concat(arriving.Values).ToList()) page.Dispose();
        pages.Clear();
        // Downloads go on in another window, if there is one.
        if (Browser.Windows.Find(w => w != this) is { } other)
            foreach (var page in Leaving.ToList())
            {
                Leaving.Remove(page);
                page.MoveTo(other);
                other.Leaving.Add(page);
            }
        uiController?.Close();
        uiController = null;
    }

    private void PagesChanged()
    {
        foreach (var page in pages.Values) page.SettingsChanged();
    }

    /* ---------------- Links from outside ---------------- */

    private bool ready;
    private readonly List<string> early = [];

    /// <summary>Opens links another program or another start of Dev Star brought.</summary>
    public void OpenUrls(string[] urls)
    {
        early.AddRange(urls);
        if (ready) Ready();
    }

    private void Ready()
    {
        ready = true;
        // As one argument, not one for each.
        if (early.Count > 0) Emit("openUrls", (object)early.ToArray());
        early.Clear();
    }

    /// <summary>A web address from an app window opens in a browser window: the one used last, or a new one.</summary>
    public void Browse(string? url)
    {
        string[] urls = PageView.IsWeb(url) ? [url!] : [];
        if (Browser.Main.Windows.LastOrDefault(w => !w.IsApp) is { } browser)
        {
            browser.ComeForward();
            browser.OpenUrls(urls);
        }
        else Browser.Main.Open(new WindowStart(Restore: true, Urls: urls), false);
    }

    /* ---------------- Dev Star Office ---------------- */

    /// <summary>Opens Dev Star Office, or brings its window forward, with files to open and the part to show.</summary>
    public static void OpenOffice(Browser main, string[] files, string? part)
    {
        files = [.. files.Where(f => Office.Opens(f) && File.Exists(f))];
        if (main.Windows.LastOrDefault(w => w.IsApp) is { } office)
        {
            office.ComeForward();
            office.TellOffice(files, part);
        }
        else main.Open(new WindowStart(Urls: [Office.Address(files, part)], App: "office"), false);
    }

    /// <summary>Hands files to the office open in this window, once its page is ready for them.</summary>
    private async void TellOffice(string[] files, string? part)
    {
        if (files.Length == 0 && part is null) return;
        var script = $"window.devstarOpen ? (devstarOpen({JsonSerializer.Serialize(files.Select(Office.Hand))}, {JsonSerializer.Serialize(Office.Route(part))}), true) : false";
        for (var tries = 0; tries < 80 && !IsDisposed; tries++)
        {
            try
            {
                if (pages.Values.Select(p => p.Core).FirstOrDefault(c => Office.Is(c?.Source)) is { } web && await web.ExecuteScriptAsync(script) == "true") return;
            }
            catch (Exception x) when (x is InvalidOperationException or COMException)
            {
                // The page is just starting again.
            }
            await Task.Delay(250);
        }
    }

    /* ---------------- Small services ---------------- */

    private async Task Clear(JsonElement what)
    {
        var profile = (await Helper()).Profile;
        bool On(string name) => what.TryGetProperty(name, out var v) && v.GetBoolean();
        if (On("passwords"))
        {
            await profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.PasswordAutosave);
            Passwords.Forget(data);
        }
        if (On("forms")) await profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.GeneralAutofill);
        if (On("cookies")) await profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.AllSite);
        if (On("cache")) await profile.ClearBrowsingDataAsync(CoreWebView2BrowsingDataKinds.DiskCache);
    }

    private static readonly int[] DevPorts = [3000, 3001, 3002, 4000, 4200, 4321, 5000, 5173, 5174, 5500, 6006, 8000, 8080, 8081, 8888, 9000];

    /// <summary>Web servers running on this computer, on the ports dev servers usually take.</summary>
    private async Task<object> DevServers()
    {
        var found = await Task.WhenAll(DevPorts.Select(async port =>
        {
            try
            {
                using var socket = new TcpClient();
                using var soon = new CancellationTokenSource(250);
                await socket.ConnectAsync("127.0.0.1", port, soon.Token);
                var html = await http.GetStringAsync($"http://localhost:{port}/");
                var title = TitleTag().Match(html).Groups[1].Value.Trim();
                return new { port, title = System.Net.WebUtility.HtmlDecode(title)[..Math.Min(80, System.Net.WebUtility.HtmlDecode(title).Length)], url = $"http://localhost:{port}/" };
            }
            catch (Exception)
            {
                return null;
            }
        }));
        return found.Where(f => f is not null);
    }

    [GeneratedRegex("<title[^>]*>([^<]*)</title>", RegexOptions.IgnoreCase)]
    private static partial Regex TitleTag();

    /// <summary>
    /// Development check, not in released builds: DEVSTAR_TEST names a script to run in the
    /// interface; its result and a picture of the window go next to it, then the app closes.
    /// </summary>
    [Conditional("DEBUG")]
    private void SelfTest(CoreWebView2 web)
    {
        if (Environment.GetEnvironmentVariable("DEVSTAR_TEST") is not { } file || Number != 1 || Browser.Private && Browser.Main.Windows.Count > 0) return;
        web.NavigationCompleted += async (_, _) =>
        {
            await Task.Delay(2500);
            TopMost = true;
            Activate();
            var ask = JsonSerializer.Serialize(new { expression = await File.ReadAllTextAsync(file), awaitPromise = true, returnByValue = true });
            var answer = await web.CallDevToolsProtocolMethodAsync("Runtime.evaluate", ask);
            // Which window takes the mouse at places the script named (window.points, in the interface's pixels).
            var points = JsonDocument.Parse(await web.ExecuteScriptAsync("window.points ?? []")).RootElement.EnumerateArray().ToList();
            if (points.Count > 0) TopMost = true;
            var hits = "";
            foreach (var p in points)
            {
                var at = PointToScreen(new Point(p[0].GetInt32(), p[1].GetInt32()));
                var hit = WindowFromPoint(((long)at.Y << 32) | (uint)at.X);
                hits += $"{p}: {(IsChild(ui.Handle, hit) ? "interface" : hit == ui.Handle ? "holder" : IsChild(Handle, hit) ? "page" : "other")}\n";
            }
            if (points.Count > 0) await File.WriteAllTextAsync(file + ".hits.txt", hits);
            await File.WriteAllTextAsync(file + ".out.json", answer);
            // Only this window, also when another one is in front.
            using (var bmp = new Bitmap(Width, Height))
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    var to = g.GetHdc();
                    PrintWindow(Handle, to, 2 /* PW_RENDERFULLCONTENT */);
                    g.ReleaseHdc(to);
                }
                bmp.Save(file + ".png");
            }
            foreach (var w in Browser.Windows.Concat(Browser.Everyone).Where(w => w != this).ToList()) w.Close();
            await Task.Delay(1500);
            Close();
        };
    }

#if DEBUG
    /// <summary>For the development check: runs a script in another window, or takes its picture.</summary>
    private async Task<object?> TestOther(JsonElement a)
    {
        if (Environment.GetEnvironmentVariable("DEVSTAR_TEST") is null) return null;
        var all = Browser.Main.Windows.Concat(Browser.Main.Everyone).Where(w => w.ready).OrderBy(w => w.Browser.Private).ThenBy(w => w.Number).ToList();
        if (a.GetArrayLength() == 0) return all.Select(w => new { w.Number, w.Browser.Private, w.Text, pages = w.pages.Count, state = w.WindowState.ToString(), bounds = w.Bounds.ToString() });
        var window = all[a[0].GetInt32()];
        if (a[1].GetString() == "close") { window.Close(); return null; }
        if (a[1].GetString() == "receive") return MoveTab(a[2].GetInt32(), a[3], false, window);
        if (a[1].GetString() == "picture")
        {
            using var bmp = new Bitmap(window.Width, window.Height);
            using (var g = Graphics.FromImage(bmp))
            {
                var to = g.GetHdc();
                PrintWindow(window.Handle, to, 2);
                g.ReleaseHdc(to);
            }
            bmp.Save(Environment.GetEnvironmentVariable("DEVSTAR_TEST") + "." + a[2].GetString() + ".png");
            return null;
        }
        var ask = JsonSerializer.Serialize(new { expression = a[1].GetString(), awaitPromise = true, returnByValue = true });
        return JsonDocument.Parse(await window.uiController!.CoreWebView2.CallDevToolsProtocolMethodAsync("Runtime.evaluate", ask)).RootElement.Clone();
    }
#endif

    [LibraryImport("user32.dll", EntryPoint = "PostMessageW")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool PostMessage(nint hwnd, uint msg, nint w, nint l);
    [LibraryImport("user32.dll")]
    private static partial short GetAsyncKeyState(int key);
    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool ReleaseCapture();
    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool IsZoomed(nint hwnd);
    [LibraryImport("user32.dll")]
    private static partial int GetSystemMetricsForDpi(int index, uint dpi);
    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool PrintWindow(nint hwnd, nint to, uint flags);
    [LibraryImport("user32.dll")]
    private static partial nint WindowFromPoint(long at);
    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool IsChild(nint parent, nint child);
    [LibraryImport("user32.dll")]
    private static partial int SetWindowRgn(nint hwnd, nint region, [MarshalAs(UnmanagedType.Bool)] bool redraw);
    [LibraryImport("gdi32.dll")]
    private static partial nint CreateRectRgn(int l, int t, int r, int b);
    [LibraryImport("gdi32.dll")]
    private static partial nint CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);
    [LibraryImport("gdi32.dll")]
    private static partial int CombineRgn(nint to, nint a, nint b, int mode);
    [LibraryImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool DeleteObject(nint o);
    [LibraryImport("dwmapi.dll")]
    private static partial int DwmSetWindowAttribute(nint hwnd, int attribute, ref int value, int size);
}
