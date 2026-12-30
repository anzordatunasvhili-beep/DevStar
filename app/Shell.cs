namespace DevStar;

/// <summary>The running app: opens the windows and ends with the last one.</summary>
internal sealed class Shell : ApplicationContext
{
    private readonly Browser main;
    private Browser? hidden;
    private bool closing;

    /// <summary>Start again after closing.</summary>
    public bool Again { get; private set; }

    public Shell(Browser main, Ask ask)
    {
        this.main = main;
        Connect(main);
        Open(ask);
    }

    private void Connect(Browser b)
    {
        b.Open = (start, secret) => Open(secret ? Hidden() : main, start);
        b.Quit = Quit;
        b.Others = () => b == main ? hidden?.Windows ?? [] : main.Windows;
    }

    private Browser Hidden()
    {
        if (hidden is not null) return hidden;
        hidden = new Browser(main.Data, main.Profiles, main);
        Connect(hidden);
        return hidden;
    }

    /// <summary>Does what a start of Dev Star asks: opens links, a window, the office, or comes forward.</summary>
    public void Open(Ask ask)
    {
        if (ask.Office && !main.Data.Picker)
        {
            BrowserWindow.OpenOffice(main, ask.Files ?? [], ask.Part);
            if (ask.Urls.Length == 0) return;
        }
        // Links go to a browser window, not to the office's.
        var last = main.Windows.LastOrDefault(w => !w.IsApp);
        if (ask.Private && !main.Data.Picker) Open(Hidden(), new WindowStart(Urls: ask.Urls));
        else if (last is null) Open(main, new WindowStart(Restore: true, Urls: ask.Urls));
        else if (ask.NewWindow) Open(main, new WindowStart(Urls: ask.Urls));
        else
        {
            last.ComeForward();
            last.OpenUrls(ask.Urls);
        }
    }

    private BrowserWindow Open(Browser b, WindowStart start)
    {
        var window = new BrowserWindow(b, start);
        b.Windows.Add(window);
        window.Activated += (_, _) =>
        {
            b.Windows.Remove(window);
            b.Windows.Add(window);
        };
        window.FormClosed += (_, _) =>
        {
            b.Windows.Remove(window);
            if (b.Windows.Count == 0)
            {
                b.End();
                if (b == hidden) hidden = null;
            }
            if (main.Windows.Count == 0 && hidden is null) ExitThread();
        };
        window.Show();
        return window;
    }

    private void Quit(bool again)
    {
        if (closing) return;
        closing = true;
        Again = again;
        foreach (var w in main.Windows.Concat(hidden?.Windows ?? []).ToList()) w.CloseForRestart();
    }
}
