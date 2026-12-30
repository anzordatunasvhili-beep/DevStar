using System.Buffers.Binary;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace DevStar;

/// <summary>
/// Extensions from the Chrome Web Store: downloads the signed package, checks that it is the
/// one its id stands for and unchanged, and unpacks it into the profile's folder.
/// </summary>
internal static partial class ExtensionStore
{
    private static readonly HttpClient http = new() { Timeout = TimeSpan.FromMinutes(2), MaxResponseContentBufferSize = 200_000_000 };
    private static readonly JsonDocumentOptions Loose = new() { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true };

    /// <summary>Gives the folder of the unpacked extension.</summary>
    public static async Task<string> Get(string id, string engine, string profile)
    {
        if (!Id().IsMatch(id)) throw new ArgumentException("That is not an extension of the Chrome Web Store.");
        byte[] file;
        try
        {
            file = await http.GetByteArrayAsync($"https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx3&prodversion={engine}&x=id%3D{id}%26uc");
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw new InvalidOperationException("The Chrome Web Store could not be reached, or does not have this extension.");
        }
        if (file.Length == 0) throw new InvalidOperationException("The Chrome Web Store has no version of this extension for this browser.");
        var (key, zip) = Open(file, id);

        var folder = Path.Combine(profile, "Extensions", id, DateTime.UtcNow.ToString("yyyyMMddHHmmss"));
        Directory.CreateDirectory(folder);
        using (var archive = new ZipArchive(new MemoryStream(file, zip, file.Length - zip))) archive.ExtractToDirectory(folder);
        // The engine refuses a folder with this name in it; it only holds the store's own checks.
        if (Directory.Exists(Path.Combine(folder, "_metadata"))) Directory.Delete(Path.Combine(folder, "_metadata"), true);
        // With its key in the manifest the extension keeps its id.
        var path = Path.Combine(folder, "manifest.json");
        var manifest = JsonNode.Parse(File.ReadAllText(path), null, Loose)!.AsObject();
        manifest["key"] = Convert.ToBase64String(key);
        File.WriteAllText(path, manifest.ToJsonString());
        return folder;
    }

