using System.Globalization;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace DevStar;

/// <summary>
/// Windows' spell checker, which the pages use too. WebView2 marks wrong words but does not
/// tell its suggestions, so they come from here.
/// </summary>
internal static class Spelling
{
    private static IEnumerable<ISpellChecker> Checkers()
    {
        var factory = (ISpellCheckerFactory)new SpellCheckerFactory();
        var languages = InputLanguage.InstalledInputLanguages.Cast<InputLanguage>().Select(l => l.Culture.Name).Prepend(CultureInfo.CurrentUICulture.Name).Append("en-US").Distinct();
        foreach (var language in languages) if (factory.IsSupported(language)) yield return factory.CreateSpellChecker(language);
    }

    public static List<string> Suggest(string word)
    {
        var all = new List<string>();
        try
        {
            foreach (var checker in Checkers())
            {
                var found = checker.Suggest(word);
                var next = new string[1];
                while (found.Next(1, next, 0) == 0) if (next[0] != word && !all.Contains(next[0])) all.Add(next[0]);
                if (all.Count > 0) break;
            }
        }
        catch (COMException)
        {
            // No dictionary: no suggestions.
        }
        return all[..Math.Min(5, all.Count)];
    }

    public static void Learn(string word)
    {
        foreach (var checker in Checkers()) checker.Add(word);
    }

    [ComImport, Guid("7AB36653-1796-484B-BDFA-E74F1DB7C1DC")]
    private class SpellCheckerFactory;

    [ComImport, Guid("8E018A9D-2415-4677-BF08-794EA61F94BB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISpellCheckerFactory
    {
        IEnumString SupportedLanguages();
        [return: MarshalAs(UnmanagedType.Bool)]
        bool IsSupported([MarshalAs(UnmanagedType.LPWStr)] string language);
        ISpellChecker CreateSpellChecker([MarshalAs(UnmanagedType.LPWStr)] string language);
    }

    [ComImport, Guid("B6FD0B71-E2BC-4653-8D05-F197E412770B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISpellChecker
    {
        [return: MarshalAs(UnmanagedType.LPWStr)]
        string LanguageTag();
        [return: MarshalAs(UnmanagedType.IUnknown)]
        object Check([MarshalAs(UnmanagedType.LPWStr)] string text);
        IEnumString Suggest([MarshalAs(UnmanagedType.LPWStr)] string word);
        void Add([MarshalAs(UnmanagedType.LPWStr)] string word);
    }
}
