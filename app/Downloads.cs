using System.Diagnostics;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace DevStar;

/// <summary>
/// The downloads under way. The interface keeps the list and shows it; here they are
/// saved where the settings say, and paused, resumed or cancelled.
/// </summary>
internal sealed class Downloads(Browser browser)
{
    private readonly Dictionary<int, CoreWebView2DownloadOperation> running = [];
    /// <summary>File names given out already, whose files may not exist yet.</summary>
    private readonly HashSet<string> taken = new(StringComparer.OrdinalIgnoreCase);
    private int nextId = 1;

    public int Running => running.Count;

    /// <summary>A page starts a download. `ended` is called when it is over, however it went.</summary>
    public void Track(CoreWebView2DownloadStartingEventArgs e, BrowserWindow window, Action? ended = null)
    {
        // Not WebView2's own list: the interface has one.
        e.Handled = true;
        var name = Path.GetFileName(e.ResultFilePath);
        var settings = browser.Settings;
        if (!settings.AskWhereToSave)
        {
            var folder = settings.DownloadFolder is { Length: > 0 } f && Directory.Exists(f) ? f : DefaultFolder;
            e.ResultFilePath = Free(folder, name);
            Follow(e.DownloadOperation, e.ResultFilePath, window, ended);
            return;
        }
        var wait = e.GetDeferral();
        // Dev Star's own Save as, in the window the download comes from.
        window.BeginInvoke(async () =>
        {
            var folder = settings.DownloadFolder is { Length: > 0 } f && Directory.Exists(f) ? f : DefaultFolder;
            var path = (await window.Pick(new { kind = "save", name, start = folder, title = "Save as" }))?.FirstOrDefault();
            if (path is not null)
            {
                e.ResultFilePath = path;
                Follow(e.DownloadOperation, path, window, ended);
            }
            else
            {
                e.Cancel = true;
                ended?.Invoke();
            }
            wait.Complete();
        });
    }

    public static string DefaultFolder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");

    /// <summary>"report.pdf", then "report (1).pdf"…</summary>
    private string Free(string folder, string name)
    {
        if (name.Length == 0) name = "download";
        var path = Path.Combine(folder, name);
        for (var n = 1; File.Exists(path) || !taken.Add(path); n++) path = Path.Combine(folder, $"{Path.GetFileNameWithoutExtension(name)} ({n}){Path.GetExtension(name)}");
        return path;
    }

    private void Follow(CoreWebView2DownloadOperation op, string path, BrowserWindow window, Action? ended)
    {
        var id = nextId++;
        running[id] = op;
        long told = 0;
        void Tell(bool now)
        {
            // Progress comes many times a second.
            if (!now && Environment.TickCount64 - told < 250) return;
            told = Environment.TickCount64;
            var state = op.State switch
            {
                CoreWebView2DownloadState.Completed => "completed",
                CoreWebView2DownloadState.InProgress => "progressing",
                _ => op.InterruptReason switch
                {
                    CoreWebView2DownloadInterruptReason.UserPaused => "paused",
                    CoreWebView2DownloadInterruptReason.UserCanceled => "cancelled",
                    _ => "interrupted"
                }
            };
            // The window it began in shows the list.
            foreach (var w in browser.Windows) w.Emit("download", new { id = $"{browser.Run}-{id}", here = w == window, url = op.Uri, path, state, received = op.BytesReceived, total = (long)(op.TotalBytesToReceive ?? 0) });
            if (state is "progressing" or "paused" || (state == "interrupted" && op.CanResume)) return;
            taken.Remove(path);
            if (running.Remove(id)) ended?.Invoke();
        }
        op.BytesReceivedChanged += (_, _) => Tell(false);
        op.StateChanged += (_, _) => Tell(true);
        Tell(true);
    }

    public void Act(string name, string what)
    {
        if (!name.StartsWith(browser.Run + "-") || !int.TryParse(name[(browser.Run.Length + 1)..], out var id) || !running.TryGetValue(id, out var op)) return;
        switch (what)
        {
            case "pause": op.Pause(); break;
            case "resume": if (op.CanResume) op.Resume(); break;
            case "cancel": op.Cancel(); break;
        }
    }

