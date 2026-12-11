# Dev Star

A web browser in the Sonico style. Windows only. Separate from Sonico IDE, but
it uses the same look: the same colours, the four themes, Inter and JetBrains Mono,
and Material Symbols icons.

```
src/main/      Electron main process: the window, page security, settings, and the
               stores for history, bookmarks, downloads, site permissions; ad blocking,
               import from Chrome / Edge / Brave, device emulation
src/preload/   exposes window.sonico to the UI (the UI has no Node access)
src/renderer/  React UI: title bar, address bar, tabs, pages
src/shared/    settings, types and keyboard shortcuts used on both sides
```

## Run it

Needs Node 24+.

```powershell
npm install
npm run dev      # starts the browser with hot reload
```

`npm run build` typechecks and builds into `out`; `npm start` runs that build.

**Desktop shortcut:** `npm run shortcut` builds the app and puts a *Dev Star*
shortcut (with icon) on your Desktop and in the Start menu.

### Corporate network

If `npm install` fails with `SELF_SIGNED_CERT_IN_CHAIN`, let Node use the Windows
certificate store (verification stays on):

```powershell
$env:NODE_OPTIONS = "--use-system-ca"
npm install
```

## Layouts

Settings › Appearance › Tab layout:

- **Compact** (default): one row. Tabs sit in the title bar and the active tab *is* the
  address bar: click it (or Ctrl L) to type an address or a search. Switching tabs
  animates: the new tab grows into the address bar while the old one shrinks back.
- **Vertical**: tabs and groups in a side bar, the address bar on top. Best with many tabs.
  The button at the top of the side bar (or Ctrl Shift B) collapses it to a rail of icons.
- **Classic**: the address bar on top, tabs in a row on the page card.

The tab count button in the title bar (Ctrl Shift A) lists every tab by group, with a
search box and recently closed tabs, in every layout.

## Features

- **Address bar suggestions** as you type: what you typed, open tabs (*Switch to tab*),
  bookmarks, history (often and lately visited first), then the search engine's suggestions
  (Settings › Search engine can turn those off; only the chosen engine is asked).
- **Command palette** (Ctrl K; Ctrl Shift K inside a page): tabs in every space,
  bookmarks, history, actions, every settings section, dev servers on this computer.
- **Find in page** (Ctrl F): match count, Enter / Shift Enter or F3 / Shift F3, Esc.
- **Zoom per site:** Ctrl + / Ctrl − / Ctrl 0 or Ctrl and the mouse wheel. The address bar
  shows a site's own zoom (click it to reset); Settings › Pages lists them.
- **Page right-click menu:** links (new tab, background tab, split view, peek, copy, save),
  images (open, save, copy), video (picture in picture), text (copy, search, go to),
  text boxes (spelling suggestions, add to dictionary, undo… select all), back / forward /
  reload, bookmark, find, reader view, device mode, inspect.
- **Downloads** (Ctrl J): a title bar button with a progress ring and a panel to pause,
  resume, cancel, retry, open, show in folder. The list is kept in `downloads.json`.
- **Bookmarks:** the star in the address bar (Ctrl D) saves a page and lets you rename it or
  pick a folder; a bookmarks bar (Settings › Appearance); `devstar://bookmarks` (Ctrl Shift O)
  with search, editing and folders.
- **Ad and tracker blocking** (Ghostery's engine with EasyList / EasyPrivacy, cached for a
  week in `adblock-engine.bin`). Network requests only, so no script goes into pages. The
  shield in the address bar shows the count and allows ads on a site.
- **Site permissions ask:** camera, microphone, location and notifications ask in a bar at
  the top of the tab (Allow / Block, *Remember for this site*). Defaults per kind are
  Ask / Block / Allow; remembered decisions are listed in Settings › Site permissions.
- **Reader view** (F9): the article alone in the theme's colours, serif or sans, text size.
  The page's HTML is parsed into an inert document in the browser (nothing in it runs),
  Readability picks the article, DOMPurify cleans it, and it shows in a frame without scripts.
- **Sleeping tabs:** tabs not looked at for 30 minutes (Settings › Tabs) unload and show
  faded; they load again when you open them. Restored tabs start asleep too.
- **Spaces:** separate sets of tabs (work, home…). The space button (left of the tabs, or
  at the top of the side bar) switches, adds, renames, recolours and closes spaces; a tab's
  right-click menu moves it to another space.
