using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using Microsoft.Win32;

namespace DevStarSetup
{
    /// <summary>Installing and uninstalling, without any window.</summary>
    internal sealed class Work
    {
        private const string Mark = "DEVSTAR1";
        private static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

        /// <summary>The name in the Start menu and in Windows' list of apps.</summary>
        public string Name { get; set; } = "Dev Star";
        public string Folder { get; set; } = "";
        public string Program => Path.Combine(Folder, "DevStar.exe");
        public static string Self => System.Reflection.Assembly.GetExecutingAssembly().Location;

        private string AppKey => @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Name;
        private string Menu => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk");
        private string Desktop => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk");
        /// <summary>Dev Star Office, in the Start menu next to Dev Star.</summary>
        private string OfficeMenu => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + " Office.lnk");

        /// <summary>Where it is installed already, or else goes.</summary>
        public void FindFolder()
        {
            using var key = Registry.CurrentUser.OpenSubKey(AppKey);
            Folder = key?.GetValue("InstallLocation") as string ?? Path.Combine(Local, "Programs", Name);
        }

        public bool IsInstalled => File.Exists(Program);

        /// <summary>The engine: part of Windows 11, and on nearly every Windows 10.</summary>
        public static bool HasWebView2
        {
            get
            {
                const string id = @"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
                bool Has(RegistryKey root, string path)
                {
                    using var key = root.OpenSubKey(path);
                    return key?.GetValue("pv") is string v && v != "" && v != "0.0.0.0";
                }
                return Has(Registry.LocalMachine, @"SOFTWARE\WOW6432Node\" + id) || Has(Registry.LocalMachine, @"SOFTWARE\" + id) || Has(Registry.CurrentUser, @"Software\" + id);
            }
        }

        /// <summary>The Dev Stars that run from the folder; their files cannot be replaced.</summary>
        public bool IsRunning => Process.GetProcessesByName("DevStar").Any(p =>
        {
            using (p)
            {
                try
                {
                    return string.Equals(p.MainModule?.FileName, Program, StringComparison.OrdinalIgnoreCase);
                }
                catch (Exception e) when (e is InvalidOperationException || e is System.ComponentModel.Win32Exception)
                {
                    return false;
                }
            }
        });

        public void Install(bool desktop, bool update, Action<double> progress)
        {
            Check(true);
            var fresh = Folder + ".new";
            var old = Folder + ".old";
            foreach (var left in new[] { fresh, old }) Remove(left);
            Directory.CreateDirectory(fresh);
            Unpack(fresh, progress);

            // All at once: either the new version is there, or the old one still is.
            var had = Directory.Exists(Folder);
            if (had) Directory.Move(Folder, old);
            try
            {
                Directory.Move(fresh, Folder);
            }
            catch
            {
                if (had) Directory.Move(old, Folder);
                throw;
            }
            Remove(old);

            if (!update || File.Exists(Menu)) Shortcut(Menu);
            if (desktop || (update && File.Exists(Desktop))) Shortcut(Desktop);
            using var key = Registry.CurrentUser.CreateSubKey(AppKey);
            // Once (also with the update that brings the office); taken away, it stays away.
            if (!update || File.Exists(OfficeMenu) || (File.Exists(Menu) && key.GetValue("OfficeShortcut") == null)) OfficeShortcut(OfficeMenu);
            key.SetValue("OfficeShortcut", 1, RegistryValueKind.DWord);
            var version = FileVersionInfo.GetVersionInfo(Program).ProductVersion?.Split('+')[0] ?? "";
            key.SetValue("DisplayName", Name);
            key.SetValue("DisplayVersion", version);
            key.SetValue("DisplayIcon", Program);
            key.SetValue("Publisher", "Dev Star");
            key.SetValue("InstallLocation", Folder);
            key.SetValue("UninstallString", $"\"{Path.Combine(Folder, "Uninstall.exe")}\" \"--name={Name}\"");
            key.SetValue("EstimatedSize", (int)(new DirectoryInfo(Folder).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) / 1024), RegistryValueKind.DWord);
            key.SetValue("NoModify", 1, RegistryValueKind.DWord);
            key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            // So Windows can offer it as the default browser. Not for a test under another name.
            if (Name == "Dev Star") Run("--register");
        }

        public void Uninstall(bool data)
        {
            Check(false);
            if (Name == "Dev Star") Run("--unregister");
            foreach (var link in new[] { Menu, Desktop, OfficeMenu }) if (File.Exists(link) && PointsHere(link)) File.Delete(link);
            Remove(Folder);
            Registry.CurrentUser.DeleteSubKeyTree(AppKey, false);
            if (data && Name == "Dev Star") Remove(Path.Combine(Local, "Dev Star"));
        }