    /// <summary>Deletes an unpacked extension that is not used any more; only of those made here.</summary>
    public static void Discard(string folder, string profile)
    {
        var full = Path.GetFullPath(folder);
        if (!full.StartsWith(Path.GetFullPath(Path.Combine(profile, "Extensions")) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return;
        try
        {
            if (Directory.Exists(full)) Directory.Delete(full, true);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // In use: it stays, unused.
        }
    }

    /// <summary>Checks a CRX3 package; gives the maker's key and where the zip begins.</summary>
    private static (byte[] Key, int Zip) Open(byte[] file, string id)
    {
        var bad = new InvalidOperationException("The extension from the store is damaged or not genuine.");
        if (file.Length < 12 || !file.AsSpan(0, 4).SequenceEqual("Cr24"u8) || BinaryPrimitives.ReadUInt32LittleEndian(file.AsSpan(4)) != 3) throw bad;
        var length = BinaryPrimitives.ReadUInt32LittleEndian(file.AsSpan(8));
        if (length > 10_000_000 || 12 + length > file.Length) throw bad;
        var zip = 12 + (int)length;
        try
        {
            var header = Fields(file.AsMemory(12, (int)length));
            var signed = header.Find(f => f.Number == 10000).Data;
            if (Letters(Fields(signed).Find(f => f.Number == 1).Data.Span) != id) throw bad;
            byte[] message = [.. "CRX3 SignedData\0"u8, .. BitConverter.GetBytes(signed.Length), .. signed.Span, .. file.AsSpan(zip)];
            // 2 and 3: signed with RSA or with an elliptic curve. The maker's own key is the one the id is made from.
            foreach (var (number, data) in header.Where(f => f.Number is 2 or 3))
            {
                var proof = Fields(data);
                var key = proof.Find(f => f.Number == 1).Data.ToArray();
                var signature = proof.Find(f => f.Number == 2).Data.Span;
                if (Letters(SHA256.HashData(key).AsSpan(0, 16)) != id) continue;
                if (number == 2)
                {
                    using var rsa = RSA.Create();
                    rsa.ImportSubjectPublicKeyInfo(key, out _);
                    if (rsa.VerifyData(message, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) return (key, zip);
                }
                else
                {
                    using var ec = ECDsa.Create();
                    ec.ImportSubjectPublicKeyInfo(key, out _);
                    if (ec.VerifyData(message, signature, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence)) return (key, zip);
                }
            }
        }
        catch (Exception e) when (e is InvalidDataException or CryptographicException)
        {
            // Not a package of the store.
        }
        throw bad;
    }

    /// <summary>The parts of a protocol buffer message that hold bytes.</summary>
    private static List<(int Number, ReadOnlyMemory<byte> Data)> Fields(ReadOnlyMemory<byte> m)
    {
        var list = new List<(int, ReadOnlyMemory<byte>)>();
        var at = 0;
        ulong Number()
        {
            ulong v = 0;
            for (var shift = 0; shift < 64; shift += 7)
            {
                if (at >= m.Length) throw new InvalidDataException();
                var b = m.Span[at++];
                v |= (ulong)(b & 127) << shift;
                if (b < 128) return v;
            }
            throw new InvalidDataException();
        }
        while (at < m.Length)
        {
            var tag = Number();
            if ((tag & 7) == 0)
            {
                Number();
                continue;
            }
            if ((tag & 7) != 2) throw new InvalidDataException();
            var n = Number();
            if (n > (ulong)(m.Length - at)) throw new InvalidDataException();
            list.Add(((int)(tag >> 3), m.Slice(at, (int)n)));
            at += (int)n;
        }
        return list;
    }

    /// <summary>Extension ids write each half byte as a letter from a to p.</summary>
    private static string Letters(ReadOnlySpan<byte> bytes)
    {
        var s = new StringBuilder();
        foreach (var b in bytes) s.Append((char)('a' + (b >> 4))).Append((char)('a' + (b & 15)));
        return s.ToString();
    }

    /// <summary>The pages an extension shows itself on, and its picture.</summary>
    public static object Popup(string folder)
    {
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(folder, "manifest.json")), Loose);
            var m = doc.RootElement;
            string Text(string part, string name) => m.TryGetProperty(part, out var p) && p.ValueKind == JsonValueKind.Object && p.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : "";
            var popup = new[] { "action", "browser_action", "page_action" }.Select(a => Text(a, "default_popup")).FirstOrDefault(p => p != "") ?? "";
            var options = Text("options_ui", "page") is { Length: > 0 } o ? o : m.TryGetProperty("options_page", out var page) ? page.GetString() ?? "" : "";
            return new { popup, options, icon = Picture(folder, m) };
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
        {
            return new { popup = "", options = "", icon = "" };
        }
    }

    private static string Picture(string folder, JsonElement manifest)
    {
        if (!manifest.TryGetProperty("icons", out var icons) || icons.ValueKind != JsonValueKind.Object) return "";
        var best = icons.EnumerateObject().Where(i => int.TryParse(i.Name, out _) && i.Value.ValueKind == JsonValueKind.String).OrderBy(i => Math.Abs(int.Parse(i.Name) - 32)).Select(i => i.Value.GetString()!).FirstOrDefault();
        if (best is null) return "";
        var file = Path.GetFullPath(Path.Combine(folder, best.TrimStart('/')));
        var inside = file.StartsWith(Path.GetFullPath(folder) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        return inside && file.EndsWith(".png", StringComparison.OrdinalIgnoreCase) && File.Exists(file) ? "data:image/png;base64," + Convert.ToBase64String(File.ReadAllBytes(file)) : "";
    }

    [GeneratedRegex("^[a-p]{32}$")]
    private static partial Regex Id();
}
