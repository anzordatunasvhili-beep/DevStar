namespace DevStar;

/// <summary>Bookmarks and history of the other browsers on this computer, for import. Their files are only read.</summary>
internal static class Importer
{
    private static readonly (string Id, string Name, string Dir)[] Browsers =
    [
        ("chrome", "Google Chrome", @"Google\Chrome\User Data\Default"),
        ("edge", "Microsoft Edge", @"Microsoft\Edge\User Data\Default"),
        ("brave", "Brave", @"BraveSoftware\Brave-Browser\User Data\Default")
    ];

    private static string? Dir(string id)
    {
        var local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        var b = Array.Find(Browsers, b => b.Id == id);
        return local is null || b.Id is null || !Directory.Exists(Path.Combine(local, b.Dir)) ? null : Path.Combine(local, b.Dir);
    }

    public static object Sources() => Browsers.Where(b => Dir(b.Id) is not null).Select(b => new { b.Id, b.Name, bookmarks = Bookmarks(b.Id), history = Count(b.Id) }).ToList();

    /// <summary>The browser's bookmarks file as it is, or null.</summary>
    public static string? Bookmarks(string id)
    {
        try
        {
            return Dir(id) is { } dir ? File.ReadAllText(Path.Combine(dir, "Bookmarks")) : null;
        }
        catch (IOException)
        {
            return null;
        }
    }

    private static long Count(string id)
    {
        long n = 0;
        Query(id, "SELECT COUNT(*) FROM visits", row => n = row.Number(0));
        return n;
    }

    /// <summary>The newest visits: address, title and time (as Chromium keeps it).</summary>
    public static List<object> History(string id, int max)
    {
        var list = new List<object>();
        Query(id, $"SELECT urls.url, urls.title, visits.visit_time FROM visits JOIN urls ON urls.id = visits.url ORDER BY visits.visit_time DESC LIMIT {max}",
            row => list.Add(new { url = row.Text(0), title = row.Text(1), time = row.Number(2) }));
        return list;
    }

    /// <summary>Reads a copy: the browser keeps its file open while it runs.</summary>
    private static void Query(string id, string sql, Action<Sqlite.Row> row)
    {
        if (Dir(id) is { } dir) Sqlite.OnCopy(Path.Combine(dir, "History"), db => db.Run(sql, [], row));
    }
}