- **Snapshots:** save a space's tabs and groups under a name and open them again later as a
  new space (space menu or Ctrl K).
- **Split view:** two tabs side by side (tab menu, link menu, peek, or Ctrl K). Drag the bar
  to resize, double-click it to even out; clicking a side makes it the active tab.
- **Peek:** Shift-click a link to see it in a floating card without a tab; open it as a tab
  or in split view, or Esc to close.
- **Developer tools:** F12 (or Ctrl Shift I) opens DevTools for the page; device mode
  (Ctrl Shift M) makes the page act as a phone, tablet or computer of a chosen size, with
  the same device list as Sonico IDE. The new tab page and Ctrl K list web servers running
  on this computer (common dev ports).
- **Sound:** a speaker on tabs playing sound mutes them; picture in picture from the page
  menu or Ctrl K.
- **New tab page:** most visited sites (last four weeks), dev servers, recently closed tabs,
  and a background (plain, aurora, dots).
- **Tab previews:** resting the pointer on a tab shows its title, address and a picture of
  the page as it last showed.
- **Import** (Settings › Bookmarks and import): bookmarks and up to 20,000 history visits
  from Chrome, Edge or Brave on this computer. Their files are only read (history from a
  copy, since the browser keeps it open).

## Tabs and groups

- Right-click a tab: new tab to the right, reload, duplicate, pin, add to a new or existing
  group, remove from group, close, close others, close to the right, reopen closed tab.
- **Groups** have a name and one of eight colours. Click a group label to collapse or
  expand it; double-click (or right-click › Name and colour) to edit it. Drag a tab onto a
  group, or between its tabs, to add it; drag it out to remove it.
- **Pinned** tabs come first and show only their icon.
- Middle-click closes a tab; drag tabs to reorder them.

## Profiles and signing in

Like Chrome's profiles: each person or role (Personal, Work…) has their own sign-ins to
Google, Microsoft, GitHub and other sites, their own history, bookmarks and settings.
The avatar at the right of the title bar shows whose window it is and opens the others;
Settings › Profiles lists them. With two or more profiles, "Who's using Dev Star?"
opens when the browser starts (turn off "Show on startup" there to open the last one).

- Each profile is a data folder (`%APPDATA%\Dev Star` for the first one, which keeps the
  data from before profiles; `Profiles\<id>` for the rest), listed in `profiles.json`.
- Each open profile is its own browser process (`--profile=<id>`; `--profile-picker`
  opens the picker), so sign-ins never mix. Opening a profile that is already open
  brings its window forward. A profile can only be deleted while it is closed.
- Sign-in pop-ups ("Continue with Google" and the like) open as real windows linked to
  the page, so they can report back; "Block pop-ups" lets sign-in windows through.
- Sites see a plain Chrome user agent: with "Electron" in it, Google refuses sign-in.

## History

Every page a tab shows is saved, with its title and icon, in
`%APPDATA%\Dev Star\history.json` (main records it; up to 20,000 visits).
Ctrl H, the clock button in the title bar, or Settings › History opens the history page:
visits by day, a search box, click to open (Ctrl-click or middle-click for a new tab),
remove one visit or clear it all. Settings › History can turn saving off.

## Settings

Ctrl , or the gear button opens Settings in a tab (`devstar://settings`). Changes save at
once to `%APPDATA%\Dev Star\settings.json`; a changed setting shows a Reset button.

| Section | Settings |
| --- | --- |
| Appearance | Theme (4 + match Windows), tab layout, home button, bookmarks bar, new tab page background, status bar |
| Tabs | Open link tabs next to the current one, switch to them, last tab closes the window, sleep after, previews |
| Search engine | Google, Bing, DuckDuckGo, Brave Search, Startpage, Ecosia, or a custom address with `%s`; search suggestions |
| Start and home | New tab page, continue where you left off (tabs, pins, groups), or specific pages; home page; what new tabs show |
| History | Save browsing history, open history, clear history |
| Downloads | Folder, ask where to save each file |
| Bookmarks and import | Open bookmarks; import from Chrome, Edge or Brave |
| Privacy and security | Block ads and trackers, sites allowed to show ads, HTTPS-only, Do Not Track + Global Privacy Control, block pop-up windows, clear history / cookies / cache / recently closed |
| Site permissions | Camera, microphone, location, notifications: ask, block or allow; decisions per site |
| Pages | Default page zoom, sites with their own zoom, spell check |
| System | Graphics acceleration, smooth scrolling (after a restart; the page offers one) |

