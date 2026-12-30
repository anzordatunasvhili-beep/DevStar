using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace DevStar;

/// <summary>
/// The passwords Dev Star saved in this profile. The engine keeps them in its own file,
/// encrypted for this Windows user, and has no way to list or change them. They are read from
/// a copy; changes wait in a file (encrypted too) until the next start, before the engine opens its own.
/// </summary>
internal static partial class Passwords
{
    private sealed class Waiting
    {
        /// <summary>set, add or delete.</summary>
        public string Do { get; set; } = "";
        public string Id { get; set; } = "";
        public string Url { get; set; } = "";
        public string User { get; set; } = "";
        public string Secret { get; set; } = "";
    }

    private const string WaitingFile = "passwords-waiting.json";
    private static string Engine(DataFolder data) => Path.Combine(data.Browser, "EBWebView");
    private static string Store(DataFolder data) => Path.Combine(Engine(data), "WV2Profile_default", "Login Data");

    /// <summary>Sites and names; never the passwords.</summary>
    public static object List(DataFolder data)
    {
        var rows = new List<(string Id, string Url, string User)>();
        Sqlite.OnCopy(Store(data), db => db.Run("SELECT id, origin_url, username_value FROM logins WHERE blacklisted_by_user = 0", [], r => rows.Add((r.Number(0).ToString(), r.Text(1), r.Text(2)))));
        var waiting = Read(data);
        foreach (var w in waiting)
        {
            if (w.Do == "delete") rows.RemoveAll(r => r.Id == w.Id);
            else if (w.Do == "add") rows.Add((w.Id, w.Url, w.User));
            else rows = [.. rows.Select(r => r.Id == w.Id ? (r.Id, r.Url, w.User) : r)];
        }
        return new { list = rows.Select(r => new { id = r.Id, url = r.Url, user = r.User }), waiting = waiting.Count };
    }

    public static string? Show(DataFolder data, string id)
    {
        if (Read(data).FindLast(w => w.Id == id) is { } w) return w.Do == "delete" ? null : Unlock(w.Secret);
        if (!long.TryParse(id, out var row) || Key(data) is not { } key) return null;
        byte[]? value = null;
        Sqlite.OnCopy(Store(data), db => db.Run("SELECT password_value FROM logins WHERE id = ?", [row], r => value = r.Bytes(0)));
        if (value is not { Length: >= 31 } || !value.AsSpan(0, 3).SequenceEqual("v10"u8)) return null;
        // "v10", 12 bytes for this password only, the text, 16 bytes to check it.
        var plain = new byte[value.Length - 31];
        using var aes = new AesGcm(key, 16);
        aes.Decrypt(value.AsSpan(3, 12), value.AsSpan(15, plain.Length), value.AsSpan(15 + plain.Length), plain);
        return Encoding.UTF8.GetString(plain);
    }