        /// <summary>Only a folder that is Dev Star's, or an empty one, is ever replaced or deleted.</summary>
        private void Check(bool install)
        {
            if (!Path.IsPathRooted(Folder) || Path.GetPathRoot(Folder) == Folder) throw new InvalidOperationException("That is not a folder to install in: " + Folder);
            var ours = IsInstalled && File.Exists(Path.Combine(Folder, "Uninstall.exe"));
            var free = !Directory.Exists(Folder) || !Directory.EnumerateFileSystemEntries(Folder).Any();
            if (!ours && !(install && free)) throw new InvalidOperationException(install ? "The folder has other files in it: " + Folder : "Dev Star is not installed in " + Folder);
        }

        private static void Remove(string folder)
        {
            if (!Directory.Exists(folder)) return;
            // A virus scanner may still be looking at a file.
            for (var tries = 0; ; tries++)
            {
                try
                {
                    Directory.Delete(folder, true);
                    return;
                }
                catch (Exception e) when (tries < 10 && (e is IOException || e is UnauthorizedAccessException))
                {
                    System.Threading.Thread.Sleep(300);
                }
            }
        }

        private void Run(string argument)
        {
            using var p = Process.Start(new ProcessStartInfo(Program, argument) { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
            p?.WaitForExit(15_000);
        }

        /* ---------------- The app inside this file: setup, zip, length of the zip, mark ---------------- */

        public static bool HasApp => AppStart(out _, out _);

        private static bool AppStart(out long start, out long length)
        {
            start = length = 0;
            using var self = File.OpenRead(Self);
            if (self.Length < 16) return false;
            self.Position = self.Length - 16;
            var end = new byte[16];
            if (self.Read(end, 0, 16) != 16 || Encoding.ASCII.GetString(end, 8, 8) != Mark) return false;
            length = BitConverter.ToInt64(end, 0);
            start = self.Length - 16 - length;
            return length > 0 && start > 0;
        }

        private static void Unpack(string to, Action<double> progress)
        {
            if (!AppStart(out var start, out var length)) throw new InvalidOperationException("This setup file is damaged. Download it again.");
            using var self = File.OpenRead(Self);
            using (var zip = new ZipArchive(new Part(self, start, length), ZipArchiveMode.Read))
            {
                var total = Math.Max(1, zip.Entries.Sum(e => e.Length));
                long done = 0;
                var root = Path.GetFullPath(to) + Path.DirectorySeparatorChar;
                foreach (var e in zip.Entries)
                {
                    var path = Path.GetFullPath(Path.Combine(to, e.FullName));
                    if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("This setup file is damaged. Download it again.");
                    if (e.Name == "") continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                    e.ExtractToFile(path, true);
                    progress((double)(done += e.Length) / total);
                }
            }
            // This program without the app in it uninstalls.
            self.Position = 0;
            using var uninstall = File.Create(Path.Combine(to, "Uninstall.exe"));
            var buffer = new byte[65536];
            for (var left = start; left > 0;)
            {
                var n = self.Read(buffer, 0, (int)Math.Min(buffer.Length, left));
                if (n == 0) break;
                uninstall.Write(buffer, 0, n);
                left -= n;
            }
        }

        /* ---------------- Shortcuts ---------------- */

        private static dynamic Link(string path) => ((dynamic)Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")!)!).CreateShortcut(path);

        private void Shortcut(string path)
        {
            var link = Link(path);
            link.TargetPath = Program;
            link.WorkingDirectory = Folder;
            link.IconLocation = Program + ",0";
            link.Description = "Browse the web with Dev Star";
            link.Save();
        }

        private void OfficeShortcut(string path)
        {
            var link = Link(path);
            link.TargetPath = Program;
            link.Arguments = "--office";
            link.WorkingDirectory = Folder;
            var icon = Path.Combine(Folder, "office.ico");
            link.IconLocation = (File.Exists(icon) ? icon : Program) + ",0";
            link.Description = "PDF tools, spreadsheets and documents";
            link.Save();
        }

        private bool PointsHere(string path) => string.Equals((string)Link(path).TargetPath, Program, StringComparison.OrdinalIgnoreCase);

        /// <summary>A piece of a file, as a file of its own.</summary>
        private sealed class Part : Stream
        {
            private readonly Stream file;
            private readonly long start;
            private long at;

            public Part(Stream file, long start, long length)
            {
                this.file = file;
                this.start = start;
                Length = length;
            }

            public override long Length { get; }
            public override long Position { get => at; set => at = value; }
            public override bool CanRead => true;
            public override bool CanSeek => true;
            public override bool CanWrite => false;

            public override int Read(byte[] buffer, int offset, int count)
            {
                file.Position = start + at;
                var n = file.Read(buffer, offset, (int)Math.Min(count, Length - at));
                at += n;
                return n;
            }

            public override long Seek(long offset, SeekOrigin origin) => at = offset + (origin == SeekOrigin.Begin ? 0 : origin == SeekOrigin.Current ? at : Length);
            public override void Flush() { }
            public override void SetLength(long value) => throw new NotSupportedException();
            public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        }
    }
}
