using System.Text.RegularExpressions;

namespace DevStar;

/// <summary>
/// The browser's own files (settings, bookmarks, history…), as JSON the interface reads
/// and writes. The first time a file is missing, the one of the earlier, Electron-based
/// Dev Star is read instead; that folder is never written to.
/// </summary>
internal sealed partial class DataFolder
{
    private readonly string? old;

    /// <summary>Shared by all profiles; also the first profile's own folder.</summary>
    public string Root { get; }
    public string Profile { get; private set; } = Profiles.First;
    /// <summary>The "Who's using Dev Star?" window: it reads the last profile's settings and writes nothing.</summary>
    public bool Picker { get; private set; }
    public string Browser => Path.Combine(Picker ? Path.Combine(Root, "Profiles", ".picker") : ProfileDir(Profile), "Browser");

    public DataFolder()
    {
        var test = Environment.GetEnvironmentVariable("DEVSTAR_DATA");
        Root = test ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Dev Star");
        old = test is null ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Dev Star") : null;
        Directory.CreateDirectory(Root);
    }

    public void Use(string profile, bool picker)
    {
        Profile = profile;
        Picker = picker;
        Directory.CreateDirectory(ProfileDir(profile));
    }

    public string ProfileDir(string id) => In(Root, id);
    private static string In(string root, string id) => id == Profiles.First ? root : Path.Combine(root, "Profiles", id);

    /// <summary>The Google client is the app's, not a profile's.</summary>
    private static bool IsShared(string name) => name == "google-client.json";

    public string? Read(string name) => ReadIn(IsShared(name) ? Profiles.First : Profile, name);
    public string? ReadShared(string name) => ReadIn(Profiles.First, name);

    public string? ReadIn(string profile, string name)
    {
        Check(name);
        foreach (var root in new[] { Root, old })
        {
            if (root is null) continue;
            try
            {
                return File.ReadAllText(Path.Combine(In(root, profile), name));
            }
            catch (IOException)
            {
                // Not there (yet).
            }
        }
        return null;
    }

    public void Write(string name, string text)
    {
        if (Picker) return;
        Check(name);
        Save(Path.Combine(IsShared(name) ? Root : ProfileDir(Profile), name), text);
    }

    public void WriteShared(string name, string text) => Save(Path.Combine(Root, name), text);

    /// <summary>Through a second file, so a write cut short never leaves half a file.</summary>
    private static void Save(string file, string text)
    {
        File.WriteAllText(file + ".saving", text);
        File.Move(file + ".saving", file, true);
    }

    private static void Check(string name)
    {
        if (!FileName().IsMatch(name)) throw new ArgumentException("Not a data file: " + name);
    }

    [GeneratedRegex(@"^[a-z][a-z-]*\.json$")]
    private static partial Regex FileName();
}