## Keyboard shortcuts

These work in the browser UI and while a web page has the keyboard (the list is in
`src/shared/api.ts` and in Settings › Keyboard shortcuts).

| Keys | Action |
| --- | --- |
| Ctrl T / Ctrl W | New tab / close tab (also Ctrl F4) |
| Ctrl Shift T | Reopen the last closed tab |
| Ctrl Tab / Ctrl Shift Tab | Next / previous tab (also Ctrl PgDn / PgUp) |
| Ctrl 1…8 / Ctrl 9 | Go to that tab / the last tab |
| Ctrl K | Command palette (Ctrl Shift K while a page has the keyboard) |
| Ctrl Shift A | Search tabs |
| Ctrl F, F3 / Shift F3 | Find in page, next / previous match |
| Ctrl D | Bookmark this page |
| Ctrl Shift O | Bookmarks |
| Ctrl J | Downloads |
| Ctrl + / Ctrl − / Ctrl 0 | Zoom in / out / reset (this site) |
| F9 | Reader view |
| F12 / Ctrl Shift I | Developer tools |
| Ctrl Shift M | Device mode |
| Shift click a link | Peek |
| Ctrl H | History |
| Ctrl Shift B | Collapse or expand the tab side bar (vertical layout) |
| Ctrl L / Alt D / F6 | Address bar |
| F5 / Ctrl R | Reload |
| Alt ← / Alt → | Back / forward |
| Alt Home | Home page |
| Ctrl , | Settings |

## How it works

- **Tabs** are `<webview>` elements. Every tab stays mounted while others show, so a
  page keeps its state (scroll, forms, video) when you switch.
- **Address bar:** `example.com` opens https, `localhost:5173` and `:3000` open http
  on this machine, anything else is a search with the chosen engine.
- **Links that open a new window** open as a tab, placed and focused as Settings › Tabs
  says; a middle-click opens it in the background.
- **Security:** pages get no Node, no preload and no access to the app. They run in
  their own session (`persist:sonico-browser`, set in the webview's web preferences), may
  only load http(s), and get device permissions only as Settings › Site permissions says.
  The page right-click menu, captures and device emulation go through main, which checks
  that the page belongs to the window asking.
- **Session:** open tabs, pins, groups and spaces are saved as you go (window storage) and
  restored on start with *Continue where you left off*. Snapshots, zoom per site and the
  reader view look are kept there too.
- **Files** in `%APPDATA%\Dev Star`: `settings.json`, `history.json`, `bookmarks.json`,
  `downloads.json`, `permissions.json`, `adblock-engine.bin`.

## Icon

A bold D split by a beam of light that starts at a four-point star in the top right.
`scripts/make-logo.cjs` computes the drawing (D, beam angle, rounded corners, star)
and writes `resources/icon.svg` and `src/renderer/src/logoMark.ts`; run
`node scripts/make-logo.cjs`, then `npm run icon` to rebuild `icon.ico` and `icon.png`.
In the app (`Logo.tsx`) the mark takes the theme's ink colour.

On launch a splash plays it (`Splash.tsx`, about 2 s): the D appears whole, the star
shoots up the beam's path and the D splits open as it passes, then the star twinkles.
A click or key press skips it; with reduced motion it is not shown.
For development checks, `SONICO_USER_DATA` gives smoke runs a separate profile.

## Development check

`SONICO_SMOKE_TEST=1 npx electron .` (after a build) loads the app, reports, and quits.
`SONICO_SMOKE_JS` runs a script in the UI first (then `SONICO_SMOKE_JS2`, if set);
`SONICO_SMOKE_SHOT=<file.png>` saves a screenshot. `window.__sonico` gives such scripts the
stores.

## Milestones

1. ✅ Window and tabs: address bar, back / forward / reload, new tab page, themes
2. ✅ Settings, tab layouts (compact / vertical / classic), tab groups, pinned tabs, tab search, session restore
3. ✅ History, collapsible tab side bar, animated compact tabs
4. ✅ Suggestions, command palette, find, zoom per site, page menu, downloads, bookmarks,
   ad blocking, permission prompts, reader view, sleeping tabs, spaces, snapshots, split view,
   peek, developer tools and device mode, sound and picture in picture, new tab page,
   tab previews, import
5. ✅ Profiles, sign-in pop-ups, Dev Star logo and launch animation — released as 0.1.0 (see CHANGELOG.md)
6. Multiple windows
