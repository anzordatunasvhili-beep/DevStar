# Dev Star

A browser for Windows with the look of Sonico IDE. Pages are shown by WebView2, the
engine of Microsoft Edge that is part of Windows, so nothing large has to be downloaded.
It replaces the Electron version.

## Build and run

Needs the .NET 10 SDK and Node.js.

```
cd ui
npm install
npm run build
cd ../office
npm install
npm run build
cd ../app
dotnet build -c Release
```

The program is then `app\bin\Release\net10.0-windows\DevStar.exe`.

The VPN is a separate small program, built from the official WireGuard Go code. It needs Go
(https://go.dev/dl):

```
powershell -ExecutionPolicy Bypass -File vpn\build.ps1
```

The app build then takes `vpn\bin\devstar-vpn.exe` with it. Without it Dev Star has no VPN button.

## Dev Star Office

PDF tools, spreadsheets and documents in a window of its own, with a side bar that picks the app:

- **Dev Star PDF**, 42 tools: merge, split, compress, organize, rotate, edit, fill forms, sign,
  watermark, page numbers, protect and unlock, redact, OCR, compare and more; Word, Excel,
  PowerPoint, pictures, web pages and text made into PDFs, and PDFs made into Word, Excel,
  PowerPoint, pictures, text and PDF/A.
- **Dev Star Sheets**: spreadsheets with formulas, formatting, merged cells, filters, conditional
  formatting, data validation, pictures and frozen rows; opens and saves `.xlsx` and `.csv`.
- **Dev Star Docs**: documents with styles, lists, tables, pictures and page setup; opens and saves
  `.docx`, opens `.md`, `.txt` and web pages, and saves as PDF, web page, Markdown or text.
- **Files**: the folders of this computer in Sonico IDE's explorer, with the picked file on the
  right (the first page of a PDF, a picture) and what can be done with it; documents open in
  their app.

Files never leave the computer; only OCR downloads data, once for each language it reads.
Documents and spreadsheets are kept as they are typed. It opens from the button in the top
bar (right-click for one app), the tools menu, the new tab page, the command palette (also each
PDF tool), a finished download ("Open in Dev Star Sheets"), the Start menu, Windows' "Open with",
or `DevStar.exe --office [file…]` (`--office=pdf`, `--office=pdf/merge`, `--office=sheets`,
`--office=docs`, `--office=files`). Settings → Appearance hides its button.

## Files

The browser's Files tool (in the tools menu) and the office's Files are one explorer, Sonico IDE's:
pinned folders, the folders of Windows and the drives; new file and folder, rename (F2), cut, copy
and paste (Ctrl X, C, V), duplicate, delete to the Recycle Bin after asking, copy path, show in
File Explorer, a filter for open folders and the arrow keys. PDF, Word, Excel, CSV and PowerPoint
files open in the office; other files in the program Windows has for them. A program or a script
is never started from it, only shown in File Explorer.

The same explorer is Dev Star's file dialog, in place of Windows' one: a site's "choose a file"
(one, several or a folder, with the kinds of file the site takes and Windows' own thumbnails), Save as
for downloads, folders asked for in Settings, and Open and Save as in Dev Star Office. The engine
hands the page's file chooser to the app (`Page.setInterceptFileChooserDialog`), which asks the window's
interface (`BrowserWindow.Pick`, `ui/src/components/FilePicker.tsx`). A file the office opened from
Dev Star is saved back to it by its path. A file input in a frame from another site still gets
Windows' dialog.

## Setup program

```
powershell -ExecutionPolicy Bypass -File setup\build.ps1
```

makes `dist\DevStar-Setup-<version>.exe` (about 50 MB) with .NET inside, so the other computer
needs only Windows 10 or 11. It installs for one Windows user, without an administrator, into
`%LOCALAPPDATA%\Programs\Dev Star`. Uninstalling keeps the data unless told otherwise. The file is
not signed: SmartScreen warns about it, and security software may block it. Setup also adds
Dev Star Office to the Start menu and to "Open with" for PDF, Word, Excel, CSV and Markdown files
(it never takes over a kind of file).

An installed Dev Star looks for updates in the releases of the GitHub project named in
`app/Updates.cs`. A release counts when it is public, its tag is a higher version (`v0.3.0`)
and it has the setup file attached. The version is set in `app/DevStar.csproj`.

## How it is made

- `ui/` is the interface: React and TypeScript. `ui/src/host/` connects it to the app and
  holds the browser's own logic (history, bookmarks, downloads, permissions, tools, account).
- `app/` is the Windows program in C#: the window, the pages and what only Windows can do.
- The interface lies over the pages and has a hole where each page shows
  (`Arrange` in `app/BrowserWindow.cs`, `layout` in `ui/src/host/page.ts`).
- One process per profile holds all its windows (`app/Shell.cs`, `app/Browser.cs`). Private windows
  have an engine profile in memory. What one window changes the others hear (`ui/src/host/share.ts`).
- Saved passwords are the engine's own. It has no way to change them, so changes wait, encrypted,
  until the next start (`app/Passwords.cs`).
- The VPN (`vpn/`, `app/Vpn.cs`): `devstar-vpn.exe` is a SOCKS5 proxy on 127.0.0.1 that the engine
  sends every connection to. It connects them directly, or through a WireGuard tunnel in user space
  while the VPN is on (no driver, no administrator; only Dev Star's tabs use it). Servers are the
  person's own `.conf` files, kept encrypted with DPAPI. The engine learns of the proxy when it starts,
  so adding the first server asks for one restart. WebRTC never sends UDP around it.
- `office/` is Dev Star Office: React and TypeScript, built with Vite into `office/dist`, which the
  app serves at `https://office.devstar/` (`app/Office.cs`). Its window has the interface's
  `#office` layout (`ui/src/components/OfficeWindow.tsx`) and a taskbar button of its own. Only that
  page may ask the app for things (`/native/`: files handed over, PDFs made by the engine from
  Word files and web pages, the folders of Files); links in it open in a browser window.
- `ui/src/explorer/` is the files explorer, built into both the interface and the office
  (`@explorer` in `office/vite.config.ts`); `app/Files.cs` does its work on the files.
- `setup/` is the setup program.
- Web pages cannot talk to the app. Only the interface can.

## Data

Everything is in `%LOCALAPPDATA%\Dev Star`. On the first start, settings, bookmarks,
history, the downloads list, site permissions and profiles are read from the Electron
version in `%APPDATA%\Dev Star`. That folder is never changed.

## Development check

In a Debug build, `DEVSTAR_TEST=<script.js>` runs a script in the interface, writes its
result and a picture of the window next to it and closes. `DEVSTAR_DATA=<folder>` uses
another data folder, so a check never touches your own data.

`node tests/run.mjs` runs the tests in `tests/` this way, each with fresh data and a small site on
this computer. Windows of Dev Star open and close while they run.
