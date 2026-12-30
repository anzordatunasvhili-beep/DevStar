using System.Net;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace DevStar;

/// <summary>
/// What a Dev Star is asked to open, from the command line or another start of it. `Office`:
/// Dev Star Office, with `Files` to open in it and the `Part` to show (pdf, sheets, docs).
/// </summary>
internal sealed record Ask(string[] Urls, bool Private, bool NewWindow, bool Office = false, string[]? Files = null, string? Part = null)
{
    /// <summary>Files given without --office (dropped on the program, say) that open in the office all the same.</summary>
    private static readonly string[] Documents = [".pdf", ".docx", ".xlsx", ".csv", ".tsv", ".md", ".pptx"];

    public static Ask From(string[] args)
    {
        var office = args.Contains("--office");
        var part = args.FirstOrDefault(a => a.StartsWith("--office="))?[9..];
        string[] files = [.. args.Where(a => !a.StartsWith('-') && !PageView.IsWeb(a) && File.Exists(a) && ((office || part is not null) ? global::DevStar.Office.Opens(a) : Documents.Contains(Path.GetExtension(a).ToLowerInvariant()))).Select(Path.GetFullPath)];
        return new([.. args.Where(PageView.IsWeb)], args.Contains("--private"), args.Contains("--new-window"), office || part is not null || files.Length > 0, files, part);
    }
}

/// <summary>
/// What a new window starts with. `Restore`: the tabs of last time, if the settings say so.
/// `App`: a window of an app of Dev Star's own ("office"): its one page, without tabs.
/// </summary>
internal sealed record WindowStart(bool Restore = false, string[]? Urls = null, object[]? Tabs = null, string? Session = null, Point? At = null, string? App = null);

/// <summary>
/// What the windows of a profile share: the engine, settings, ad lists and downloads.
/// The private windows have one of their own, whose sign-ins and traces end with the last of them.
/// </summary>
internal sealed class Browser
{
    private readonly Browser? normal;
    private readonly SynchronizationContext ui;
    private Task<CoreWebView2Environment>? starting;
    private int numbers;

    public Browser(DataFolder data, Profiles profiles, Browser? normal = null)
    {
        Data = data;
        Profiles = profiles;
        this.normal = normal;
        ui = SynchronizationContext.Current!;
        Downloads = new Downloads(this);
        vpn = new Vpn(this);
    }

    public DataFolder Data { get; }
    public Profiles Profiles { get; }
    public bool Private => normal is not null;
    /// <summary>The browser of the normal windows: itself, unless private.</summary>
    public Browser Main => normal ?? this;
    /// <summary>The window used last is last.</summary>
    public List<BrowserWindow> Windows { get; } = [];
    public Downloads Downloads { get; }
    /// <summary>Tells the downloads of this run from those of earlier ones.</summary>
    public string Run { get; } = Guid.NewGuid().ToString("N")[..8];
    public int NextNumber() => ++numbers;

    /// <summary>Opens a window; set by the Shell.</summary>
    public Func<WindowStart, bool, BrowserWindow> Open { get; set; } = null!;
    /// <summary>Closes every window, and starts again if asked; set by the Shell.</summary>
    public Action<bool> Quit { get; set; } = null!;

    /* Of the normal browser only. */
    private AppSettings settings = new();
    private readonly AdFilter ads = new();
    private readonly Vpn vpn;
    public Vpn Vpn => Main.vpn;
    public AppSettings Settings => Main.settings;
    public AdFilter Ads => Main.ads;
    public HttpClient Plain { get; } = new(new SocketsHttpHandler { UseCookies = false, AllowAutoRedirect = false, AutomaticDecompression = DecompressionMethods.All }) { Timeout = Timeout.InfiniteTimeSpan };

    public Task<CoreWebView2Environment> Engine() => Main.starting ??= Main.StartEngine();

    private async Task<CoreWebView2Environment> StartEngine()
    {
        settings = ReadSettings(Data.Read("settings.json"));
        if (!Data.Picker) await Task.Run(() => Passwords.ApplyChanges(Data));
        var flags = (settings.HardwareAcceleration ? "" : "--disable-gpu ") + (settings.SmoothScrolling ? "" : "--disable-smooth-scrolling") + await vpn.Start();
        var env = await CoreWebView2Environment.CreateAsync(null, Data.Browser, new CoreWebView2EnvironmentOptions(flags) { AreBrowserExtensionsEnabled = true });
        SetSettings(settings);
        return env;
    }

    private static AppSettings ReadSettings(string? file)
    {
        try
        {
            using var doc = JsonDocument.Parse(file ?? "{}");
            return doc.RootElement.TryGetProperty("prefs", out var p) ? p.Deserialize<AppSettings>(BrowserWindow.Json) ?? new() : new();
        }
        catch (JsonException)
        {
            return new();
        }
    }

    public void SetSettings(AppSettings s)
    {
        if (normal is not null)
        {
            normal.SetSettings(s);
            return;
        }
        settings = s;
        if (s.AdBlock) _ = Task.Run(() => ads.Load(Data.Root, Plain));
        SettingsChanged?.Invoke();
    }
    public event Action? SettingsChanged;

    /// <summary>A page without a window, for work that needs the pages' cookies and storage. Close it after use.</summary>
    public async Task<CoreWebView2Controller> Hidden()
    {
        var env = await Engine();
        var options = env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "Default";
        options.IsInPrivateModeEnabled = Private;
        return await env.CreateCoreWebView2ControllerAsync(-3 /* HWND_MESSAGE */, options);
    }

    private Task<CoreWebView2Controller>? helper;
    /// <summary>One hidden page that stays, for short questions.</summary>
    public async Task<CoreWebView2> Helper() => (await (helper ??= Hidden())).CoreWebView2;

    /// <summary>The last window went. Private sign-ins end when nothing uses them any more.</summary>
    public async void End()
    {
        if (helper is { } h) (await h).Close();
        helper = null;
    }

    /// <summary>Tells every window of this browser.</summary>
    public void Emit(string name, params object?[] args)
    {
        foreach (var w in Windows) w.Emit(name, args);
    }

    /// <summary>The windows of the other kind: the private ones for a normal window, and the other way round.</summary>
    public IEnumerable<BrowserWindow> Everyone => Others?.Invoke() ?? [];
    public Func<IEnumerable<BrowserWindow>>? Others { get; set; }

    /// <summary>Later, on the windows' thread.</summary>
    public void Later(Action act) => ui.Post(_ => act(), null);
}
