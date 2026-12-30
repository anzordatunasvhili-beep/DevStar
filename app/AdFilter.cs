using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;

namespace DevStar;

/// <summary>
/// Blocks ads and trackers by their addresses, with the rules of EasyList and EasyPrivacy.
/// Rules that hide parts of a page are left out, so nothing is added to pages.
/// </summary>
internal sealed class AdFilter
{
    [Flags]
    private enum Kind { Script = 1, Image = 2, Style = 4, Frame = 8, Xhr = 16, Media = 32, Font = 64, Socket = 128, Ping = 256, Other = 512, All = 1023, Page = 1024 }

    private sealed class Rule
    {
        public string Pattern = "";
        public bool FromHost, FromStart, ToEnd, Important;
        public Kind Kinds;
        /// <summary>1: only from other sites; -1: only from the same site.</summary>
        public int Party;
        public string[]? On, NotOn;
        public Regex? Regex;
    }

    private readonly record struct Request(string Url, int HostAt, int HostEnd, string Page, bool Third, Kind Kind);

    /// <summary>Rules by a word their address must contain; those without one are always tried.</summary>
    private sealed class Book
    {
        private readonly Dictionary<string, List<Rule>> byWord = [];
        private readonly List<Rule> rest = [];

        public void Add(Rule r)
        {
            var word = r.Regex is null ? Word(r) : null;
            if (word is null)
            {
                rest.Add(r);
                return;
            }
            if (!byWord.TryGetValue(word, out var list)) byWord[word] = list = [];
            list.Add(r);
        }

        /// <summary>The longest word with a fixed edge on both sides, so it is a whole word in the address too.</summary>
        private static string? Word(Rule r)
        {
            string? best = null;
            var p = r.Pattern;
            for (var i = 0; i < p.Length;)
            {
                if (!char.IsAsciiLetterOrDigit(p[i]))
                {
                    i++;
                    continue;
                }
                var from = i;
                while (i < p.Length && char.IsAsciiLetterOrDigit(p[i])) i++;
                var left = from == 0 ? r.FromHost || r.FromStart : p[from - 1] != '*';
                var right = i == p.Length ? r.ToEnd : p[i] != '*';
                if (!left || !right || i - from < 2 || p[from..i] is "http" or "https" or "www" or "com") continue;
                if (best is null || i - from > best.Length) best = p[from..i];
            }
            return best;
        }

        public Rule? Find(in Request q)
        {
            foreach (var r in rest) if (Fits(r, q)) return r;
            var lookup = byWord.GetAlternateLookup<ReadOnlySpan<char>>();
            var url = q.Url.AsSpan();
            for (var i = 0; i < url.Length;)
            {
                if (!char.IsAsciiLetterOrDigit(url[i]))
                {
                    i++;
                    continue;
                }
                var from = i;
                while (i < url.Length && char.IsAsciiLetterOrDigit(url[i])) i++;
                if (!lookup.TryGetValue(url[from..i], out var list)) continue;
                foreach (var r in list) if (Fits(r, q)) return r;
            }
            return null;
        }
    }

    private static readonly string[] Lists = ["https://easylist.to/easylist/easylist.txt", "https://easylist.to/easylist/easyprivacy.txt"];
    private static readonly TimeSpan MaxAge = TimeSpan.FromDays(7);

    private sealed record Books(Book Block, Book Allow);
    /// <summary>Read on the window's thread, set on another: one reference, so never half there.</summary>
    private volatile Books? rules;
    private int loading;