    /// <summary>
    /// Downloads an address even when a page would show it (an image, a PDF): a hidden page
    /// opens it with the site's cookies, and the answer is marked as a file to save.
    /// </summary>
    public async Task Start(string url, string from, BrowserWindow window)
    {
        if (!PageView.IsWeb(url)) throw new ArgumentException("Only web addresses can be downloaded.");
        var page = await browser.Hidden();
        var web = page.CoreWebView2;
        var started = false;
        var over = false;
        void End()
        {
            if (over) return;
            over = true;
            // Not from inside one of its own events.
            browser.Later(page.Close);
        }
        web.DownloadStarting += (_, e) =>
        {
            started = true;
            Track(e, window, End);
        };
        web.GetDevToolsProtocolEventReceiver("Fetch.requestPaused").DevToolsProtocolEventReceived += async (_, e) =>
        {
            using var doc = JsonDocument.Parse(e.ParameterObjectAsJson);
            var p = doc.RootElement;
            var requestId = p.GetProperty("requestId").GetString();
            var status = p.TryGetProperty("responseStatusCode", out var s) ? s.GetInt32() : 0;
            try
            {
                if (status is < 200 or >= 300 || !p.TryGetProperty("responseHeaders", out var given))
                {
                    await web.CallDevToolsProtocolMethodAsync("Fetch.continueRequest", JsonSerializer.Serialize(new { requestId }));
                    return;
                }
                var headers = given.EnumerateArray().Select(h => (Name: h.GetProperty("name").GetString()!, Value: h.GetProperty("value").GetString()!)).ToList();
                var named = headers.Find(h => h.Name.Equals("content-disposition", StringComparison.OrdinalIgnoreCase)).Value ?? "";
                var rest = named.IndexOf(';') is >= 0 and var at ? named[at..] : "";
                var responseHeaders = headers.Where(h => !h.Name.Equals("content-disposition", StringComparison.OrdinalIgnoreCase)).Append(("Content-Disposition", "attachment" + rest)).Select(h => new { name = h.Item1, value = h.Item2 });
                await web.CallDevToolsProtocolMethodAsync("Fetch.continueResponse", JsonSerializer.Serialize(new { requestId, responseCode = status, responseHeaders }));
            }
            catch (Exception x) when (x is InvalidOperationException or System.Runtime.InteropServices.COMException)
            {
                // The page went away meanwhile.
            }
        };
        web.NavigationCompleted += async (_, e) =>
        {
            if (web.Source == "about:blank") return;
            // A download ends the navigation too; its own event may come a moment later.
            await Task.Delay(1500);
            if (started || over) return;
            foreach (var w in browser.Windows) w.Emit("download", new { id = $"{browser.Run}-{nextId}", here = w == window, url, path = "", state = "interrupted", received = 0, total = 0 });
            nextId++;
            End();
        };
        await web.CallDevToolsProtocolMethodAsync("Fetch.enable", JsonSerializer.Serialize(new { patterns = new[] { new { urlPattern = "*", requestStage = "Response" } } }));
        var ask = PageView.IsWeb(from) ? JsonSerializer.Serialize(new { url, referrer = from }) : JsonSerializer.Serialize(new { url });
        await web.CallDevToolsProtocolMethodAsync("Page.navigate", ask);
    }

    /// <summary>Opens a finished download, or shows it in its folder.</summary>
    public static bool Open(string path, bool inFolder)
    {
        if (!Path.IsPathFullyQualified(path)) return false;
        if (inFolder)
        {
            if (File.Exists(path)) Process.Start("explorer.exe", $"/select,\"{path}\"")?.Dispose();
            else if (Directory.Exists(Path.GetDirectoryName(path))) Process.Start("explorer.exe", $"\"{Path.GetDirectoryName(path)}\"")?.Dispose();
            else return false;
            return true;
        }
        if (!File.Exists(path)) return false;
        Process.Start(new ProcessStartInfo(path) { UseShellExecute = true })?.Dispose();
        return true;
    }
}
