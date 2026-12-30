using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.VisualBasic.FileIO;

namespace DevStar;

/// <summary>
/// The files explorer of the browser's Files tool and of Dev Star Office: folders, and the few
/// things done to them (new, rename, copy, move, to the Recycle Bin). Only full local paths; a
/// file that runs (a program, a script) is never started from here, only shown in File Explorer.
/// </summary>
internal static class Files
{
    /// <summary>Kinds of file that run when opened: these open in File Explorer instead.</summary>
    private static readonly HashSet<string> Runs = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".msi", ".msp", ".scr",
        ".pif", ".lnk", ".url", ".hta", ".cpl", ".jar", ".reg", ".inf", ".application", ".appref-ms", ".msc", ".gadget", ".appx", ".msix", ".appinstaller"
    };

    public static bool Runnable(string path) => Runs.Contains(Path.GetExtension(path));

    private static string Full(JsonElement a, int i)
    {
        var path = a[i].GetString() ?? "";
        if (path.Length == 0 || !Path.IsPathFullyQualified(path) || path.StartsWith(@"\\")) throw new ArgumentException("That is not a folder on this computer.");
        return Path.GetFullPath(path);
    }

    /// <summary>Does one thing, named by `op`, with the arguments in `a` (an array).</summary>
    public static object? Do(string op, JsonElement a) => op switch
    {
        "places" => Places(),
        "list" => List(Full(a, 0), Given(a, 0)),
        "exists" => File.Exists(Full(a, 0)) || Directory.Exists(Full(a, 0)),
        "mkdir" => Make(Full(a, 0), true),
        "create" => Make(Full(a, 0), false),
        "rename" => Move(Full(a, 0), Full(a, 1)),
        "copy" => Copy(Full(a, 0), Full(a, 1)),
        "trash" => Trash(Full(a, 0)),
        "reveal" => Downloads.Open(Full(a, 0), true),
        "open" => Open(Full(a, 0)),
        "thumb" => Thumb(Full(a, 0), a.GetArrayLength() > 1 ? Math.Clamp(a[1].GetInt32(), 32, 1024) : 320),
        _ => throw new ArgumentException($"Unknown: {op}")
    };

    private static object Places()
    {
        static object? Place(string name, string icon, string? path) => path is { Length: > 0 } && Directory.Exists(path) ? new { name, icon, path } : null;
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var places = new[]
        {
            Place("Desktop", "desktop_windows", Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)),
            Place("Documents", "description", Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)),
            Place("Downloads", "download", Downloads.DefaultFolder),
            Place("Pictures", "image", Environment.GetFolderPath(Environment.SpecialFolder.MyPictures)),
            Place("Music", "music_note", Environment.GetFolderPath(Environment.SpecialFolder.MyMusic)),
            Place("Videos", "movie", Environment.GetFolderPath(Environment.SpecialFolder.MyVideos)),
            Place(Path.GetFileName(home), "home", home)
        }.OfType<object>();
        var drives = DriveInfo.GetDrives().Where(d => d.IsReady && d.DriveType is DriveType.Fixed or DriveType.Removable or DriveType.Network).Select(d =>
        {
            string label;
            try { label = d.VolumeLabel; } catch (IOException) { label = ""; }
            var letter = d.Name.TrimEnd('\\');
            return new
            {
                name = label.Length > 0 ? $"{label} ({letter})" : d.DriveType == DriveType.Removable ? $"USB drive ({letter})" : $"Local disk ({letter})",
                icon = d.DriveType == DriveType.Removable ? "usb" : "hard_drive",
                path = d.Name,
                free = d.AvailableFreeSpace,
                total = d.TotalSize
            };
        });
        return new { places, drives };
    }

    /// <summary>The folder as the explorer named it: Windows would turn a short name (ADATUN~1) into the long one, and its files would no longer be under it.</summary>
    private static string Given(JsonElement a, int i) => (a[i].GetString() ?? "").TrimEnd('\\', '/') is { Length: > 0 } p && !p.EndsWith(':') ? p : a[i].GetString()!;

    private static object List(string dir, string named)
    {
        if (!Directory.Exists(dir)) throw new DirectoryNotFoundException("That folder is no longer there.");
        var options = new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = FileAttributes.Hidden | FileAttributes.System, RecurseSubdirectories = false };
        var info = new DirectoryInfo(dir);
        var folders = info.EnumerateDirectories("*", options).Select(d => new { name = d.Name, path = Path.Join(named, d.Name), isDir = true, size = 0L, modified = Time(d) });
        var files = info.EnumerateFiles("*", options).Select(f => new { name = f.Name, path = Path.Join(named, f.Name), isDir = false, size = Size(f), modified = Time(f) });
        // Folders first, then files, each by name as File Explorer sorts them.
        var order = StringComparer.Create(System.Globalization.CultureInfo.CurrentCulture, System.Globalization.CompareOptions.IgnoreCase | System.Globalization.CompareOptions.NumericOrdering);
        return folders.OrderBy(f => f.name, order).Concat(files.OrderBy(f => f.name, order)).ToList();
    }

    private static long Time(FileSystemInfo f)
    {
        try { return new DateTimeOffset(f.LastWriteTimeUtc).ToUnixTimeMilliseconds(); } catch (IOException) { return 0; }
    }

    private static long Size(FileInfo f)
    {
        try { return f.Length; } catch (IOException) { return 0; }
    }

    private static bool Make(string path, bool folder)
    {
        if (File.Exists(path) || Directory.Exists(path)) throw new IOException($"{Path.GetFileName(path)} already exists here.");
        if (folder) Directory.CreateDirectory(path);
        else
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using var _ = new FileStream(path, FileMode.CreateNew);
        }
        return true;
    }

    private static bool Move(string from, string to)
    {
        if (string.Equals(from, to, StringComparison.Ordinal)) return true;
        // Only the case of a name changes: Windows sees one name.
        var sameName = string.Equals(from, to, StringComparison.OrdinalIgnoreCase);
        if (!sameName && (File.Exists(to) || Directory.Exists(to))) throw new IOException($"{Path.GetFileName(to)} already exists there.");
        if (Directory.Exists(from))
        {
            if (to.StartsWith(from.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("A folder cannot go inside itself.");
            if (sameName)
            {
                var step = from.TrimEnd('\\') + ".devstar-" + Guid.NewGuid().ToString("N")[..6];
                Directory.Move(from, step);
                Directory.Move(step, to);
            }
            else if (string.Equals(Path.GetPathRoot(from), Path.GetPathRoot(to), StringComparison.OrdinalIgnoreCase)) Directory.Move(from, to);
            else FileSystem.MoveDirectory(from, to);
        }
        else if (File.Exists(from)) File.Move(from, to);
        else throw new FileNotFoundException($"{Path.GetFileName(from)} is no longer there.");
        return true;
    }

    private static bool Copy(string from, string to)
    {
        if (File.Exists(to) || Directory.Exists(to)) throw new IOException($"{Path.GetFileName(to)} already exists there.");
        if (Directory.Exists(from))
        {
            if (to.StartsWith(from.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) throw new IOException("A folder cannot be copied into itself.");
            FileSystem.CopyDirectory(from, to);
        }
        else if (File.Exists(from)) File.Copy(from, to);
        else throw new FileNotFoundException($"{Path.GetFileName(from)} is no longer there.");
        return true;
    }

    /// <summary>To the Recycle Bin, never deleted for good.</summary>
    private static bool Trash(string path)
    {
        if (Path.GetPathRoot(path) == path) throw new IOException("A whole drive cannot be deleted.");
        if (Directory.Exists(path)) FileSystem.DeleteDirectory(path, UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
        else if (File.Exists(path)) FileSystem.DeleteFile(path, UIOption.OnlyErrorDialogs, RecycleOption.SendToRecycleBin);
        else throw new FileNotFoundException($"{Path.GetFileName(path)} is no longer there.");
        return true;
    }

    /* ---------------- Thumbnails ---------------- */

    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItemImageFactory
    {
        [PreserveSig] int GetImage(ThumbSize size, int flags, out IntPtr bitmap);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ThumbSize(int cx, int cy)
    {
        public int Cx = cx, Cy = cy;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BitmapInfo
    {
        public int Type, Width, Height, WidthBytes;
        public ushort Planes, BitsPixel;
        public IntPtr Bits;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHCreateItemFromParsingName(string path, IntPtr context, [MarshalAs(UnmanagedType.LPStruct)] Guid kind, out IShellItemImageFactory item);

    [DllImport("gdi32.dll")]
    private static extern int GetObject(IntPtr handle, int size, out BitmapInfo info);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr handle);

    /// <summary>The picture File Explorer shows for a file (a photo, a video, a PDF's first page), as a data: address; null when it has none.</summary>
    private static string? Thumb(string path, int size)
    {
        if (!File.Exists(path)) return null;
        IntPtr handle = IntPtr.Zero;
        try
        {
            SHCreateItemFromParsingName(path, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out var item);
            // Only a real thumbnail (0x8), not the kind's icon; a bigger one is fine (0x1).
            var hr = item.GetImage(new ThumbSize(size, size), 0x8 | 0x1, out handle);
            Marshal.ReleaseComObject(item);
            if (hr != 0 || handle == IntPtr.Zero) return null;
            using var picture = ToBitmap(handle);
            using var output = new MemoryStream();
            picture.Save(output, ImageFormat.Png);
            return "data:image/png;base64," + Convert.ToBase64String(output.ToArray());
        }
        catch (Exception e) when (e is COMException or ArgumentException or ExternalException or FileNotFoundException or UnauthorizedAccessException)
        {
            return null;
        }
        finally
        {
            if (handle != IntPtr.Zero) DeleteObject(handle);
        }
    }

    /// <summary>A bitmap of Windows', keeping its transparency (Image.FromHbitmap drops it).</summary>
    private static Bitmap ToBitmap(IntPtr handle)
    {
        GetObject(handle, Marshal.SizeOf<BitmapInfo>(), out var info);
        if (info.BitsPixel != 32 || info.Bits == IntPtr.Zero) return Image.FromHbitmap(handle);
        var height = Math.Abs(info.Height);
        var bytes = new byte[info.WidthBytes * height];
        Marshal.Copy(info.Bits, bytes, 0, bytes.Length);
        // A picture with no transparency at all may say alpha 0 everywhere: then it is opaque.
        var anyAlpha = false;
        for (var i = 3; i < bytes.Length; i += 4)
            if (bytes[i] != 0) { anyAlpha = true; break; }
        if (!anyAlpha) return Image.FromHbitmap(handle);
        var bitmap = new Bitmap(info.Width, height, PixelFormat.Format32bppPArgb);
        var data = bitmap.LockBits(new Rectangle(0, 0, info.Width, height), ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb);
        // The shell's thumbnails come top row first.
        for (var y = 0; y < height; y++)
            Marshal.Copy(bytes, y * info.WidthBytes, data.Scan0 + y * data.Stride, info.Width * 4);
        bitmap.UnlockBits(data);
        return bitmap;
    }

    /// <summary>Opens a file in the program Windows has for it; a program or script is only shown in File Explorer.</summary>
    private static string Open(string path)
    {
        if (Directory.Exists(path))
        {
            Process.Start("explorer.exe", $"\"{path}\"")?.Dispose();
            return "folder";
        }
        if (!File.Exists(path)) throw new FileNotFoundException($"{Path.GetFileName(path)} is no longer there.");
        if (Runnable(path))
        {
            Downloads.Open(path, true);
            return "shown";
        }
        Process.Start(new ProcessStartInfo(path) { UseShellExecute = true })?.Dispose();
        return "opened";
    }
}
