'use strict';
const { ipcMain: rawIpc, app, shell, session, dialog, webContents } = require('electron');
const path = require('path');
const fs = require('fs');
const { BRAND, SEARCH_ENGINES } = require('./config');
const store = require('./store');
const blocker = require('./blocker');
const vpn = require('./vpn');
const media = require('./media');
const files = require('./files');
const printer = require('./print');
const addons = require('./addons');
const tabsmod = require('./tabs');
const security = require('./security');
const licence = require('./licence');
const updater = require('./updater');

/* Every handler below is registered through this guard, so a web page
   that somehow gets hold of the bridge still cannot call any of them.
   See security.js - the check is on the URL of the frame that sent the
   message, not on anything the renderer claims about itself. */
const ipcMain = security.guardIpc(rawIpc);

/* The publisher can fix some settings for everyone. Applying the
   policy writes those values into the store and the UI shows them as
   locked, so a member cannot drift away from them. */
function applyPolicy() {
  const forced = licence.forcedSettings();
  if (!forced || !Object.keys(forced).length) return;
  store.setSettings(forced);
  if (forced.theme) {
    try { require('electron').nativeTheme.themeSource = forced.theme; } catch (e) {}
  }
  tabsmod.allWindows().forEach((w) => {
    if (!w.ui.webContents.isDestroyed()) w.ui.webContents.send('curvy:settings', store.getSettings());
  });
}

function win(event) {
  return tabsmod.windowFor(event.sender) || tabsmod.focusedWindow();
}
function activeTab(event) {
  const w = win(event);
  return w ? w.activeTab : null;
}
function broadcastAll(channel, payload) {
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed()) { try { wc.send(channel, payload); } catch (e) {} }
  }
}
function refreshAll() {
  for (const w of tabsmod.allWindows()) w.broadcast();
}