    /// <summary>Reads the lists, fetching them when missing or a week old. Safe to call again.</summary>
    public async Task Load(string folder, HttpClient http)
    {
        if (rules is not null || Interlocked.Exchange(ref loading, 1) == 1) return;
        try
        {
            var texts = new List<string>();
            foreach (var url in Lists)
            {
                var file = Path.Combine(folder, Path.GetFileName(url));
                var have = File.Exists(file);
                if (!have || DateTime.UtcNow - File.GetLastWriteTimeUtc(file) > MaxAge)
                {
                    try
                    {
                        using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(1));
                        var text = await http.GetStringAsync(url, limit.Token);
                        if (!text.StartsWith("[Adblock")) throw new InvalidDataException("Not a filter list: " + url);
                        var saving = $"{file}.{Environment.ProcessId}";
                        await File.WriteAllTextAsync(saving, text);
                        File.Move(saving, file, true);
                    }
                    catch (Exception) when (have)
                    {
                        // The old list still does.
                    }
                }
                texts.Add(await File.ReadAllTextAsync(file));
            }
            rules = await Task.Run(() => Parse(texts));
        }
        catch (Exception e) when (e is HttpRequestException or IOException or InvalidDataException or OperationCanceledException)
        {
            // No connection: tried again the next time.
        }
        finally
        {
            loading = 0;
        }
    }

    private static Books Parse(List<string> texts)
    {
        var block = new Book();
        var allow = new Book();
        foreach (var text in texts)
        {
            foreach (var raw in text.AsSpan().EnumerateLines())
            {
                var line = raw.Trim();
                // Comments, and rules that hide or change parts of pages.
                if (line.Length < 3 || line[0] is '!' or '[' || line.IndexOf("##") >= 0 || line.IndexOf("#@") >= 0 || line.IndexOf("#?#") >= 0 || line.IndexOf("#$#") >= 0) continue;
                var except = line.StartsWith("@@");
                if (Read(except ? line[2..] : line) is { } r) (except ? allow : block).Add(r);
            }
        }
        return new(block, allow);
    }

    private static Rule? Read(ReadOnlySpan<char> line)
    {
        var r = new Rule();
        var regex = line[0] == '/' && line.Length > 2 && (line[^1] == '/' || line.LastIndexOf("/$") > 0);
        var dollar = regex ? (line[^1] == '/' ? -1 : line.LastIndexOf("/$") + 1) : line.LastIndexOf('$');
        if (dollar >= 0)
        {
            if (!Options(r, line[(dollar + 1)..].ToString())) return null;
            line = line[..dollar];
        }
        if (r.Kinds == 0) r.Kinds = Kind.All;
        if (regex)
        {
            try
            {
                r.Regex = new Regex(line[1..^1].ToString(), RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(20));
                return r;
            }
            catch (ArgumentException)
            {
                return null;
            }
        }
        if (line.StartsWith("||"))
        {
            r.FromHost = true;
            line = line[2..];
        }
        else if (line.StartsWith("|"))
        {
            r.FromStart = true;
            line = line[1..];
        }
        if (line.EndsWith("|"))
        {
            r.ToEnd = true;
            line = line[..^1];
        }
        else line = line.TrimEnd('*');
        if (!r.FromHost && !r.FromStart) line = line.TrimStart('*');
        // A rule for every address needs at least the sites it is for.
        if (line.Length == 0 && r.On is null) return null;
        r.Pattern = line.ToString().ToLowerInvariant();
        return r;
    }

    /// <summary>False for rules this filter does not know how to apply.</summary>
    private static bool Options(Rule r, string text)
    {
        Kind not = 0;
        foreach (var o in text.Split(','))
        {
            var off = o.StartsWith('~');
            var name = off ? o[1..] : o;
            Kind kind = name switch
            {
                "script" => Kind.Script,
                "image" => Kind.Image,
                "stylesheet" => Kind.Style,
                "subdocument" => Kind.Frame,
                "xmlhttprequest" => Kind.Xhr,
                "media" => Kind.Media,
                "font" => Kind.Font,
                "websocket" => Kind.Socket,
                "ping" => Kind.Ping,
                "other" or "object" or "webrtc" => Kind.Other,
                "document" => Kind.Page,
                _ => 0
            };
            if (kind != 0)
            {
                if (off) not |= kind;
                else r.Kinds |= kind;
            }
            else if (name == "third-party") r.Party = off ? -1 : 1;
            else if (name == "important") r.Important = true;
            else if (name.StartsWith("domain="))
            {
                var sites = name[7..].ToLowerInvariant().Split('|');
                r.On = sites.Where(s => !s.StartsWith('~')).ToArray() is { Length: > 0 } on ? on : null;
                r.NotOn = sites.Where(s => s.StartsWith('~')).Select(s => s[1..]).ToArray() is { Length: > 0 } no ? no : null;
            }
            else if (name != "match-case") return false;
        }
        if (not != 0) r.Kinds = (r.Kinds == 0 ? Kind.All : r.Kinds) & ~not;
        return true;
    }

    private static bool Fits(Rule r, in Request q)
    {
        if ((r.Kinds & q.Kind) == 0 || (r.Party != 0 && (r.Party == 1) != q.Third)) return false;
        if (r.On is not null && !Listed(r.On, q.Page)) return false;
        if (r.NotOn is not null && Listed(r.NotOn, q.Page)) return false;
        if (r.Regex is not null)
        {
            try
            {
                return r.Regex.IsMatch(q.Url);
            }
            catch (RegexMatchTimeoutException)
            {
                return false;
            }
        }
        if (r.FromStart) return Here(r, q.Url, 0, 0);
        if (r.FromHost)
        {
            for (var at = q.HostAt; at < q.HostEnd;)
            {
                if (Here(r, q.Url, at, 0)) return true;
                var dot = q.Url.IndexOf('.', at, q.HostEnd - at);
                if (dot < 0) return false;
                at = dot + 1;
            }
            return false;
        }
        for (var at = 0; at <= q.Url.Length; at++) if (Here(r, q.Url, at, 0)) return true;
        return false;
    }

    /// <summary>Whether the pattern from `p` on fits the address at `u`. `*` is anything, `^` a separator or the end.</summary>
    private static bool Here(Rule r, string url, int u, int p)
    {
        var pattern = r.Pattern;
        for (; p < pattern.Length; p++)
        {
            var c = pattern[p];
            if (c == '*')
            {
                for (var at = u; at <= url.Length; at++) if (Here(r, url, at, p + 1)) return true;
                return false;
            }
            if (u == url.Length) return c == '^' && p == pattern.Length - 1;
            if (c == '^' ? char.IsAsciiLetterOrDigit(url[u]) || url[u] is '_' or '-' or '.' or '%' : c != url[u]) return false;
            u++;
        }
        return !r.ToEnd || u == url.Length;
    }

    private static bool Listed(string[] sites, string host)
    {
        foreach (var s in sites) if (Within(host, s)) return true;
        return false;
    }

    public static bool Within(string host, string site) => host.EndsWith(site, StringComparison.Ordinal) && (host.Length == site.Length || host[host.Length - site.Length - 1] == '.');

    /// <summary>Whether a request of the page at `page` is an ad or a tracker.</summary>
    public bool Blocks(string address, Uri page, CoreWebView2WebResourceContext context)
    {
        if (rules is not { } book) return false;
        var url = (address.Length > 4000 ? address[..4000] : address).ToLowerInvariant();
        var at = url.IndexOf("://", StringComparison.Ordinal) + 3;
        if (at < 3) return false;
        var end = url.IndexOfAny(['/', '?', '#', ':'], at);
        if (end < 0) end = url.Length;
        var host = page.Host.ToLowerInvariant();
        var kind = context switch
        {
            CoreWebView2WebResourceContext.Script => Kind.Script,
            CoreWebView2WebResourceContext.Image => Kind.Image,
            CoreWebView2WebResourceContext.Stylesheet => Kind.Style,
            CoreWebView2WebResourceContext.Document => Kind.Frame,
            CoreWebView2WebResourceContext.XmlHttpRequest or CoreWebView2WebResourceContext.Fetch or CoreWebView2WebResourceContext.EventSource => Kind.Xhr,
            CoreWebView2WebResourceContext.Media or CoreWebView2WebResourceContext.TextTrack => Kind.Media,
            CoreWebView2WebResourceContext.Font => Kind.Font,
            CoreWebView2WebResourceContext.Websocket => Kind.Socket,
            CoreWebView2WebResourceContext.Ping => Kind.Ping,
            _ => Kind.Other
        };
        var q = new Request(url, at, end, host, Site(url[at..end]) != Site(host), kind);
        if (book.Block.Find(q) is not { } hit) return false;
        if (hit.Important) return true;
        if (book.Allow.Find(q) is not null) return false;
        // Some rules leave a whole page alone.
        var whole = page.AbsoluteUri.ToLowerInvariant();
        at = whole.IndexOf("://", StringComparison.Ordinal) + 3;
        return book.Allow.Find(new Request(whole, at, Math.Min(whole.Length, at + host.Length), host, false, Kind.Page)) is null;
    }

    /// <summary>The part of a host a site owns: "example.com", "example.co.uk".</summary>
    private static string Site(string host)
    {
        var parts = host.Split('.');
        if (parts.Length < 3) return host;
        var two = parts[^1].Length == 2 && parts[^2] is "co" or "com" or "net" or "org" or "gov" or "edu" or "ac" or "or" or "ne" or "go";
        return string.Join('.', parts[^(two ? 3 : 2)..]);
    }
}
