using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace DevStar;

/// <summary>
/// One web page: a tab, a peek or a site in the side panel. It sits under the interface,
/// which leaves a hole where the page shows. Pages get no way to talk to the app.
/// </summary>
internal sealed class PageView : IDisposable
{
    private readonly Panel panel = new() { Visible = false };
    private BrowserWindow window;
    private readonly Queue<Action> waiting = new();
    private CoreWebView2Controller? controller;
    private bool finding;
    /// <summary>The last page did not load; a try of the engine's own is under way; the user asked for a reload.</summary>
    private bool failed, retrying, asked;
    /// <summary>The address of the page shown or on its way, for ad blocking.</summary>
    private Uri? address;
    private int blocked;
    private bool counting;
    private int downloading;
    private bool filtering;
    /// <summary>A peek: Escape closes it.</summary>
    private bool peek;
    private double zoom = 1;
    private readonly List<CoreWebView2Frame> frames = [];
    /// <summary>The right-click menu on screen: the page waits for what was chosen.</summary>
    private (CoreWebView2ContextMenuRequestedEventArgs Ask, CoreWebView2Deferral Wait)? menu;
    private readonly Dictionary<int, (CoreWebView2PermissionRequestedEventArgs Ask, CoreWebView2Deferral Wait)> questions = [];
    private static int nextQuestion = 1;
    private Rectangle bounds;
    private bool visible;
    private bool gone;

    public int Id { get; private set; }
    /// <summary>Has downloads that need it; after it is closed too.</summary>
    public bool Downloading => downloading > 0;
    /// <summary>Shows a page of an extension, which is not on the web.</summary>
    private bool extension;
    private CoreWebView2 Web => controller!.CoreWebView2;
    public CoreWebView2? Core => controller?.CoreWebView2;

    public PageView(BrowserWindow window, int id)
    {
        this.window = window;
        Id = id;
        window.Controls.Add(panel);
        panel.SendToBack();
    }

