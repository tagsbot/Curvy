# Curvy

A fast, private desktop web browser — built on Chromium (Electron), with a built-in ad/tracker blocker and a free VPN/proxy layer.

![Curvy](build/icon.png)

---

## Download the installer (no coding needed)

The Windows installer is built automatically on GitHub — you don't need Node.js, VS Code or any commands.

1. Open the **Actions** tab of this repository.
2. Click the latest **Build Windows installer** run.
3. Scroll to **Artifacts** and download **Curvy-Windows**.
4. Unzip it — inside you get:
   * `Curvy-1.6.0-x64.exe` — normal installer (Start menu + desktop shortcut)
   * `Curvy-1.6.0-portable.exe` — runs without installing

> Windows SmartScreen will show *"Windows protected your PC"* the first time, because the app is not code-signed.
> Click **More info → Run anyway**. (To remove that warning permanently you need a paid code-signing certificate.)

If the Actions tab shows no run yet, open it, pick **Build Windows installer** on the left and press **Run workflow**.

---

## Features

### Browsing
- Tabs with favicons, loading spinner, audio indicator, middle-click close
- Reopen closed tab (`Ctrl+Shift+T`), duplicate, pin, mute
- Smart address bar — detects URLs vs searches, suggests from history and bookmarks
- Bookmarks + bookmarks bar, history, download manager
- Find in page, zoom, print, save page, full-page screenshot
- Session restore, private windows, right-click context menus
- Downloads with **pause, resume and cancel** (browser downloads and yt-dlp jobs)
- **Light theme by default**, with Dark and "Match Windows" in Settings
- Speed-dial new tab page built from your most visited sites

### Video downloader
A download button appears in the toolbar as soon as a video is detected on the page.

| Video type | How Curvy handles it |
|---|---|
| Direct `.mp4` / `.webm` files | Downloaded by the browser itself, with cookies — instant |
| HLS / DASH streams (`.m3u8`, `.mpd`) | Segments fetched and merged into one MP4 |
| YouTube, Vimeo, TikTok, Instagram, Facebook, X, Reddit, Twitch and ~1800 more | Handled by **yt-dlp** — pick Best / 1080p / 720p / MP3 |
| Netflix, Prime Video, Disney+ and other DRM services | Not possible — the video is encrypted (no browser can do this) |

ffmpeg is bundled with the installer. The yt-dlp helper is downloaded automatically from its
official GitHub release the first time you use it (a few MB), and can be updated or switched
off in **Settings → Video downloader**.

> Downloading videos you don't own may breach a site's terms of service or copyright.
> What you download is your responsibility.

### Documents
- **PDF viewer** — PDFs open inside Curvy instead of downloading: pages, zoom, fit, rotate, find
- **PDF editor** — add text, highlight, whiteout, draw/sign, and *replace existing text* (double-click it)
- **PDF pages** — delete, rotate, reorder, extract a page, merge another PDF
- **Spreadsheets** — open and edit .xlsx / .csv with a real grid, multiple sheets, number formats and live formulas (SUM, AVERAGE, IF, VLOOKUP, SUMIF, COUNTIF, ROUND, text functions and more); saves back to .xlsx with formulas intact
- **Word documents** — open .docx in Curvy and edit it: text, bold/italic/underline/strikethrough, colour, font size, headings and Title, alignment, bullet and numbered lists, and tables. Saving writes back into the same file, so images, headers, footers, page setup and styles you did not touch survive untouched. **Menu -> New document** starts a blank one.
- **Print preview** — detects your printers, with copies, page range, layout, paper size, margins, scale, colour and two-sided, plus Save as PDF

Word, Excel and PDF files you open from the web go straight into these editors. Turn that off under **Settings -> Documents** if you would rather download them.

### Add-ons
- **Built-in modules** — ad blocker, cookie shield, video downloader, PDF editor, Word/Excel editor and the tab sleeper are all listed at `curvy://addons` with their own switches
- **Chrome extensions** — install from a `.zip`, a `.crx`, or an unpacked folder; enable, disable and remove them from the same page
- **Catalogue** — a short, curated list of open-source add-ons fetched from their own release pages, kept in `src/main/catalogue.json` so it can be updated without a new build
- **Toolbar button** — add-ons with a popup get a button next to the menu

> Curvy is not Google Chrome, so the Chrome Web Store cannot install into it — that store only serves Chrome.
> Manifest V2 extensions and the common parts of V3 work; anything built on Google's own services (sync, account sign-in, the Web Store API, payments) does not.
> An extension can read and change every page you open, so only install ones you trust.

### Privacy & blocking
- **Ad & tracker blocker** — 250+ built-in rules, plus optional EasyList download for thousands more
- Per-site allowlist and a live "blocked on this page" counter
- Third-party cookie blocking, Do Not Track + Global Privacy Control headers
- Clear history/cookies on exit, one-click clear browsing data
- Private windows use a separate in-memory session, wiped on close
- **Zero telemetry** — Curvy sends nothing anywhere

### Security
- **Sandboxed pages** — every tab runs in its own process with no access to your files, your settings or Windows itself
- **Nothing reachable from a web page** — Curvy checks which page sent every internal message and refuses the ones that did not come from its own UI; web pages are also blocked from navigating or embedding their way into `curvy://` pages
- **No clicking through a bad certificate** — an HTTPS chain that does not verify is refused outright, with no "continue anyway"
- **HTTPS first** — plain `http` pages are upgraded, and if no secure version exists Curvy explains the risk before loading it (Settings → Security)
- **Download warnings** — anything Windows would execute (`.exe`, `.msi`, `.bat`, `.ps1`, `.scr`, …) has to be confirmed before it is kept, and again before it is opened
- **No debugging port in a release build** — a packaged Curvy refuses to start with remote debugging enabled, so nothing else on the machine can drive your signed-in browser
- **Zero telemetry** — Curvy has no server of its own and sends nothing anywhere