function register() {
  /* ----------------------------- tabs ----------------------------- */
  ipcMain.handle('tab:new', (e, url, background) => { const w = win(e); w && w.newTab(url, { background }); });
  ipcMain.handle('tab:close', (e, id) => { const w = win(e); w && w.closeTab(id || (w.activeId)); });
  ipcMain.handle('tab:activate', (e, id) => { const w = win(e); w && w.activate(id); });
  ipcMain.handle('tab:move', (e, id, index) => { const w = win(e); w && w.moveTab(id, index); });
  ipcMain.handle('tab:reopen', (e) => { const w = win(e); w && w.reopenClosed(); });
  ipcMain.handle('tab:cycle', (e, dir) => { const w = win(e); w && w.cycleTab(dir); });
  ipcMain.handle('tab:sleep', (e, id) => {
    const w = win(e); if (!w) return;
    const t = w.tabs.get(id || w.activeId); t && t.sleepNow();
  });
  ipcMain.handle('tab:mute', (e, id) => {
    const w = win(e); if (!w) return;
    const t = w.tabs.get(id || w.activeId); if (t) { t.setMuted(!t.muted); w.broadcast(); }
  });
  ipcMain.handle('tab:dark', (e) => {
    const t = activeTab(e); if (!t) return;
    t.applyDarkMode(!t.darkMode);
    const w = win(e); w && w.broadcast();
  });
  ipcMain.handle('tab:reader', (e) => {
    const t = activeTab(e); if (!t) return;
    t.toggleReader();
    const w = win(e); w && w.broadcast();
  });
  ipcMain.handle('tab:pin', (e, id) => {
    const w = win(e); if (!w) return;
    const t = w.tabs.get(id || w.activeId); if (t) { t.pinned = !t.pinned; w.broadcast(); }
  });
  ipcMain.handle('tab:duplicate', (e, id) => {
    const w = win(e); if (!w) return;
    const t = w.tabs.get(id || w.activeId); if (t) w.newTab(t.url, { background: true });
  });

  /* -------------------------- navigation -------------------------- */
  ipcMain.handle('nav:go', (e, input) => {
    const w = win(e);
    const t = activeTab(e);
    if (!t) return;
    const target = tabsmod.normalizeInput(String(input || ''));
    t.navigate((w && w.gated(target)) || target);
  });
  ipcMain.handle('nav:back', (e) => { const t = activeTab(e); t && t.back(); });
  ipcMain.handle('nav:forward', (e) => { const t = activeTab(e); t && t.forward(); });
  ipcMain.handle('nav:reload', (e, hard) => { const t = activeTab(e); t && t.reload(hard); });
  ipcMain.handle('nav:stop', (e) => { const t = activeTab(e); t && t.stop(); });
  ipcMain.handle('nav:home', (e) => { const t = activeTab(e); t && t.navigate(store.getSettings().homepage); });
  ipcMain.handle('nav:zoom', (e, delta) => { const t = activeTab(e); return t ? t.setZoom(delta) : 100; });

  /* ------------------------------ ui ------------------------------ */
  ipcMain.handle('ui:chrome', (e, metrics) => { const w = win(e); w && w.setChrome(metrics); });
  ipcMain.handle('ui:overlay', (e, on) => { const w = win(e); w && w.setOverlay(on); });
  ipcMain.handle('ui:find', (e, text, opts) => { const w = win(e); w && w.find(text, opts); });
  ipcMain.handle('ui:find-open', (e, open) => {
    const w = win(e); if (!w) return;
    w.findOpen = !!open;
    if (!open) w.stopFind();
    w.layout();
  });
  ipcMain.handle('ui:devtools', (e) => {
    const t = activeTab(e);
    if (t && !t.sleeping) t.webContents.openDevTools({ mode: 'bottom' });
  });
  ipcMain.handle('ui:print', (e) => {
    const w = win(e);
    if (!w) return;
    const t = w.activeTab;
    if (!t || t.sleeping) return;
    printer.requestFor(t.wcId);
    w.newTab('curvy://print');
  });
  ipcMain.handle('ui:screenshot', (e, full) => { const w = win(e); return w ? w.screenshot(full) : { ok: false }; });
  ipcMain.handle('ui:save-page', (e) => { const w = win(e); w && w.savePage(); });

  /* ---------------------------- window ---------------------------- */
  ipcMain.handle('win:minimize', (e) => { const w = win(e); w && w.win.minimize(); });
  ipcMain.handle('win:maximize', (e) => {
    const w = win(e); if (!w) return;
    w.win.isMaximized() ? w.win.unmaximize() : w.win.maximize();
  });
  ipcMain.handle('win:close', (e) => { const w = win(e); w && w.win.close(); });
  ipcMain.handle('win:new', (e, priv) => { tabsmod.createWindow({ incognito: !!priv }); });

  /* --------------------------- bookmarks -------------------------- */
  ipcMain.handle('bookmark:toggle', (e) => {
    const t = activeTab(e); if (!t) return false;
    const on = store.isBookmarked(t.url);
    on ? store.removeBookmark(t.url) : store.addBookmark({ url: t.url, title: t.title });
    refreshAll();
    broadcastAll('curvy:bookmarks', store.getBookmarks());
    return !on;
  });
  ipcMain.handle('bookmark:list', () => store.getBookmarks());
  ipcMain.handle('bookmark:add', (e, bm) => { store.addBookmark(bm); refreshAll(); broadcastAll('curvy:bookmarks', store.getBookmarks()); return store.getBookmarks(); });
  ipcMain.handle('bookmark:remove', (e, idOrUrl) => {
    const list = store.removeBookmark(idOrUrl);
    refreshAll();
    broadcastAll('curvy:bookmarks', list);
    return list;
  });

  /* ---------------------------- history --------------------------- */
  ipcMain.handle('history:list', (e, q) => {
    const list = store.getHistory();
    if (!q) return list.slice(0, 500);
    const needle = String(q).toLowerCase();
    return list.filter((h) => (h.title || '').toLowerCase().includes(needle) || h.url.toLowerCase().includes(needle)).slice(0, 500);
  });
  ipcMain.handle('history:remove', (e, key) => store.removeHistory(key));
  ipcMain.handle('history:clear', () => { store.clearHistory(); return []; });

  /* --------------------------- downloads -------------------------- */
  ipcMain.handle('downloads:list', () => store.getDownloads());
  ipcMain.handle('downloads:clear', () => { store.clearDownloads(); broadcastAll('curvy:downloads', []); return []; });
  ipcMain.handle('download:open', (e, file) => {
    /* only files Curvy itself downloaded, and never an installer
       without asking first */
    const known = store.getDownloads().some((d) => d.path && d.path === file);
    if (!known) return { ok: false, error: 'Curvy did not download this file' };
    if (security.isRiskyDownload(file)) {
      const w = win(e);
      const choice = dialog.showMessageBoxSync(w ? w.win : null, {
        type: 'warning',
        buttons: ['Cancel', 'Open anyway'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: 'This file can run programs on your PC',
        message: require('path').basename(file),
        detail: 'Opening it will let it change files and settings on this computer. Only do this if you trust where it came from.'
      });
      if (choice !== 1) return { ok: false, cancelled: true };
    }
    shell.openPath(file);
    return { ok: true };
  });
  ipcMain.handle('download:control', (e, id, action) => {
    // a browser download first, then a yt-dlp / ffmpeg job
    let handled = false;
    try { handled = require('./main').controlDownload(id, action); } catch (err) { handled = false; }
    if (!handled) {
      if (action === 'pause') handled = media.pause(id);
      else if (action === 'resume') handled = media.resume(id);
      else if (action === 'cancel') handled = media.cancel(id);
    }
    broadcastAll('curvy:downloads', store.getDownloads());
    return { ok: handled };
  });
  ipcMain.handle('download:show', (e, file) => shell.showItemInFolder(file));

  /* ---------------------------- settings -------------------------- */
  ipcMain.handle('settings:get', () => ({
    settings: store.getSettings(),
    locked: Object.keys(licence.forcedSettings()),
    licence: licence.status(),
    engines: SEARCH_ENGINES,
    brand: BRAND,
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    blocker: blocker.stats(),
    vpn: vpn.status(),
    userData: app.getPath('userData')
  }));
  ipcMain.handle('settings:set', (e, patch) => {
    const forced = licence.forcedSettings();
    for (const k of Object.keys(forced)) {
      if (k in (patch || {})) delete patch[k];      // the publisher decides this one
    }
    const s = store.setSettings(patch);
    if (patch && patch.extensionsEnabled !== undefined) {
      if (patch.extensionsEnabled) addons.enableAll();
      else addons.disableAll();
    }
    if (patch && patch.theme) {
      const { nativeTheme } = require('electron');
      nativeTheme.themeSource = patch.theme === 'system' ? 'system' : patch.theme;
    }
    refreshAll();
    broadcastAll('curvy:settings', s);
    return s;
  });

  /* -------------------------- suggestions ------------------------- */
  ipcMain.handle('suggest', (e, q) => store.suggest(q));
  ipcMain.handle('topsites', () => store.getTopSites(10));

  /* ---------------------------- privacy --------------------------- */
  ipcMain.handle('privacy:clear', async (e, what) => {
    const opts = what || { history: true, cookies: true, cache: true };
    if (opts.history) store.clearHistory();
    if (opts.downloads) store.clearDownloads();
    const storages = [];
    if (opts.cookies) storages.push('cookies');
    if (opts.cache) storages.push('filesystem', 'indexdb', 'localstorage', 'shadercache', 'websql', 'serviceworkers', 'cachestorage');
    try {
      if (storages.length) await session.defaultSession.clearStorageData({ storages });
      if (opts.cache) await session.defaultSession.clearCache();
    } catch (err) { /* ignore */ }
    refreshAll();
    return { ok: true };
  });

  /* ---------------------------- adblock --------------------------- */
  ipcMain.handle('adblock:stats', () => blocker.stats());
  ipcMain.handle('adblock:toggle-site', (e, host, allow) => {
    const list = blocker.toggleSite(host, allow);
    const t = activeTab(e);
    if (t && !t.sleeping) t.reload();
    refreshAll();
    return list;
  });
  ipcMain.handle('adblock:update', async () => {
    const r = await blocker.updateFilters();
    refreshAll();
    return r;
  });

  /* ------------------------------ vpn ----------------------------- */
  ipcMain.handle('vpn:status', () => vpn.status());
  ipcMain.handle('vpn:set', async (e, mode, cfg) => {
    const r = await vpn.setMode(mode, cfg);
    refreshAll();
    return r;
  });
  ipcMain.handle('vpn:ip', () => vpn.currentIP());

  /* ------------------------- video downloader ---------------------- */
  ipcMain.handle('media:list', (e) => {
    const w = win(e);
    const t = w && w.activeTab;
    if (!t || t.sleeping) return [];
    return media.listFor(t.wcId, t.url, t.title);
  });

  ipcMain.handle('media:helper', () => media.helperStatus());
  ipcMain.handle('media:update-helper', () => media.updateYtdlp());
  ipcMain.handle('media:cancel', (e, id) => media.cancel(id));

  ipcMain.handle('media:download', async (e, item, quality) => {
    const w = win(e);
    const t = w && w.activeTab;
    const pageUrl = t ? t.url : '';
    const sender = e.sender;
    const notify = (p) => { if (!sender.isDestroyed()) sender.send('curvy:media-progress', p); };

    if (!item) return { ok: false, error: 'Nothing to download' };

    if (item.engine === 'yt-dlp' || item.kind === 'site') {
      if (!store.getSettings().ytdlpEnabled) {
        return { ok: false, error: 'The yt-dlp helper is turned off in Settings' };
      }
      return media.downloadWithYtdlp(item.url, quality || 'best', broadcastAll, notify);
    }

    if (item.engine === 'ffmpeg' || item.kind === 'hls' || item.kind === 'dash') {
      return media.downloadStreamAuto(Object.assign({ title: t && t.title }, item), pageUrl, broadcastAll, notify);
    }

    // plain file: let the browser session download it (keeps cookies + our progress UI)
    if (t && !t.sleeping) {
      t.webContents.downloadURL(item.url);
      return { ok: true, direct: true };
    }
    return { ok: false, error: 'No active tab' };
  });

  /* --------------------------- documents --------------------------- */
  ipcMain.handle('file:open', async (e, kind) => {
    const w = win(e);
    const r = await files.openDialog(w ? w.win : null, kind);
    if (r.ok && w) {
      const t = w.activeTab;
      if (t && (t.url === 'curvy://newtab/' || t.url === 'curvy://newtab')) t.navigate(r.url);
      else w.newTab(r.url);
    }
    return r;
  });

  ipcMain.handle('file:read', async (e, src) => {
    const w = win(e);
    return files.readSource(src, w ? w.session : null);
  });

  ipcMain.handle('file:save', async (e, payload) => {
    const w = win(e);
    return files.saveFile(w ? w.win : null, payload || {});
  });

  ipcMain.handle('file:reveal', (e, p) => files.revealFile(p));
  ipcMain.handle('file:open-external', (e, p) => files.openExternally(p));
  ipcMain.handle('file:open-in-curvy', (e, p) => {
    const w = win(e);
    if (!w || !p) return { ok: false };
    files.allow(p);
    w.newTab(files.pageFor(p));
    return { ok: true };
  });

  /* ----------------------------- print ---------------------------- */
  ipcMain.handle('print:open', (e) => {
    const w = win(e);
    if (!w) return { ok: false };
    const t = w.activeTab;
    if (!t || t.sleeping) return { ok: false, error: 'Nothing to print' };
    printer.requestFor(t.wcId);
    w.newTab('curvy://print');
    return { ok: true };
  });
  ipcMain.handle('print:open-for', (e) => {
    // an internal page (PDF viewer, sheet) asking to print itself
    const w = win(e);
    if (!w) return { ok: false };
    printer.requestFor(e.sender.id);
    w.newTab('curvy://print');
    return { ok: true };
  });
  ipcMain.handle('tab:close-self', (e) => {
    for (const w of tabsmod.allWindows()) {
      for (const t of w.tabs.values()) {
        if (t.view && t.wcId === e.sender.id) { w.closeTab(t.id); return { ok: true }; }
      }
    }
    return { ok: false };
  });
  ipcMain.handle('print:list', (e) => printer.listPrinters(e.sender));
  ipcMain.handle('print:preview', (e, opts) => printer.preview(e.sender.id, opts));
  ipcMain.handle('print:send', (e, opts) => printer.send(e.sender.id, opts));
  ipcMain.handle('print:target', (e) => printer.targetInfo(e.sender.id));

  /* ----------------------------- add-ons -------------------------- */
  ipcMain.handle('addons:list', () => ({
    enabled: store.getSettings().extensionsEnabled !== false,
    addons: addons.list(),
    catalogue: addons.catalogue(),
    dir: addons.dir()
  }));
  ipcMain.handle('addons:install-file', async (e) => addons.installFromFile(win(e) && win(e).win));
  ipcMain.handle('addons:install-folder', async (e) => addons.installFromFolder(win(e) && win(e).win));
  ipcMain.handle('addons:install-url', async (e, url, name) => addons.installFromUrl(url, name));
  ipcMain.handle('addons:install-catalogue', async (e, id) => addons.installFromCatalogue(id));
  ipcMain.handle('addons:refresh-catalogue', async () => addons.refreshCatalogue());
  ipcMain.handle('addons:toggle', async (e, slug, on) => addons.setEnabled(slug, on));
  ipcMain.handle('addons:remove', (e, slug) => addons.remove(slug));
  ipcMain.handle('addons:buttons', () => addons.withButtons());
  ipcMain.handle('addons:open-page', (e, slug, which) => {
    const url = addons.pageUrl(slug, which);
    if (!url) return { ok: false, error: 'This add-on has no such page' };
    const w = win(e);
    if (!w) return { ok: false };
    if (which === 'options') { w.newTab(url); return { ok: true }; }
    w.showAddonPopup(slug, url);
    return { ok: true };
  });
  ipcMain.handle('addons:close-popup', (e) => {
    const w = win(e);
    if (w) w.hideAddonPopup();
    return { ok: true };
  });
  ipcMain.handle('addons:folder', () => { shell.openPath(addons.dir()); });

  /* ----------------------------- security ------------------------- */
  ipcMain.handle('security:allow-http', (e, url) => {
    try { security.allowHttpFor(new URL(url).hostname); return { ok: true }; }
    catch (err) { return { ok: false, error: 'bad url' }; }
  });
  ipcMain.handle('security:report', () => ({
    settings: store.getSettings(),
    blockedCalls: security.blockedCalls(),
    sandboxed: true
  }));

  /* ----------------------------- licence -------------------------- */
  ipcMain.handle('licence:status', () => licence.status());
  ipcMain.handle('licence:activate', (e, key) => {
    const r = licence.activate(key);
    if (r.ok) {
      licence.refreshPolicy().then((p) => { if (p.ok) applyPolicy(); }).catch(() => {});
      tabsmod.allWindows().forEach((w) => w.broadcast());
    }
    return r;
  });
  ipcMain.handle('licence:deactivate', () => licence.deactivate());
  ipcMain.handle('licence:refresh-policy', async () => {
    const r = await licence.refreshPolicy();
    if (r.ok) applyPolicy();
    return r;
  });

  /* publisher tooling - useless without the private key */
  ipcMain.handle('admin:keypair', () => licence.generateKeypair());
  ipcMain.handle('admin:public-from-private', (e, priv) => {
    try { return { ok: true, publicKey: licence.publicFromPrivate(priv) }; }
    catch (err) { return { ok: false, error: 'That is not a valid Curvy private key.' }; }
  });
  ipcMain.handle('admin:issue', (e, priv, claims) => {
    try { return { ok: true, key: licence.issueKey(priv, claims) }; }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('admin:sign-policy', (e, priv, policyObj) => {
    try { return { ok: true, json: licence.signPolicy(priv, policyObj) }; }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('admin:save-text', async (e, name, text) => {
    const w = win(e);
    const res = await dialog.showSaveDialog(w ? w.win : null, { defaultPath: name });
    if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
    try { fs.writeFileSync(res.filePath, text, 'utf8'); return { ok: true, path: res.filePath }; }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('admin:load-text', async (e) => {
    const w = win(e);
    const res = await dialog.showOpenDialog(w ? w.win : null, { properties: ['openFile'] });
    if (res.canceled || !res.filePaths.length) return { ok: false, cancelled: true };
    try { return { ok: true, text: fs.readFileSync(res.filePaths[0], 'utf8'), path: res.filePaths[0] }; }
    catch (err) { return { ok: false, error: err.message }; }
  });

  /* ----------------------------- updates -------------------------- */
  ipcMain.handle('update:status', () => updater.status());
  ipcMain.handle('update:check', () => updater.check(true));
  ipcMain.handle('update:download', () => updater.download());
  ipcMain.handle('update:install', () => updater.install());

  /* ------------------------------ app ----------------------------- */
  ipcMain.handle('app:info', () => ({
    name: BRAND.name,
    tagline: BRAND.tagline,
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    brand: BRAND
  }));
  ipcMain.handle('app:open-external', (e, url) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
}

module.exports = { applyPolicy, register, broadcastAll, refreshAll };
