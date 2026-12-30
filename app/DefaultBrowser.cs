using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace DevStar;

/// <summary>
/// Makes Windows know Dev Star as a browser, so it can be chosen for links, and Dev Star Office
/// as an app for documents (in "Open with"). Only for this Windows user. Choosing either is up to
/// the person, in Windows' settings.
/// </summary>
internal static class DefaultBrowser
{
    private const string Name = "Dev Star";
    private const string Link = "DevStarURL";
    private const string Client = @"Software\Clients\StartMenuInternet\" + Name;
    /// <summary>The kinds of document, as DevStarOffice.pdf and so on.</summary>
    private const string Document = "DevStarOffice";
    private static readonly (string Ext, string Kind)[] Documents = [(".pdf", "PDF document"), (".docx", "Word document"), (".xlsx", "Excel workbook"), (".csv", "CSV file"), (".md", "Markdown document")];

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

    public static bool IsDefault
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice");
            return key?.GetValue("ProgId") as string == Link;
        }
    }

    /// <summary>Lists this copy as a browser and opens the page of Windows' settings to choose it.</summary>
    public static void Choose()
    {
        Register(true);
        Process.Start(new ProcessStartInfo("ms-settings:defaultapps?registeredAppUser=" + Uri.EscapeDataString(Name)) { UseShellExecute = true })?.Dispose();
    }

    public static void Register(bool on)
    {
        using var root = Registry.CurrentUser;
        if (!on)
        {
            // Another copy of Dev Star may have taken its place.
            using (var open = root.OpenSubKey(Client + @"\shell\open\command")) if (open?.GetValue("") as string != $"\"{Environment.ProcessPath}\"") return;
            root.DeleteSubKeyTree(Client, false);
            root.DeleteSubKeyTree(@"Software\Classes\" + Link, false);
            foreach (var (ext, _) in Documents)
            {
                root.DeleteSubKeyTree(@"Software\Classes\" + Document + ext, false);
                using var with = root.OpenSubKey($@"Software\Classes\{ext}\OpenWithProgids", true);
                with?.DeleteValue(Document + ext, false);
            }
            using (var apps = root.OpenSubKey(@"Software\RegisteredApplications", true)) apps?.DeleteValue(Name, false);
            SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0, IntPtr.Zero, IntPtr.Zero);
            return;
        }
        var exe = Environment.ProcessPath!;
        void Set(string key, string name, string value)
        {
            using var k = root.CreateSubKey(key);
            k.SetValue(name, value);
        }
        var link = @"Software\Classes\" + Link;
        Set(link, "", "Web page (Dev Star)");
        Set(link, "URL Protocol", "");
        Set(link + @"\DefaultIcon", "", $"\"{exe}\",0");
        Set(link + @"\shell\open\command", "", $"\"{exe}\" \"%1\"");
        Set(Client, "", Name);
        Set(Client + @"\DefaultIcon", "", $"\"{exe}\",0");
        Set(Client + @"\shell\open\command", "", $"\"{exe}\"");
        Set(Client + @"\Capabilities", "ApplicationName", Name);
        Set(Client + @"\Capabilities", "ApplicationDescription", "A browser for developers.");
        Set(Client + @"\Capabilities", "ApplicationIcon", $"\"{exe}\",0");
        Set(Client + @"\Capabilities\StartMenu", "StartMenuInternet", Name);
        Set(Client + @"\Capabilities\URLAssociations", "http", Link);
        Set(Client + @"\Capabilities\URLAssociations", "https", Link);
        // Dev Star Office in "Open with" for documents; Windows' default stays what it was.
        var icon = Path.Combine(AppContext.BaseDirectory, "office.ico");
        foreach (var (ext, kind) in Documents)
        {
            var id = Document + ext;
            var key = @"Software\Classes\" + id;
            Set(key, "", $"{kind} (Dev Star Office)");
            Set(key + @"\DefaultIcon", "", $"\"{icon}\",0");
            Set(key + @"\Application", "ApplicationName", "Dev Star Office");
            Set(key + @"\Application", "ApplicationIcon", $"\"{icon}\",0");
            Set(key + @"\shell\open\command", "", $"\"{exe}\" --office \"%1\"");
            Set($@"Software\Classes\{ext}\OpenWithProgids", id, "");
            Set(Client + @"\Capabilities\FileAssociations", ext, id);
        }
        Set(@"Software\RegisteredApplications", Name, Client + @"\Capabilities");
        SHChangeNotify(0x08000000 /* SHCNE_ASSOCCHANGED */, 0, IntPtr.Zero, IntPtr.Zero);
    }
}
