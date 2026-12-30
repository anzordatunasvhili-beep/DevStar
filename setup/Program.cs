using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace DevStarSetup
{
    internal static class Program
    {
        /// <summary>
        /// Without arguments: asks and installs. As Uninstall.exe: uninstalls. `--update` installs at
        /// once and starts Dev Star again with `--profile=`; `--after=pid` waits for that process
        /// first. `--dir=` and `--name=` install somewhere else under another name, `--quiet`
        /// without a window (the exit code says how it went).
        /// </summary>
        [STAThread]
        private static int Main(string[] args)
        {
            string? Arg(string name) => args.FirstOrDefault(a => a.StartsWith(name + "="))?.Substring(name.Length + 1);
            bool Has(string name) => args.Contains(name);

            var work = new Work();
            if (Arg("--name") is { Length: > 0 } name && name.IndexOfAny(Path.GetInvalidFileNameChars()) < 0) work.Name = name;
            work.FindFolder();
            if (Arg("--dir") is { Length: > 0 } dir) work.Folder = Path.GetFullPath(dir).TrimEnd('\\');
            var uninstall = !Work.HasApp;

            // It cannot delete itself where it is: a copy in the temporary folder does the work.
            if (uninstall && !Has("--here"))
            {
                var copy = Path.Combine(Path.GetTempPath(), "DevStar-Uninstall.exe");
                File.Copy(Work.Self, copy, true);
                var folder = Arg("--dir") is null ? Path.GetDirectoryName(Work.Self)! : work.Folder;
                var start = new ProcessStartInfo(copy, $"--here \"--name={work.Name}\" \"--dir={folder}\"{(Has("--quiet") ? " --quiet" : "")}{(Has("--data") ? " --data" : "")}") { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() };
                using var p = Process.Start(start);
                if (!Has("--quiet")) return 0;
                p!.WaitForExit();
                return p.ExitCode;
            }

            if (int.TryParse(Arg("--after"), out var pid))
            {
                try
                {
                    using var before = Process.GetProcessById(pid);
                    before.WaitForExit(20_000);
                }
                catch (ArgumentException)
                {
                    // Gone already.
                }
            }

            if (Has("--quiet"))
            {
                try
                {
                    if (work.IsRunning) return 2;
                    if (uninstall) work.Uninstall(Has("--data"));
                    else work.Install(false, Has("--update"), _ => { });
                    return 0;
                }
                catch (Exception e)
                {
                    Console.Error.WriteLine(e.Message);
                    File.WriteAllText(Path.Combine(Path.GetTempPath(), "DevStar-setup-error.txt"), e.ToString());
                    return 1;
                }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupWindow(work, uninstall, Has("--update"), Arg("--profile")));
            return 0;
        }
    }

    /// <summary>One small window: what will happen, one button, a bar, done.</summary>
    internal sealed class SetupWindow : Form
    {
        private static readonly Color Ink = Color.FromArgb(0x11, 0x11, 0x11);
        private readonly Work work;
        private readonly bool uninstall;
        private readonly bool update;
        private readonly string? profile;
        private readonly Label title = new Label();
        private readonly Label text = new Label();
        private readonly CheckBox box = new CheckBox();
        private readonly Button go = new Button();
        private readonly Button other = new Button();
        private readonly Bar bar = new Bar();
        private readonly float scale;
        private bool busy;

        public SetupWindow(Work work, bool uninstall, bool update, string? profile)
        {
            this.work = work;
            this.uninstall = uninstall;
            this.update = update;
            this.profile = profile;
            scale = DeviceDpi / 96f;
            Text = uninstall ? "Uninstall Dev Star" : "Dev Star Setup";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;
            ClientSize = new Size(S(460), S(270));
            Font = new Font("Segoe UI", 9.75f);

            var logo = new PictureBox { Bounds = R(28, 28, 48, 48), SizeMode = PictureBoxSizeMode.Zoom, Image = new Icon(Icon, 256, 256).ToBitmap() };
            title.Font = new Font("Segoe UI Semibold", 15f);
            title.Bounds = R(92, 34, 340, 36);
            text.Bounds = R(28, 94, 404, 72);
            text.ForeColor = Color.FromArgb(0x4F, 0x4F, 0x4C);
            box.Bounds = R(28, 168, 404, 26);
            bar.Bounds = R(28, 176, 404, 6);
            bar.Visible = false;
            Style(go, true, R(302, 214, 130, 36));
            Style(other, false, R(162, 214, 130, 36));
            Controls.AddRange(new Control[] { logo, title, text, box, bar, go, other });
            AcceptButton = go;
            other.Text = "Cancel";
            other.Click += (_, _) => Close();
            go.Click += (_, _) => Start();

            if (uninstall)
            {
                title.Text = "Uninstall Dev Star?";
                text.Text = "The program and its shortcuts are removed. Your bookmarks, history, passwords and settings stay on this computer, so they are back if you install Dev Star again.";
                box.Text = "Delete those too, of every profile";
                go.Text = "Uninstall";
                return;
            }
            title.Text = update ? "Updating Dev Star" : work.IsInstalled ? "Dev Star is installed" : "Install Dev Star";
            text.Text = "For your Windows account, no administrator needed.\n" + work.Folder;
            box.Text = "Shortcut on the desktop";
            box.Checked = !work.IsInstalled;
            go.Text = work.IsInstalled ? "Install again" : "Install";
            if (!Work.HasWebView2)
            {
                text.Text = "Dev Star needs the WebView2 Runtime from Microsoft, which this computer does not have. Install it from Microsoft's page, then start this setup again.";
                box.Visible = false;
                go.Text = "Open the page";
            }
            if (update) Shown += (_, _) => Start();
        }

        private int S(int n) => (int)Math.Round(n * scale);
        private Rectangle R(int x, int y, int w, int h) => new Rectangle(S(x), S(y), S(w), S(h));

        private static void Style(Button b, bool main, Rectangle at)
        {
            b.Bounds = at;
            b.FlatStyle = FlatStyle.Flat;
            b.Cursor = Cursors.Hand;
            b.BackColor = main ? Ink : Color.White;
            b.ForeColor = main ? Color.White : Ink;
            b.FlatAppearance.BorderColor = main ? Ink : Color.FromArgb(0xDC, 0xDC, 0xD9);
        }

        private async void Start()
        {
            if (busy) return;
            if (!uninstall && !Work.HasWebView2)
            {
                Process.Start(new ProcessStartInfo("https://developer.microsoft.com/microsoft-edge/webview2/") { UseShellExecute = true })?.Dispose();
                Close();
                return;
            }
            busy = true;
            var extra = box.Checked;
            go.Visible = other.Visible = box.Visible = false;
            bar.Visible = true;
            try
            {
                while (await Task.Run(() => work.IsRunning))
                {
                    text.Text = "Dev Star is open. Close all its windows, of every profile, and this goes on by itself.";
                    await Task.Delay(700);
                    if (IsDisposed) return;
                }
                text.Text = uninstall ? "Removing…" : "Installing…";
                await Run(() =>
                {
                    if (uninstall) work.Uninstall(extra);
                    else work.Install(extra, update, part => BeginInvoke(new Action(() => bar.Value = part)));
                });
            }
            catch (Exception e)
            {
                title.Text = uninstall ? "Not uninstalled" : "Not installed";
                text.Text = e.Message;
                bar.Visible = false;
                go.Text = "Try again";
                go.Visible = other.Visible = true;
                busy = false;
                return;
            }
            bar.Visible = false;
            busy = false;
            if (update)
            {
                Open();
                return;
            }
            title.Text = uninstall ? "Dev Star is removed" : "Dev Star is ready";
            text.Text = uninstall ? "" : "To make it your default browser, open Settings › Start and home in Dev Star.";
            other.Text = "Close";
            other.Visible = true;
            if (uninstall)
            {
                other.Bounds = go.Bounds;
                return;
            }
            go.Text = "Open Dev Star";
            go.Visible = true;
            // From here the button opens it.
            busy = true;
            go.Click += (_, _) => Open();
        }

        /// <summary>On a thread of its own that can make shortcuts (they need COM).</summary>
        private static Task Run(Action act)
        {
            var done = new TaskCompletionSource<bool>();
            var thread = new Thread(() =>
            {
                try
                {
                    act();
                    done.SetResult(true);
                }
                catch (Exception e)
                {
                    done.SetException(e);
                }
            });
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            return done.Task;
        }

        private void Open()
        {
            Process.Start(new ProcessStartInfo(work.Program, profile is null ? "" : $"\"--profile={profile}\"") { UseShellExecute = false, WorkingDirectory = work.Folder })?.Dispose();
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            // Half an installation is no good; while it waits for Dev Star to close, it can be left.
            if (busy && bar.Visible && !text.Text.StartsWith("Dev Star is open")) e.Cancel = e.CloseReason == CloseReason.UserClosing;
        }

        private sealed class Bar : Control
        {
            private double value;

            public Bar() => DoubleBuffered = true;

            public double Value
            {
                get => value;
                set
                {
                    this.value = value;
                    Invalidate();
                }
            }

            protected override void OnPaint(PaintEventArgs e)
            {
                e.Graphics.Clear(Color.FromArgb(0xEF, 0xEF, 0xEC));
                using var ink = new SolidBrush(Ink);
                e.Graphics.FillRectangle(ink, 0, 0, (int)(Width * value), Height);
            }
        }
    }
}
