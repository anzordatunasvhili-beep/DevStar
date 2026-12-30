using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace DevStar;

/// <summary>New versions, from the releases of the project on GitHub.</summary>
internal static partial class Updates
{
    private const string Latest = "https://api.github.com/repos/anzordatunasvhili-beep/DevStar/releases/latest";
    private static readonly HttpClient http = new() { Timeout = TimeSpan.FromMinutes(15), DefaultRequestHeaders = { { "User-Agent", "DevStar" }, { "Accept", "application/vnd.github+json" } } };
    private static (string Version, string Url, string Sha)? found;
    private static string? file;

    /// <summary>Put here by the setup program; a copy run from a build folder is not updated.</summary>
    public static bool Installed => File.Exists(Path.Combine(AppContext.BaseDirectory, "Uninstall.exe"));
    private static string Current => Application.ProductVersion.Split('+')[0];

    /// <summary>The newer version there is, or null. Throws when GitHub cannot be asked.</summary>
    public static async Task<object?> Check()
    {
        using var answer = await http.GetAsync(Latest);
        // No release yet, or the project is not public.
        if (answer.StatusCode == HttpStatusCode.NotFound) return null;
        answer.EnsureSuccessStatusCode();
        using var doc = JsonDocument.Parse(await answer.Content.ReadAsStringAsync());
        var r = doc.RootElement;
        if (!Version.TryParse(r.GetProperty("tag_name").GetString()?.TrimStart('v'), out var version) || version <= Version.Parse(Current)) return null;
        foreach (var a in r.GetProperty("assets").EnumerateArray())
        {
            if (!Setup().IsMatch(a.GetProperty("name").GetString() ?? "")) continue;
            // Without its checksum the download could not be checked.
            if (!a.TryGetProperty("digest", out var d) || d.GetString() is not { } digest || !digest.StartsWith("sha256:")) return null;
            found = (version.ToString(), a.GetProperty("browser_download_url").GetString()!, digest[7..]);
            return new { version = version.ToString(), notes = r.TryGetProperty("body", out var b) ? b.GetString() ?? "" : "", size = a.GetProperty("size").GetInt64() };
        }
        return null;
    }

    /// <summary>Downloads the version found and checks it; `progress` gets 0 to 1.</summary>
    public static async Task<bool> Get(string version, Action<double> progress)
    {
        if (found is not { } f || f.Version != version || !f.Url.StartsWith("https://github.com/")) return false;
        var folder = Path.Combine(Path.GetTempPath(), "DevStar-update");
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, $"DevStar-Setup-{version}.exe");
        using (var answer = await http.GetAsync(f.Url, HttpCompletionOption.ResponseHeadersRead))
        {
            answer.EnsureSuccessStatusCode();
            var size = answer.Content.Headers.ContentLength ?? 0;
            await using var from = await answer.Content.ReadAsStreamAsync();
            await using var to = File.Create(path);
            var buffer = new byte[128 * 1024];
            long done = 0, told = 0;
            for (int n; (n = await from.ReadAsync(buffer)) > 0;)
            {
                await to.WriteAsync(buffer.AsMemory(0, n));
                done += n;
                if (size <= 0 || Environment.TickCount64 - told < 200) continue;
                told = Environment.TickCount64;
                progress((double)done / size);
            }
        }
        await using (var check = File.OpenRead(path))
            if (!Convert.ToHexString(await SHA256.HashDataAsync(check)).Equals(f.Sha, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The download is damaged. Try again.");
        file = path;
        return true;
    }

    /// <summary>Starts the setup, which waits until this Dev Star has closed. False when there is nothing to install.</summary>
    public static bool Install(string profile)
    {
        if (file is null || !Installed) return false;
        // Not in the program's folder, which the setup replaces.
        var start = new ProcessStartInfo(file) { WorkingDirectory = Path.GetTempPath() };
        foreach (var a in new[] { "--update", $"--after={Environment.ProcessId}", $"--dir={AppContext.BaseDirectory.TrimEnd('\\')}", $"--profile={profile}" }) start.ArgumentList.Add(a);
        Process.Start(start)?.Dispose();
        return true;
    }

    [GeneratedRegex(@"^DevStar-Setup-[\d.]+\.exe$")]
    private static partial Regex Setup();
}