### Members-only mode (optional, off by default)
- **Licence keys** — signed with your own key and checked offline, so activation needs no server and no account
- **Publisher tools** at `curvy://admin` — create your signing key, issue keys with expiry dates, keep a member list
- **Policy file** — fix settings for everyone (theme, ad blocker, add-ons, HTTPS-first); members see them as locked
- **Withdraw access** — revoke a member id in the policy; Curvy also refuses a replayed older policy
- **Updates** — Curvy tells you when a new release exists and installs it when you say so, never on its own

Leave `PUBLISHER.key` empty in `src/main/config.js` and none of this exists: no activation screen, nothing contacted. Setup, and the honest limits, are in [docs/MEMBERS-AND-LICENSING.md](docs/MEMBERS-AND-LICENSING.md).

### Proxy
- **Free public proxies were removed in 1.5.0.** They were run by strangers who could read and rewrite anything that was not HTTPS — the opposite of what a privacy browser should do.
- **Your own proxy** — SOCKS5/SOCKS4/HTTP endpoint you entered yourself, e.g. from a paid VPN
- **Tor** — used if you have installed Tor on the machine yourself

### Performance
- **Tab sleeping** — idle tabs are suspended after N minutes to free RAM, and reload when you return
- Reading mode, force-dark for any site

---

## Keyboard shortcuts

| Action | Keys |
|---|---|
| New tab / close tab | `Ctrl+T` / `Ctrl+W` |
| Reopen closed tab | `Ctrl+Shift+T` |
| New window / private window | `Ctrl+N` / `Ctrl+Shift+N` |
| Focus address bar | `Ctrl+L` |
| Reload / hard reload | `Ctrl+R` / `F5` |
| Find on page | `Ctrl+F` |
| Bookmark page | `Ctrl+D` |
| History / Downloads | `Ctrl+H` / `Ctrl+J` |
| Bookmarks bar | `Ctrl+B` |
| Full-page screenshot | `Ctrl+Shift+S` |
| Zoom in / out / reset | `Ctrl++` / `Ctrl+-` / `Ctrl+0` |
| Switch tabs | `Ctrl+Tab`, `Ctrl+1…9` |
| Dev tools / fullscreen | `F12` / `F11` |

---

## Building it yourself (optional)

Only needed if you want to change the code locally.

```bash
npm install      # once
npm start        # run Curvy
npm run dist     # build Windows installer + portable exe into dist/
```

Requires Node.js 20+. `npm run dist` must run on Windows to produce `.exe` files.

---

## Project layout

```
src/
  main/            Electron main process
    main.js        app bootstrap, curvy:// protocol, downloads, permissions, shortcuts
    tabs.js        window + tab manager (WebContentsView based)
    blocker.js     ad/tracker blocking engine
    blocklist.json built-in filter list
    media.js       video detection + download engines (direct / ffmpeg / yt-dlp)
    files.js       document open/save for the PDF, Word and sheet pages
    addons.js      extension install/load/remove + catalogue
    catalogue.json curated add-on list (safe to edit)
    webrequest.js  single webRequest hub shared by every module
    print.js       print preview + printer handling
    vpn.js         proxy / Tor engine (no public proxy lists)
    security.js    sandbox presets, IPC sender checks, navigation and
                   download rules, HTTPS-first
    licence.js     offline licence keys, signed publisher policy
    updater.js     update checks against the releases page
    store.js       JSON storage (settings, history, bookmarks, downloads, session)
    ipc.js         all IPC handlers
    config.js      brand colours + defaults  <-- change branding here
  preload/
    ui.js          bridge for the browser chrome
    page.js        bridge for curvy:// pages + reading mode
  renderer/
    ui/            the browser chrome (tabs, toolbar, sidebar, panels)
    pages/         curvy://newtab, history, bookmarks, downloads, settings,
                   about, pdf, doc, sheet, print, addons, activate,
                   admin, insecure
```

## Member portal

`portal/` is the site behind **curvy.nisar.me**: invite-code
registration, sign-in, a gated installer download and one licence key
per member, plus an admin panel for codes, members, keys and builds.
Plain PHP 8 and MySQL, so it uploads straight to ordinary hosting.
Setup and the limits are in [portal/README.md](portal/README.md).

The signing key stays on your own machine: keys are generated in
`curvy://admin` as a batch and uploaded to the portal, which only
hands them out.

## Signing the installer

Windows warns about any installer it does not recognise. Curvy ships
two free ways to fix that:

- **For a closed group** — create your own certificate once with
  `scripts/make-cert.ps1`, sign each release with `scripts/sign.ps1`,
  and give members `curvy-public.cer` plus
  [docs/MEMBER-INSTALL.md](docs/MEMBER-INSTALL.md). After a one-time
  install they stop seeing "Unknown publisher".
- **For a public release** — apply to the SignPath Foundation's free
  programme for open-source projects. The policy page they require is
  [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).

What each route does and does not achieve, including why SmartScreen is
a separate problem from the signature, is written out in
[docs/CODE-SIGNING.md](docs/CODE-SIGNING.md).

The signing key never belongs in this repository or in CI secrets.

## Theme

Curvy uses the **Convezy** palette: indigo `#4F46E5`, rail `#1E1B4B`, slate neutrals.
All colours live in `src/renderer/ui/style.css`, `src/renderer/pages/pages.css` and `src/main/config.js`.

---

© 2026 Nisar — [nisar.me](https://nisar.me) · MIT licensed
