namespace DevStar;

/// <summary>Writes down what went wrong, on this computer only: crashes.log in the data folder.</summary>
internal static class CrashLog
{
    private static string file = "";

    public static string FilePath => file;

    public static void Start(string folder)
    {
        file = Path.Combine(folder, "crashes.log");
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Add("app", e.ExceptionObject.ToString() ?? "");
        TaskScheduler.UnobservedTaskException += (_, e) => Add("task", e.Exception.ToString());
        // A fault in one click does not end the browser; it is written down and the rest goes on.
        Application.ThreadException += (_, e) => Add("window", e.Exception.ToString());
    }

    public static void Add(string where, string text)
    {
        try
        {
            // Old ones go when the file gets long.
            if (File.Exists(file) && new FileInfo(file).Length > 500_000) File.Move(file, file + ".old", true);
            File.AppendAllText(file, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {Application.ProductVersion.Split('+')[0]} {where}\r\n{(text.Length > 8000 ? text[..8000] : text)}\r\n\r\n");
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            // Nowhere to write it.
        }
    }
}
