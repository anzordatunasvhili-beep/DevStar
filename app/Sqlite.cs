using System.Runtime.InteropServices;

namespace DevStar;

/// <summary>The little of SQLite that is needed; it comes with Windows.</summary>
internal sealed partial class Sqlite : IDisposable
{
    private nint db;

    private Sqlite(nint db) => this.db = db;

    public static Sqlite? Open(string file, bool write)
    {
        var ok = sqlite3_open_v2(file, out var db, write ? 2 : 1, 0) == 0;
        var it = new Sqlite(db);
        if (ok)
        {
            // Whoever has it open may be about to finish.
            _ = sqlite3_busy_timeout(db, 3000);
            return it;
        }
        it.Dispose();
        return null;
    }

    /// <summary>Opens a copy of a file a running browser has open. The copy goes when `use` is done.</summary>
    public static void OnCopy(string file, Action<Sqlite> use)
    {
        if (!File.Exists(file)) return;
        var copy = Path.Combine(Path.GetTempPath(), $"devstar-{Guid.NewGuid():N}.db");
        try
        {
            using (var from = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var to = File.Create(copy)) from.CopyTo(to);
            using var db = Open(copy, false);
            if (db is not null) use(db);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // In use or not readable.
        }
        finally
        {
            File.Delete(copy);
        }
    }

    /// <summary>Runs one statement; values are text, whole numbers or bytes. False when it failed.</summary>
    public bool Run(string sql, object[] values, Action<Row>? row = null)
    {
        if (sqlite3_prepare_v2(db, sql, -1, out var query, 0) != 0) return false;
        try
        {
            for (var i = 0; i < values.Length; i++)
                _ = values[i] switch
                {
                    string s => sqlite3_bind_text(query, i + 1, s, -1, -1),
                    // An empty list of bytes would become NULL.
                    byte[] { Length: 0 } => sqlite3_bind_zeroblob(query, i + 1, 0),
                    byte[] b => sqlite3_bind_blob(query, i + 1, b, b.Length, -1),
                    var n => sqlite3_bind_int64(query, i + 1, Convert.ToInt64(n))
                };
            int step;
            while ((step = sqlite3_step(query)) == 100 /* SQLITE_ROW */) row?.Invoke(new Row(query));
            return step == 101 /* SQLITE_DONE */;
        }
        finally
        {
            _ = sqlite3_finalize(query);
        }
    }

    public void Dispose()
    {
        if (db != 0) _ = sqlite3_close(db);
        db = 0;
    }

    public readonly struct Row(nint query)
    {
        public long Number(int at) => sqlite3_column_int64(query, at);
        public string Text(int at) => Marshal.PtrToStringUTF8(sqlite3_column_text(query, at)) ?? "";

        public byte[] Bytes(int at)
        {
            var bytes = new byte[sqlite3_column_bytes(query, at)];
            if (bytes.Length > 0) Marshal.Copy(sqlite3_column_blob(query, at), bytes, 0, bytes.Length);
            return bytes;
        }
    }

    private const string Lib = "winsqlite3.dll";
    [LibraryImport(Lib, StringMarshalling = StringMarshalling.Utf8)]
    private static partial int sqlite3_open_v2(string file, out nint db, int flags, nint vfs);
    [LibraryImport(Lib)]
    private static partial int sqlite3_busy_timeout(nint db, int ms);
    [LibraryImport(Lib, StringMarshalling = StringMarshalling.Utf8)]
    private static partial int sqlite3_prepare_v2(nint db, string sql, int length, out nint query, nint tail);
    [LibraryImport(Lib, StringMarshalling = StringMarshalling.Utf8)]
    private static partial int sqlite3_bind_text(nint query, int at, string value, int length, nint keep);
    [LibraryImport(Lib)]
    private static partial int sqlite3_bind_blob(nint query, int at, byte[] value, int length, nint keep);
    [LibraryImport(Lib)]
    private static partial int sqlite3_bind_zeroblob(nint query, int at, int length);
    [LibraryImport(Lib)]
    private static partial int sqlite3_bind_int64(nint query, int at, long value);
    [LibraryImport(Lib)]
    private static partial int sqlite3_step(nint query);
    [LibraryImport(Lib)]
    private static partial long sqlite3_column_int64(nint query, int column);
    [LibraryImport(Lib)]
    private static partial nint sqlite3_column_text(nint query, int column);
    [LibraryImport(Lib)]
    private static partial nint sqlite3_column_blob(nint query, int column);
    [LibraryImport(Lib)]
    private static partial int sqlite3_column_bytes(nint query, int column);
    [LibraryImport(Lib)]
    private static partial int sqlite3_finalize(nint query);
    [LibraryImport(Lib)]
    private static partial int sqlite3_close(nint db);
}
