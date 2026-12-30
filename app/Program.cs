using System.Diagnostics;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace DevStar;

internal static partial class Program
{
    /// <summary>
    /// `--profile=id` opens a profile, `--profile-picker` the "Who's using Dev Star?" window.
    /// Without either, the picker shows when there are several profiles (unless turned off),
    /// otherwise the profile used last. Web addresses open as tabs, `--new-window` and
    /// `--private` in a window of their own. `--after=pid` waits for that process first (a
    /// restart). `--office` opens Dev Star Office (`--office=docs`: one of its parts), and files
    /// given open in it. `--register` and `--unregister` are for the setup program (DefaultBrowser.cs).
    /// </summary>
    [STAThread]
    private static void Main(string[] args)
    {
        // Files by their whole path: the Dev Star that may already run has another folder of its own.
        args = [.. args.Select(a => !a.StartsWith('-') && !PageView.IsWeb(a) && File.Exists(a) ? Path.GetFullPath(a) : a)];
        string? Arg(string name) => args.FirstOrDefault(a => a.StartsWith(name + "="))?[(name.Length + 1)..];

        if (args.Contains("--register") || args.Contains("--unregister"))
        {
            DefaultBrowser.Register(args.Contains("--register"));
            return;
        }
        if (int.TryParse(Arg("--after"), out var pid))
        {
            try
            {
                using var before = Process.GetProcessById(pid);
                before.WaitForExit(10_000);
            }
            catch (ArgumentException)
            {
                // Gone already.
            }
        }

        var data = new DataFolder();
        CrashLog.Start(data.Root);
        var profiles = new Profiles(data);
        var ask = Ask.From(args);
        var wanted = Arg("--profile");
        var start = profiles.Start();
        if (profiles.Has(wanted)) data.Use(wanted!, false);
        // A link from another program does not wait for "Who's using Dev Star?".
        else data.Use(start.Id, args.Contains("--profile-picker") || (start.Picker && ask.Urls.Length == 0 && !ask.Private && !ask.Office));

        // One browser per data folder: two would overwrite each other's files.
        var name = "DevStar-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(data.Browser.ToLowerInvariant())))[..16];
        using var mine = new Mutex(true, name, out var first);
        if (!first)
        {
            Tell(name, args);
            return;
        }
        if (!data.Picker) profiles.Opened(data.Profile);
        ApplicationConfiguration.Initialize();
#if DEBUG
        // A development check fails quietly, without a box on the screen.
        if (Environment.GetEnvironmentVariable("DEVSTAR_TEST") is not null) Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
#endif
        SynchronizationContext.SetSynchronizationContext(new WindowsFormsSynchronizationContext());
        var browser = new Browser(data, profiles);
        var shell = new Shell(browser, ask);
        _ = Task.Run(() => Listen(name, asked => browser.Later(() => shell.Open(Ask.From(asked)))));
        Application.Run(shell);
        if (shell.Again) Profiles.Launch($"--after={Environment.ProcessId}", $"--profile={data.Profile}");
    }

    /// <summary>Hands what this start was asked to the Dev Star that already runs.</summary>
    private static void Tell(string name, string[] args)
    {
        // It may put its window in front: the click that started this one was for it.
        AllowSetForegroundWindow(-1);
        try
        {
            using var pipe = new NamedPipeClientStream(".", name, PipeDirection.Out, PipeOptions.CurrentUserOnly);
            pipe.Connect(5000);
            pipe.Write(JsonSerializer.SerializeToUtf8Bytes(args));
        }
        catch (Exception e) when (e is IOException or TimeoutException or UnauthorizedAccessException)
        {
            // It is closing right now.
        }
    }

    /// <summary>Hears other starts of Dev Star by the same Windows user.</summary>
    private static async Task Listen(string name, Action<string[]> asked)
    {
        while (true)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(name, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.CurrentUserOnly | PipeOptions.Asynchronous);
                await pipe.WaitForConnectionAsync();
                using var soon = new CancellationTokenSource(3000);
                var buffer = new byte[100_000];
                var n = await pipe.ReadAtLeastAsync(buffer, buffer.Length, false, soon.Token);
                if (JsonSerializer.Deserialize<string[]>(buffer.AsSpan(0, n)) is { } args) asked(args);
            }
            catch (Exception e) when (e is IOException or JsonException or OperationCanceledException)
            {
                await Task.Delay(100);
            }
        }
    }

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static partial bool AllowSetForegroundWindow(int process);
}
