using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace DevStar;

/// <summary>
/// Profiles, as in Chrome: each person (or "Work", "Personal") has their own sign-ins,
/// history, bookmarks and settings. A profile is a data folder, and each open one is its
/// own process, so they never mix. The first ("default") keeps its data in the root folder.
/// profiles.json there lists them. Several processes use it: every change reads it fresh.
/// </summary>
internal sealed partial class Profiles(DataFolder data)
{
    public const string First = "default";
    private const string ListFile = "profiles.json";
    private static readonly string[] Colors = ["#E8710A", "#2E7D32", "#1A73E8", "#9334E6", "#D01884", "#00897B", "#C5221F", "#5F6368"];
    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = true };

    public sealed class Entry
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Color { get; set; } = "";
        public long LastOpened { get; set; }
    }

    public sealed class Registry
    {
        public List<Entry> Profiles { get; set; } = [];
        public bool ShowPicker { get; set; } = true;
        public string Last { get; set; } = First;
    }

    private Registry Read()
    {
        Registry reg;
        try
        {
            reg = JsonSerializer.Deserialize<Registry>(data.ReadShared(ListFile) ?? "{}", Json) ?? new();
        }
        catch (JsonException)
        {
            reg = new();
        }
        reg.Profiles = [.. (reg.Profiles ?? []).Where(p => p?.Id is not null && p.Name is not null && SafeId().IsMatch(p.Id))];
        if (reg.Profiles.All(p => p.Id != First)) reg.Profiles.Insert(0, new Entry { Id = First, Name = "Personal", Color = Colors[0] });
        if (reg.Profiles.All(p => p.Id != reg.Last)) reg.Last = First;
        return reg;
    }

    private void Change(Action<Registry> act)
    {
        var reg = Read();
        act(reg);
        data.WriteShared(ListFile, JsonSerializer.Serialize(reg, Json));
    }

    public object State(string? current)
    {
        var reg = Read();
        return new { profiles = reg.Profiles.Select(p => new { p.Id, p.Name, p.Color, p.LastOpened, isDefault = p.Id == First }), current, reg.ShowPicker };
    }

    public bool Has(string? id) => Read().Profiles.Any(p => p.Id == id);

    /// <summary>What opens without a profile named: the picker, or the one used last.</summary>
    public (bool Picker, string Id) Start()
    {
        var reg = Read();
        return (reg.ShowPicker && reg.Profiles.Count > 1, reg.Last);
    }

    public void Opened(string id) => Change(reg =>
    {
        if (reg.Profiles.Find(p => p.Id == id) is { } p) p.LastOpened = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        reg.Last = id;
    });

    public string Create(string name, string color)
    {
        var id = Guid.NewGuid().ToString("N")[..8];
        Change(reg => reg.Profiles.Add(new Entry { Id = id, Name = CleanName(name) is { Length: > 0 } n ? n : "Profile", Color = CleanColor(color) }));
        return id;
    }

    public void Update(string id, string? name, string? color) => Change(reg =>
    {
        if (reg.Profiles.Find(p => p.Id == id) is not { } p) return;
        if (name is not null && CleanName(name).Length > 0) p.Name = CleanName(name);
        if (color is not null) p.Color = CleanColor(color);
    });

    public void SetShowPicker(bool on) => Change(reg => reg.ShowPicker = on);

    /// <summary>Deletes a profile and its data; gives why it could not, or null.</summary>
    public string? Remove(string id)
    {
        if (id == First) return "The first profile cannot be deleted.";
        if (!Has(id)) return null;
        var dir = data.ProfileDir(id);
        var trash = dir + ".deleting";
        try
        {
            // Fails while its browser has files open, so nothing is half deleted.
            if (Directory.Exists(dir)) Directory.Move(dir, trash);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return "Close this profile’s window first.";
        }
        Change(reg =>
        {
            reg.Profiles.RemoveAll(p => p.Id == id);
            if (reg.Last == id) reg.Last = First;
        });
        try
        {
            if (Directory.Exists(trash)) Directory.Delete(trash, true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Left over; harmless.
        }
        return null;
    }

    /// <summary>The Google accounts the other profiles are signed in to.</summary>
    public List<string> Accounts(string current)
    {
        var all = new List<string>();
        foreach (var p in Read().Profiles.Where(p => p.Id != current))
        {
            try
            {
                using var doc = JsonDocument.Parse(data.ReadIn(p.Id, "account.json") ?? "null");
                if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("sub", out var s) && s.GetString() is { } sub) all.Add(sub);
            }
            catch (JsonException)
            {
                // Damaged: that profile has to sign in again.
            }
        }
        return all;
    }

    /// <summary>Starts another Dev Star. One that is already open with that profile comes forward instead.</summary>
    public static void Launch(params string[] args)
    {
        var start = new ProcessStartInfo(Environment.ProcessPath!);
        foreach (var a in args) start.ArgumentList.Add(a);
        Process.Start(start)?.Dispose();
    }

    private static string CleanName(string name)
    {
        var s = Spaces().Replace(name, " ").Trim();
        return s.Length > 40 ? s[..40] : s;
    }

    private static string CleanColor(string color) => Colors.Contains(color) ? color : Colors[0];

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
    [GeneratedRegex(@"^[\w-]+$")]
    private static partial Regex SafeId();
}