    public async Task Start(CoreWebView2Environment env)
    {
        var options = env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "Default";
        options.IsInPrivateModeEnabled = window.Browser.Private;
        var made = await env.CreateCoreWebView2ControllerAsync(panel.Handle, options);
        if (gone)
        {
            made.Close();
            return;
        }
        controller = made;
        var web = Web;
        var s = web.Settings;
        s.IsWebMessageEnabled = false;
        s.AreHostObjectsAllowed = false;
        s.IsStatusBarEnabled = false;
        s.IsBuiltInErrorPageEnabled = false;
        // Dev Star Office, served by the app (Office.cs).
        Office.Attach(web);

        Web.NavigationStarting += (_, e) =>
        {
            if (gone) return;
            if (!IsWeb(e.Uri) && e.Uri != "about:blank" && !(extension && IsExtension(e.Uri)))
            {
                e.Cancel = true;
                return;
            }
            // An app window shows only its app; a link out of it opens in a browser window.
            if (window.IsApp && !Office.Is(e.Uri) && e.Uri != "about:blank")
            {
                e.Cancel = true;
                window.Browse(e.Uri);
                return;
            }
            // HTTPS only; this computer stays on http.
            if (window.Settings.HttpsOnly && e.Uri.StartsWith("http:") && new Uri(e.Uri) is { IsLoopback: false } u && !u.Host.EndsWith(".localhost"))
            {
                e.Cancel = true;
                var safe = new UriBuilder(u) { Scheme = "https", Port = u.IsDefaultPort ? -1 : u.Port }.Uri.AbsoluteUri;
                window.Browser.Later(() => { if (!gone) Web.Navigate(safe); });
                return;
            }
            address = new Uri(e.Uri);
            CloseMenu();
            Withdraw();
            if (blocked > 0)
            {
                blocked = 0;
                window.Emit("blocked", Id, 0);
            }
            // The engine tries a failed page again by itself. The message stays until that works.
            retrying = failed && !asked && !e.IsUserInitiated && e.NavigationKind == CoreWebView2NavigationKind.Reload;
            asked = false;
            if (!retrying) Send("did-start-loading");
        };
        Web.SourceChanged += (_, e) => Send("source", new { newDocument = e.IsNewDocument });
        Web.ContentLoading += (_, e) =>
        {
            if (gone) return;
            finding = false;
            if (e.IsErrorPage) return;
            if (retrying) Send("did-start-loading");
            retrying = false;
            Send("did-navigate");
        };
        Web.DOMContentLoaded += (_, _) => Send("dom-ready");
        Web.NavigationCompleted += (_, e) =>
        {
            if (retrying || gone) return;
            // A new navigation replaced this one, or it became a download.
            var stopped = e.WebErrorStatus is CoreWebView2WebErrorStatus.OperationCanceled or CoreWebView2WebErrorStatus.ConnectionAborted;
            // A page with a status like 404 has content of its own to show.
            failed = !e.IsSuccess && e.HttpStatusCode == 0 && !stopped;
            // The navigation may have become a download: the page before it is still there.
            if (!e.IsSuccess && Uri.TryCreate(Web.Source, UriKind.Absolute, out var still)) address = still;
            if (failed) Send("did-fail-load", new { errorCode = -1, errorDescription = Words(e.WebErrorStatus), validatedURL = Web.Source, isMainFrame = true });
            Send("did-stop-loading");
            // The engine tells of a favicon only when it changes: a page of the same site keeps it.
            SendFavicon();
        };
        Web.HistoryChanged += (_, _) => Send("state");
        web.ContainsFullScreenElementChanged += (_, _) =>
        {
            if (!gone && (visible || !web.ContainsFullScreenElement)) window.FullScreen(this, web.ContainsFullScreenElement);
        };
        web.DocumentTitleChanged += (_, _) => Send("page-title-updated", new { title = web.DocumentTitle });
        web.FaviconChanged += (_, _) => SendFavicon();
        web.StatusBarTextChanged += (_, _) => Send("update-target-url", new { url = web.StatusBarText });
        web.IsDocumentPlayingAudioChanged += (_, _) => Send(web.IsDocumentPlayingAudio ? "media-started-playing" : "media-paused");
        Web.ProcessFailed += (_, e) =>
        {
            if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.BrowserProcessExited) Send("render-process-gone");
        };
        Web.WindowCloseRequested += (_, _) => Send("close");
        Web.NewWindowRequested += NewWindow;
        Web.WebResourceRequested += Request;
        Web.ContextMenuRequested += Menu;
        _ = PickFiles();
        Web.PermissionRequested += Ask;
        Web.DownloadStarting += (_, e) =>
        {
            downloading++;
            window.Browser.Downloads.Track(e, window, () =>
            {
                downloading--;
                if (gone && downloading == 0) window.Browser.Later(() => End(made));
            });
        };
        Web.FrameCreated += (_, e) =>
        {
            var frame = e.Frame;
            frames.Add(frame);
            frame.Destroyed += (_, _) => frames.Remove(frame);
        };
        Web.Find.MatchCountChanged += (_, _) => Found();
        Web.Find.ActiveMatchIndexChanged += (_, _) => Found();
        controller.GotFocus += (_, _) => Send("focus");
        controller.AcceleratorKeyPressed += (_, e) => 
        {
            if (peek && !Web.ContainsFullScreenElement && e.VirtualKey == 27 && e.KeyEventKind == CoreWebView2KeyEventKind.KeyDown)
            {
                e.Handled = true;
                window.Emit("command", new { type = "escape" });
            }
            else e.Handled = window.PageKey(e);
        };
        // Ctrl+wheel: the interface zooms, so the zoom is the site's, as with the keys.
        controller.ZoomFactorChanged += (_, _) =>
        {
            var now = controller.ZoomFactor;
            if (Math.Abs(now - zoom) < 0.005) return;
            controller.ZoomFactor = zoom;
            window.Emit("command", new { type = now > zoom ? "zoomIn" : "zoomOut" });
        };
        SettingsChanged();
        if (!window.Settings.Spellcheck) await Web.AddScriptToExecuteOnDocumentCreatedAsync("addEventListener('DOMContentLoaded', () => document.documentElement.hasAttribute('spellcheck') || (document.documentElement.spellcheck = false))");
        SetScheme(window.Scheme);
        Apply();
        while (waiting.TryDequeue(out var act)) act();
        Send("ready");
    }

    /// <summary>
    /// Links for a new window become tabs. Windows a page opens with a size (sign-ins) stay
    /// real windows linked to the page, which is how they report back; only after a click.
    /// </summary>
    private void NewWindow(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        if (window.IsApp)
        {
            e.Handled = true;
            if (IsWeb(e.Uri) && !Office.Is(e.Uri)) window.Browse(e.Uri);
            return;
        }
        if (e.WindowFeatures.HasSize && e.IsUserInitiated) return;
        e.Handled = true;
        if ((!e.IsUserInitiated && window.Settings.BlockPopups) || !IsWeb(e.Uri)) return;
        var keys = Control.ModifierKeys;
        var how = keys.HasFlag(Keys.Shift) && !keys.HasFlag(Keys.Control) ? "peek" : keys.HasFlag(Keys.Control) || Control.MouseButtons.HasFlag(MouseButtons.Middle) ? "background" : "foreground";
        window.Emit("openTab", e.Uri, how);
    }

    /* ---------------- Ads, Do Not Track ---------------- */

    public void SettingsChanged()
    {
        if (controller is null) return;
        Web.Settings.IsPasswordAutosaveEnabled = window.Settings.SavePasswords && !window.Browser.Private;
        Web.Settings.IsGeneralAutofillEnabled = window.Settings.AutofillForms && !window.Browser.Private;
        var want = window.Settings.AdBlock || window.Settings.DoNotTrack;
        if (want == filtering) return;
        filtering = want;
        if (want) Web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        else Web.RemoveWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
    }

    private void Request(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        if (Office.Serve(e, window, address?.Host == Office.Host)) return;
        var s = window.Settings;
        if (s.DoNotTrack)
        {
            e.Request.Headers.SetHeader("DNT", "1");
            e.Request.Headers.SetHeader("Sec-GPC", "1");
        }
        var url = e.Request.Uri;
        // Nothing of the office is an ad.
        if (!s.AdBlock || address is null || !IsWeb(url) || address.Host == Office.Host) return;
        // The page itself is never an ad, also after a redirect.
        if (e.ResourceContext == CoreWebView2WebResourceContext.Document && IsMainPage(e.Request, url)) return;
        var host = address.Host.StartsWith("www.") ? address.Host[4..] : address.Host;
        foreach (var site in s.AdBlockAllow) if (AdFilter.Within(host, site)) return;
        if (!window.Ads.Blocks(url, address, e.ResourceContext)) return;
        e.Response = window.Env.CreateWebResourceResponse(null, 403, "Blocked", "");
        blocked++;
        if (counting) return;
        counting = true;
        window.Browser.Later(async () =>
        {
            await Task.Delay(300);
            counting = false;
            if (!gone) window.Emit("blocked", Id, blocked);
        });
    }

    private bool IsMainPage(CoreWebView2WebResourceRequest request, string url)
    {
        if (request.Headers.Contains("Sec-Fetch-Dest")) return request.Headers.GetHeader("Sec-Fetch-Dest") == "document";
        return Uri.TryCreate(url, UriKind.Absolute, out var u) && u == address;
    }

    /* ---------------- Permissions ---------------- */

    private void Ask(object? sender, CoreWebView2PermissionRequestedEventArgs e)
    {
        // Dev Star Office is part of the app: fonts for its documents, files it saves back to, pasting, saving many files at once.
        if (Office.Is(e.Uri) && e.PermissionKind is CoreWebView2PermissionKind.LocalFonts or CoreWebView2PermissionKind.FileReadWrite or CoreWebView2PermissionKind.ClipboardRead or CoreWebView2PermissionKind.MultipleAutomaticDownloads)
        {
            e.State = CoreWebView2PermissionState.Allow;
            e.Handled = true;
            return;
        }
        var kind = e.PermissionKind switch
        {
            CoreWebView2PermissionKind.Camera => "camera",
            CoreWebView2PermissionKind.Microphone => "microphone",
            CoreWebView2PermissionKind.Geolocation => "location",
            CoreWebView2PermissionKind.Notifications => "notifications",
            _ => null
        };
        // The rarer ones (reading the clipboard, files a site edits…): WebView2 asks.
        if (kind is null || !Uri.TryCreate(e.Uri, UriKind.Absolute, out var u)) return;
        e.Handled = true;
        e.SavesInProfile = false;
        var id = nextQuestion++;
        questions[id] = (e, e.GetDeferral());
        window.Emit("permission", new { id, pageId = Id, origin = u.GetLeftPart(UriPartial.Authority), kind });
    }

    /// <summary>The answer to a question, if it is this page's.</summary>
    public bool Permit(int id, bool allow, bool remember)
    {
        if (!questions.Remove(id, out var q)) return false;
        q.Ask.SavesInProfile = remember;
        q.Ask.State = allow ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        q.Wait.Complete();
        return true;
    }

    /// <summary>A page that leaves takes its questions with it.</summary>
    private void Withdraw()
    {
        foreach (var id in questions.Keys.ToList())
        {
            Permit(id, false, false);
            window.Emit("permission", new { id, pageId = Id, origin = "", kind = "" });
        }
    }

    /* ---------------- Choosing files ---------------- */

    /// <summary>A page's file input opens Dev Star's own file dialog, not Windows' one.</summary>
    private async Task PickFiles()
    {
        try
        {
            Web.GetDevToolsProtocolEventReceiver("Page.fileChooserOpened").DevToolsProtocolEventReceived += ChooseFiles;
            await Web.CallDevToolsProtocolMethodAsync("Page.enable", "{}");
            await Web.CallDevToolsProtocolMethodAsync("Page.setInterceptFileChooserDialog", """{"enabled":true}""");
        }
        catch (Exception e) when (e is System.Runtime.InteropServices.COMException or InvalidOperationException or ObjectDisposedException)
        {
            // Windows' own dialog, then.
        }
    }

    private async void ChooseFiles(object? sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.ParameterObjectAsJson);
            var p = doc.RootElement;
            if (!p.TryGetProperty("backendNodeId", out var node)) return;
            var backendNodeId = node.GetInt32();
            var multiple = p.TryGetProperty("mode", out var mode) && mode.GetString() == "selectMultiple";
            // What the input takes: accept="image/*,.pdf", and whether it wants a folder.
            var accept = "";
            var folder = false;
            using (var found = JsonDocument.Parse(await Web.CallDevToolsProtocolMethodAsync("DOM.resolveNode", JsonSerializer.Serialize(new { backendNodeId }))))
            {
                var objectId = found.RootElement.GetProperty("object").GetProperty("objectId").GetString();
                using var said = JsonDocument.Parse(await Web.CallDevToolsProtocolMethodAsync("Runtime.callFunctionOn", JsonSerializer.Serialize(new { objectId, functionDeclaration = "function () { return { accept: this.accept || '', folder: !!this.webkitdirectory } }", returnByValue = true })));
                var v = said.RootElement.GetProperty("result").GetProperty("value");
                accept = v.GetProperty("accept").GetString() ?? "";
                folder = v.GetProperty("folder").GetBoolean();
                await Web.CallDevToolsProtocolMethodAsync("Runtime.releaseObject", JsonSerializer.Serialize(new { objectId }));
            }
            var site = address is { } u && IsWeb(u.AbsoluteUri) ? u.Host : "";
            var files = await window.Pick(new { kind = folder ? "folder" : "open", multiple, accept, site, title = folder ? "Choose a folder to upload" : multiple ? "Choose files" : "Choose a file" });
            if (gone || files is not { Length: > 0 }) return;
            files = [.. files.Where(f => folder ? Directory.Exists(f) : File.Exists(f))];
            if (files.Length == 0) return;
            await Web.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles", JsonSerializer.Serialize(new { files = multiple || folder ? files : files[..1], backendNodeId }));
        }
        catch (Exception x) when (x is System.Runtime.InteropServices.COMException or InvalidOperationException or ObjectDisposedException or JsonException or KeyNotFoundException or ArgumentException)
        {
            // The page went, or the input with it.
        }
    }

    /* ---------------- Right-click menu ---------------- */

    private static IEnumerable<CoreWebView2ContextMenuItem> Items(IEnumerable<CoreWebView2ContextMenuItem> list) =>
        list.SelectMany(i => i.Kind == CoreWebView2ContextMenuItemKind.Submenu ? Items(i.Children).Prepend(i) : [i]);

    private void Menu(object? sender, CoreWebView2ContextMenuRequestedEventArgs e)
    {
        CloseMenu();
        e.Handled = true;
        menu = (e, e.GetDeferral());
        var t = e.ContextMenuTarget;
        // The right-click selected the word that is marked as wrong.
        var wrong = t.IsEditable && t.HasSelection && Items(e.MenuItems).Any(i => i.Name == "spellcheck") ? t.SelectionText.Trim() : "";
        var scale = controller!.RasterizationScale;
        window.Emit("menu", new
        {
            pageId = Id,
            x = e.Location.X / scale,
            y = e.Location.Y / scale,
            linkURL = t.HasLinkUri ? t.LinkUri : "",
            linkText = t.HasLinkText ? t.LinkText : "",
            srcURL = Source(t),
            mediaType = t.Kind switch { CoreWebView2ContextMenuTargetKind.Image => "image", CoreWebView2ContextMenuTargetKind.Audio => "audio", CoreWebView2ContextMenuTargetKind.Video => "video", _ => "none" },
            selectionText = t.HasSelection ? t.SelectionText : "",
            isEditable = t.IsEditable,
            misspelledWord = wrong,
            suggestions = wrong.Length > 0 ? Spelling.Suggest(wrong) : [],
            can = Items(e.MenuItems).Where(i => i.IsEnabled).Select(i => i.Name)
        });
        // Arrow keys and Escape go to the menu, and a click in the page closes it.
        window.FocusInterface();
    }

    /// <summary>The address of the image or video. HasSourceUri says no for images that have one, and asking in vain throws.</summary>
    private static string Source(CoreWebView2ContextMenuTarget t)
    {
        if (t.Kind is CoreWebView2ContextMenuTargetKind.Page or CoreWebView2ContextMenuTargetKind.SelectedText) return "";
        try
        {
            return t.SourceUri ?? "";
        }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            return "";
        }
    }

    private void CloseMenu()
    {
        if (menu is not { } m) return;
        menu = null;
        m.Wait.Complete();
    }

    /// <summary>Runs an item of the page's own menu.</summary>
    private bool Choose(string name)
    {
        if (menu is not { } m) return false;
        var item = Items(m.Ask.MenuItems).FirstOrDefault(i => i.Name == name && i.IsEnabled);
        if (item is not null) m.Ask.SelectedCommandId = item.CommandId;
        CloseMenu();
        return item is not null;
    }

    private bool watching;

    /// <summary>From now on the interface hears of the page's fetch and XHR calls.</summary>
    private void Watch()
    {
        if (watching) return;
        watching = true;
        foreach (var name in new[] { "requestWillBeSent", "responseReceived", "loadingFinished", "loadingFailed" })
            Web.GetDevToolsProtocolEventReceiver("Network." + name).DevToolsProtocolEventReceived += (_, e) =>
            {
                using var doc = JsonDocument.Parse(e.ParameterObjectAsJson);
                // Only the first and the last tell what kind of request it is; the interface knows the rest by id.
                if (doc.RootElement.TryGetProperty("type", out var type) && type.GetString() is not ("XHR" or "Fetch")) return;
                window.Emit("net", Id, name, doc.RootElement.Clone());
            };
    }

    /// <summary>Runs a script in every frame and gives the results that are there.</summary>
    private async Task<List<JsonElement>> RunAll(string code)
    {
        var all = new List<JsonElement>();
        if (await Run(code) is JsonElement main) all.Add(main);
        foreach (var frame in frames.ToList())
        {
            try
            {
                if (frame.IsDestroyed() == 0) all.Add(JsonDocument.Parse(await frame.ExecuteScriptAsync(code)).RootElement);
            }
            catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException or JsonException)
            {
                // The frame went away.
            }
        }
        return all;
    }

    /// <summary>Does it now, or once the page exists.</summary>
    private void When(Action act)
    {
        if (controller is null) waiting.Enqueue(act);
        else act();
    }

    private void Apply()
    {
        panel.Bounds = bounds;
        panel.Visible = visible;
        if (controller is null) return;
        if (!bounds.IsEmpty) controller.Bounds = new Rectangle(Point.Empty, bounds.Size);
        controller.IsVisible = visible;
    }

    public void Place(Rectangle r, bool show)
    {
        if (r == bounds && show == visible) return;
        if (show) bounds = r;
        visible = show;
        Apply();
    }

    public void ToFront() => panel.BringToFront();

    public void LeaveFullScreen() => _ = controller?.CoreWebView2.ExecuteScriptAsync("document.exitFullscreen()");

    public void SetScheme(CoreWebView2PreferredColorScheme scheme)
    {
        if (controller is not null) Web.Profile.PreferredColorScheme = scheme;
    }

    public void Moved() => controller?.NotifyParentWindowPositionChanged();

    public async Task<object?> Do(string what, JsonElement a)
    {
        switch (what)
        {
            case "load":
                var url = a[0].GetString()!;
                extension = IsExtension(url);
                if (!IsWeb(url) && url != "about:blank" && !extension) throw new ArgumentException("Only web pages open in a tab.");
                When(() => Web.Navigate(url));
                return null;
            case "back": When(() => Web.GoBack()); return null;
            case "forward": When(() => Web.GoForward()); return null;
            case "reload": When(() => { asked = true; Web.Reload(); }); return null;
            case "stop": When(() => Web.Stop()); return null;
            case "focus": When(() => { if (visible) controller!.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); }); return null;
            case "zoom": zoom = Math.Clamp(a[0].GetDouble(), 0.25, 5); When(() => controller!.ZoomFactor = zoom); return null;
            case "peek": peek = a[0].GetBoolean(); return null;
            case "mute": var mute = a[0].GetBoolean(); When(() => { Web.IsMuted = mute; Send("state"); }); return null;
        }
        if (controller is null) throw new InvalidOperationException("The page is not ready.");
        switch (what)
        {
            case "run": return await Run(a[0].GetString()!);
            case "runAll": return await RunAll(a[0].GetString()!);
            case "choose": return Choose(a[0].GetString()!);
            case "watch": Watch(); return null;
            case "menuClosed": CloseMenu(); return null;
            case "find": await Find(a[0].GetString()!, a[1].GetBoolean(), a[2].GetBoolean(), a[3].GetBoolean()); return null;
            case "stopFind": if (finding) Web.Find.Stop(); finding = false; return null;
            case "devtools": Web.OpenDevToolsWindow(); return null;
            case "capture": return await Capture(a[0].GetInt32());
            case "print": Web.ShowPrintUI(CoreWebView2PrintDialogKind.Browser); return null;
            default: throw new ArgumentException("Unknown: " + what);
        }
    }

    /// <summary>Runs a script and waits for its promise, which ExecuteScriptAsync does not.</summary>
    private async Task<object?> Run(string code)
    {
        var ask = JsonSerializer.Serialize(new { expression = code, awaitPromise = true, returnByValue = true, userGesture = true });
        using var answer = JsonDocument.Parse(await Web.CallDevToolsProtocolMethodAsync("Runtime.evaluate", ask));
        if (answer.RootElement.TryGetProperty("exceptionDetails", out var x))
            throw new InvalidOperationException(x.TryGetProperty("exception", out var ex) && ex.TryGetProperty("description", out var d) ? d.GetString() : "The script failed.");
        return answer.RootElement.GetProperty("result").TryGetProperty("value", out var v) ? v.Clone() : null;
    }

    private async Task Find(string text, bool forward, bool next, bool matchCase)
    {
        if (next && finding)
        {
            if (forward) Web.Find.FindNext();
            else Web.Find.FindPrevious();
            return;
        }
        if (finding) Web.Find.Stop();
        var options = window.Env.CreateFindOptions();
        options.FindTerm = text;
        options.IsCaseSensitive = matchCase;
        options.ShouldHighlightAllMatches = true;
        options.SuppressDefaultFindDialog = true;
        finding = true;
        await Web.Find.StartAsync(options);
        Found();
    }

    private void Found()
    {
        if (finding) Send("found-in-page", new { result = new { matches = Math.Max(0, Web.Find.MatchCount), activeMatchOrdinal = Math.Max(0, Web.Find.ActiveMatchIndex) } });
    }

    /// <summary>A picture of the page, at most `width` wide.</summary>
    private async Task<string?> Capture(int width)
    {
        if (!visible) return null;
        using var raw = new MemoryStream();
        await Web.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg, raw);
        if (width <= 0) return "data:image/jpeg;base64," + Convert.ToBase64String(raw.ToArray());
        using var full = Image.FromStream(raw);
        var scale = Math.Min(1, (double)width / full.Width);
        using var small = new Bitmap(Math.Max(1, (int)(full.Width * scale)), Math.Max(1, (int)(full.Height * scale)));
        using (var g = Graphics.FromImage(small))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(full, 0, 0, small.Width, small.Height);
        }
        using var jpeg = new MemoryStream();
        small.Save(jpeg, ImageFormat.Jpeg);
        return "data:image/jpeg;base64," + Convert.ToBase64String(jpeg.ToArray());
    }

    private void Send(string name, object? detail = null)
    {
        if (gone || controller is null) return;
        window.Emit("page", Id, name, detail, new { url = Web.Source, title = Web.DocumentTitle, back = Web.CanGoBack, forward = Web.CanGoForward, audible = Web.IsDocumentPlayingAudio, muted = Web.IsMuted });
    }

    public static bool IsWeb(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme is "http" or "https";

    private static bool IsExtension(string? url) => url?.StartsWith("chrome-extension://") == true;

    private static string Words(CoreWebView2WebErrorStatus e) => e switch
    {
        CoreWebView2WebErrorStatus.HostNameNotResolved => "There is no site at this address",
        CoreWebView2WebErrorStatus.CannotConnect or CoreWebView2WebErrorStatus.ServerUnreachable => "The site refused to connect",
        CoreWebView2WebErrorStatus.Timeout => "The site took too long to answer",
        CoreWebView2WebErrorStatus.Disconnected => "There is no internet connection",
        CoreWebView2WebErrorStatus.ConnectionReset => "The connection was cut off",
        CoreWebView2WebErrorStatus.CertificateCommonNameIsIncorrect or CoreWebView2WebErrorStatus.CertificateExpired or CoreWebView2WebErrorStatus.CertificateRevoked or CoreWebView2WebErrorStatus.CertificateIsInvalid or CoreWebView2WebErrorStatus.ClientCertificateContainsErrors => "The site's certificate is not valid",
        _ => "The site could not be reached"
    };

    /// <summary>Puts the page, as it is, in another window. It shows once that window's interface knows it (Adopted).</summary>
    public void MoveTo(BrowserWindow to)
    {
        Withdraw();
        CloseMenu();
        Place(Rectangle.Empty, false);
        Id = 0;
        window.Controls.Remove(panel);
        window = to;
        to.Controls.Add(panel);
        panel.SendToBack();
        controller?.NotifyParentWindowPositionChanged();
    }

    void SendFavicon() => Send("page-favicon-updated", new { favicons = IsWeb(Web.FaviconUri) || Web.FaviconUri.StartsWith("data:image/") ? new[] { Web.FaviconUri } : [] });

    public void Adopted(int id)
    {
        Id = id;
        SetScheme(window.Scheme);
        Send("ready");
        Send("dom-ready");
        Send("page-title-updated", new { title = Web.DocumentTitle });
        SendFavicon();
        Send("state");
        if (Web.IsDocumentPlayingAudio) Send("media-started-playing");
    }

    public void Dispose()
    {
        Withdraw();
        CloseMenu();
        gone = true;
        var last = controller;
        controller = null;
        if (last is not null && downloading > 0)
        {
            // Its downloads go on; the page itself stops.
            window.Leaving.Add(this);
            panel.Visible = false;
            last.IsVisible = false;
            last.CoreWebView2.Navigate("about:blank");
        }
        else End(last);
    }

    private void End(CoreWebView2Controller? last)
    {
        last?.Close();
        window.Leaving.Remove(this);
        window.Controls.Remove(panel);
        panel.Dispose();
    }
}