    /// <summary>Changes, adds or deletes ([{ do, id, url, user, password }]); done at the next start.</summary>
    public static void Change(DataFolder data, JsonElement changes)
    {
        var list = Read(data);
        foreach (var c in changes.EnumerateArray())
        {
            string Text(string name) => c.TryGetProperty(name, out var v) ? v.GetString() ?? "" : "";
            var w = new Waiting { Do = Text("do"), Id = Text("id"), Url = Text("url"), User = Text("user") };
            if (w.Do is not ("add" or "set" or "delete") || (w.Do == "add" && !PageView.IsWeb(w.Url)) || (w.Do != "add" && w.Id == "")) continue;
            var before = w.Id == "" ? null : list.Find(x => x.Id == w.Id);
            if (before is not null) list.Remove(before);
            if (w.Do == "delete")
            {
                // One that never reached the engine is simply gone.
                if (before?.Do != "add") list.Add(w);
                continue;
            }
            w.Secret = Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(Text("password")), null, DataProtectionScope.CurrentUser));
            if (before?.Do == "add") (w.Do, w.Url) = ("add", before.Url);
            if (w.Id == "") w.Id = "new-" + Guid.NewGuid().ToString("N")[..10];
            list.Add(w);
        }
        Save(data, list);
    }

    /// <summary>All passwords were cleared: the changes waiting go too.</summary>
    public static void Forget(DataFolder data) => Save(data, []);

    /// <summary>Puts the waiting changes into the engine's file. Only while the engine is not running.</summary>
    public static void ApplyChanges(DataFolder data)
    {
        var list = Read(data);
        if (list.Count == 0 || !File.Exists(Store(data))) return;
        try
        {
            if (Key(data) is not { } key) return;
            using var db = Sqlite.Open(Store(data), true);
            if (db is null || !db.Run("BEGIN IMMEDIATE", [])) return;
            // Chromium's time: millionths of a second since 1601.
            var now = DateTime.UtcNow.ToFileTimeUtc() / 10;
            var columns = new List<(string Name, string Type, bool Needed)>();
            db.Run("PRAGMA table_info(logins)", [], r => columns.Add((r.Text(1), r.Text(2).ToUpperInvariant(), r.Number(3) == 1 && r.Number(5) == 0)));
            var ok = columns.Count > 0;
            foreach (var w in list)
            {
                if (w.Do == "delete") ok &= db.Run("DELETE FROM logins WHERE id = ?", [long.Parse(w.Id)]);
                else if (w.Do == "set") ok &= db.Run("UPDATE logins SET username_value = ?, password_value = ?, date_password_modified = ? WHERE id = ?", [w.User, Lock(Unlock(w.Secret), key), now, long.Parse(w.Id)]);
                else ok &= Add(db, columns, w, Lock(Unlock(w.Secret), key), now);
            }
            // All or nothing: what failed is tried again at the next start.
            if (db.Run(ok ? "COMMIT" : "ROLLBACK", []) && ok) Save(data, []);
            else CrashLog.Add("passwords", "Changes could not be saved yet.");
        }
        catch (Exception e) when (e is CryptographicException or IOException or FormatException)
        {
            CrashLog.Add("passwords", e.ToString());
        }
    }

    private static bool Add(Sqlite db, List<(string Name, string Type, bool Needed)> columns, Waiting w, byte[] secret, long now)
    {
        var site = new Uri(w.Url).GetLeftPart(UriPartial.Authority) + "/";
        var known = new Dictionary<string, object> { ["origin_url"] = w.Url, ["signon_realm"] = site, ["username_value"] = w.User, ["password_value"] = secret, ["date_created"] = now, ["date_password_modified"] = now };
        // Other versions of the engine have other columns: those that must have a value get an empty one.
        var set = columns.Where(c => c.Needed || known.ContainsKey(c.Name)).ToList();
        var values = set.Select(c => known.TryGetValue(c.Name, out var v) ? v : c.Type switch { "BLOB" => Array.Empty<byte>(), "INTEGER" => 0L, _ => "" }).ToArray();
        return db.Run($"INSERT OR REPLACE INTO logins ({string.Join(", ", set.Select(c => c.Name))}) VALUES ({string.Join(", ", set.Select(_ => "?"))})", values);
    }

    private static List<Waiting> Read(DataFolder data)
    {
        try
        {
            return JsonSerializer.Deserialize<List<Waiting>>(data.Read(WaitingFile) ?? "[]") ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static void Save(DataFolder data, List<Waiting> list) => data.Write(WaitingFile, JsonSerializer.Serialize(list));

    private static string Unlock(string secret) => Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(secret), null, DataProtectionScope.CurrentUser));

    private static byte[] Lock(string text, byte[] key)
    {
        var plain = Encoding.UTF8.GetBytes(text);
        var value = new byte[plain.Length + 31];
        "v10"u8.CopyTo(value);
        RandomNumberGenerator.Fill(value.AsSpan(3, 12));
        using var aes = new AesGcm(key, 16);
        aes.Encrypt(value.AsSpan(3, 12), plain, value.AsSpan(15, plain.Length), value.AsSpan(15 + plain.Length));
        return value;
    }

    /// <summary>The engine's key for this profile, which only this Windows user can read.</summary>
    private static byte[]? Key(DataFolder data)
    {
        var file = Path.Combine(Engine(data), "Local State");
        if (!File.Exists(file)) return null;
        using var from = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var doc = JsonDocument.Parse(from);
        if (!doc.RootElement.TryGetProperty("os_crypt", out var c) || !c.TryGetProperty("encrypted_key", out var k)) return null;
        // "DPAPI", then the key.
        return ProtectedData.Unprotect(Convert.FromBase64String(k.GetString()!)[5..], null, DataProtectionScope.CurrentUser);
    }

    /* ---------------- "Is it you?" (Windows Hello or PIN) ---------------- */

    private static long sure;

    /// <summary>
    /// Asks Windows to check who is there before a password shows; good for five minutes.
    /// Without Windows Hello or a PIN there is nothing to ask with, and it shows.
    /// </summary>
    public static async Task<bool> Verify(nint window)
    {
#if DEBUG
        // A development check has nobody to answer.
        if (Environment.GetEnvironmentVariable("DEVSTAR_TEST") is not null) return true;
#endif
        if (sure != 0 && Environment.TickCount64 - sure < 300_000) return true;
        nint operation = 0;
        try
        {
            operation = AskWindows(window, "Dev Star wants to show a saved password.");
            // 0: still asking.
            while (Number(operation, AsyncInfo, 7) == 0) await Task.Delay(100);
            // 0: it is you. 1 to 3: this computer has no way to ask.
            var yes = Number(operation, AsyncInfo, 7) == 1 && Number(operation, Consent, 8) is >= 0 and <= 3;
            if (yes) sure = Environment.TickCount64;
            return yes;
        }
        catch (Exception e) when (e is COMException or InvalidCastException)
        {
            CrashLog.Add("passwords", e.ToString());
            return false;
        }
        finally
        {
            if (operation != 0) Marshal.Release(operation);
        }
    }

    private static readonly Guid Interop = new("39E050C3-4E74-441A-8DC0-B81104DF949C");
    private static readonly Guid Consent = new("FD596FFD-2318-558F-9DBE-D21DF43764A5");
    private static readonly Guid AsyncInfo = new("00000036-0000-0000-C000-000000000046");

    private static unsafe nint AskWindows(nint window, string message)
    {
        const string name = "Windows.Security.Credentials.UI.UserConsentVerifier";
        Marshal.ThrowExceptionForHR(WindowsCreateString(name, name.Length, out var type));
        Marshal.ThrowExceptionForHR(WindowsCreateString(message, message.Length, out var text));
        Marshal.ThrowExceptionForHR(RoGetActivationFactory(type, Interop, out var factory));
        nint operation = 0;
        var id = Consent;
        var ask = (delegate* unmanaged[Stdcall]<nint, nint, nint, Guid*, nint*, int>)(*(nint**)factory)[6];
        var result = ask(factory, window, text, &id, &operation);
        Marshal.Release(factory);
        _ = WindowsDeleteString(type);
        _ = WindowsDeleteString(text);
        Marshal.ThrowExceptionForHR(result);
        return operation;
    }

    /// <summary>Calls a method that gives one number: the state of the question, or its answer.</summary>
    private static unsafe int Number(nint operation, Guid type, int slot)
    {
        Marshal.ThrowExceptionForHR(Marshal.QueryInterface(operation, in type, out var it));
        var value = 0;
        var result = ((delegate* unmanaged[Stdcall]<nint, int*, int>)(*(nint**)it)[slot])(it, &value);
        Marshal.Release(it);
        Marshal.ThrowExceptionForHR(result);
        return value;
    }

    [LibraryImport("combase.dll", StringMarshalling = StringMarshalling.Utf16)]
    private static partial int WindowsCreateString(string text, int length, out nint handle);
    [LibraryImport("combase.dll")]
    private static partial int WindowsDeleteString(nint handle);
    [LibraryImport("combase.dll")]
    private static partial int RoGetActivationFactory(nint type, in Guid id, out nint factory);
}
