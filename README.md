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
   * `Curvy-1.3.0-x64.exe` — normal installer (Start menu + desktop shortcut)
   * `Curvy-1.3.0-portable.exe` — runs without installing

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
- **Print preview** — detects your printers, with copies, page range, layout, paper size, margins, scale, colour and two-sided, plus Save as PDF

### Privacy & blocking
- **Ad & tracker blocker** — 250+ built-in rules, plus optional EasyList download for thousands more
- Per-site allowlist and a live "blocked on this page" counter
- Third-party cookie blocking, Do Not Track + Global Privacy Control headers
- Clear history/cookies on exit, one-click clear browsing data
- Private windows use a separate in-memory session, wiped on close
- **Zero telemetry** — Curvy sends nothing anywhere

### Free VPN / proxy
A real VPN needs paid servers, so Curvy gives you the practical part — changing your IP — for free, three ways:

| Mode | What it does |
|---|---|
| **Free** | Fetches public SOCKS5 proxy lists, speed-tests them and connects to the fastest working one |
| **Tor** | Routes through the Tor network if the Tor Browser is installed on your PC |
| **Custom** | Any SOCKS4/SOCKS5/HTTP proxy or paid VPN endpoint you own |

Public proxies are run by strangers: great for unblocking a site or hiding your IP, **not** for banking or logging into important accounts.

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
    files.js       document open/save for the PDF and sheet pages
    print.js       print preview + printer handling
    vpn.js         proxy / free-server / Tor engine
    store.js       JSON storage (settings, history, bookmarks, downloads, session)
    ipc.js         all IPC handlers
    config.js      brand colours + defaults  <-- change branding here
  preload/
    ui.js          bridge for the browser chrome
    page.js        bridge for curvy:// pages + reading mode
  renderer/
    ui/            the browser chrome (tabs, toolbar, sidebar, panels)
    pages/         curvy://newtab, history, bookmarks, downloads, settings, about
```

## Theme

Curvy uses the **Convezy** palette: indigo `#4F46E5`, rail `#1E1B4B`, slate neutrals.
All colours live in `src/renderer/ui/style.css`, `src/renderer/pages/pages.css` and `src/main/config.js`.

---

© 2026 Nisar — [nisar.me](https://nisar.me) · MIT licensed
