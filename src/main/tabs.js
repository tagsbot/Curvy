'use strict';
const path = require('path');
const { BaseWindow, WebContentsView, Menu, clipboard, shell, dialog, session, nativeImage } = require('electron');
const { BRAND, PATHS, SEARCH_ENGINES } = require('./config');
const store = require('./store');
const security = require('./security');
const licence = require('./licence');
const blocker = require('./blocker');
const vpn = require('./vpn');
const media = require('./media');

const windows = new Set();
let seq = 0;

/* ---------------------------- url helpers --------------------------- */
function internalURL(name) { return 'curvy://' + name; }

function normalizeInput(input) {
  const raw = (input || '').trim();
  if (!raw) return internalURL('newtab');
  if (/^(https?|curvy|file|about|data|blob|ftp):/i.test(raw)) return raw;
  if (/^localhost(:\d+)?(\/|$)/i.test(raw)) return 'http://' + raw;
  if (/^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/|$)/.test(raw)) return 'http://' + raw;
  // looks like a domain: one dot, no spaces
  if (!/\s/.test(raw) && /^[^\s/]+\.[a-z]{2,}([/?#].*)?$/i.test(raw)) return 'https://' + raw;
  const engine = SEARCH_ENGINES[store.getSettings().searchEngine] || SEARCH_ENGINES.google;
  return engine.url.replace('%s', encodeURIComponent(raw));
}

function prettyURL(url) {
  if (!url) return '';
  return url;
}

/* ------------------------------- Tab -------------------------------- */
class Tab {
  constructor(win, { url, background }) {
    this.id = ++seq;
    this.win = win;
    this.url = url || internalURL('newtab');
    this.title = 'New tab';
    this.favicon = null;
    this.loading = false;
    this.canGoBack = false;
    this.canGoForward = false;
    this.sleeping = false;
    this.pinned = false;
    this.muted = false;
    this.audible = false;
    this.darkMode = false;
    this.readerOn = false;
    this.lastActive = Date.now();
    this.view = null;
    this.createView();
    if (!background) win.activate(this.id);
  }

  createView() {
    const view = new WebContentsView({
      webPreferences: security.webPrefs({
        preload: path.join(PATHS.preload, 'page.js'),
        session: this.win.session,
        scrollBounce: true,
        backgroundThrottling: true
      })
    });
    this.view = view;
    const wc = view.webContents;
    this.wcId = wc.id;

    security.guardNavigation(wc);

    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!security.navigationAllowed(wc.getURL(), url)) return { action: 'deny' };
      if (disposition === 'new-window') {
        createWindow({ urls: [url], incognito: this.win.incognito });
      } else {
        this.win.newTab(url, { background: disposition === 'background-tab' });
      }
      return { action: 'deny' };
    });

    const push = () => this.win.broadcast();

    wc.on('page-title-updated', (e, title) => { this.title = title; store.updateHistoryTitle(this.url, title); push(); });
    wc.on('page-favicon-updated', (e, icons) => { this.favicon = icons && icons[0]; push(); });
    wc.on('did-start-loading', () => { this.loading = true; push(); });
    wc.on('did-stop-loading', () => {
      this.loading = false;
      this.canGoBack = wc.navigationHistory.canGoBack();
      this.canGoForward = wc.navigationHistory.canGoForward();
      push();
    });
    wc.on('did-navigate', (e, url) => {
      this.url = url;
      blocker.resetCount(this.wcId);
      media.clearTab(this.wcId);
      this.readerOn = false;
      if (!this.win.incognito && !url.startsWith('curvy://')) {
        store.addHistory({ url, title: this.title });
      }
      push();
    });
    wc.on('did-navigate-in-page', (e, url, isMain) => { if (isMain) { this.url = url; push(); } });
    wc.on('did-finish-load', () => {
      const css = blocker.cosmeticCSS();
      if (css) wc.insertCSS(css).catch(() => {});
      if (this.darkMode) this.applyDarkMode(true);
      push();
    });
    wc.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      /* If this was an https address Curvy substituted for a plain http
         one, the site simply has no secure version. Explain that rather
         than showing a generic failure. */
      const original = security.originalHttpFor(url);
      if (original) {
        wc.loadURL('curvy://insecure/?url=' + encodeURIComponent(original)).catch(() => {});
        return;
      }
      const html = errorPage(url, desc, code);
      wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
    });
    wc.on('audio-state-changed', (e) => { this.audible = e.audible; push(); });
    wc.on('context-menu', (e, params) => this.showContextMenu(params));
    wc.on('render-process-gone', () => { this.loading = false; push(); });

    wc.loadURL(this.url).catch(() => {});
  }

  get webContents() { return this.view && this.view.webContents; }

  navigate(input) {
    const url = normalizeInput(input);
    this.url = url;
    if (this.sleeping) this.wake();
    this.webContents.loadURL(url).catch(() => {});
  }

  reload(hard) {
    if (this.sleeping) return this.wake();
    hard ? this.webContents.reloadIgnoringCache() : this.webContents.reload();
  }

  stop() { if (!this.sleeping) this.webContents.stop(); }
  back() {
    if (this.sleeping || !this.view) return;
    const nh = this.webContents.navigationHistory;
    try {
      const idx = nh.getActiveIndex();
      if (idx > 0) return nh.goToIndex(idx - 1);
    } catch (e) {}
    try { nh.goBack(); } catch (e) {}
  }

  forward() {
    if (this.sleeping || !this.view) return;
    const nh = this.webContents.navigationHistory;
    try {
      const idx = nh.getActiveIndex();
      if (idx < nh.length() - 1) return nh.goToIndex(idx + 1);
    } catch (e) {}
    try { nh.goForward(); } catch (e) {}
  }

  navState() {
    if (!this.view) return { back: false, forward: false };
    try {
      const nh = this.webContents.navigationHistory;
      const idx = nh.getActiveIndex();
      const len = nh.length();
      return { back: idx > 0, forward: idx >= 0 && idx < len - 1 };
    } catch (e) {
      return { back: false, forward: false };
    }
  }

  setZoom(delta) {
    if (this.sleeping) return;
    const wc = this.webContents;
    if (delta === 0) wc.setZoomLevel(0);
    else wc.setZoomLevel(Math.max(-5, Math.min(6, wc.getZoomLevel() + delta)));
    return Math.round(wc.getZoomFactor() * 100);
  }

  setMuted(m) { if (!this.sleeping) { this.muted = m; this.webContents.setAudioMuted(m); } }

  applyDarkMode(on) {
    if (this.sleeping) return;
    const wc = this.webContents;
    if (on) {
      const css = 'html{filter:invert(92%) hue-rotate(180deg) !important;background:#111 !important}' +
        'img,picture,video,canvas,svg,iframe,embed,object,[style*="background-image"]{filter:invert(100%) hue-rotate(180deg) !important}';
      wc.insertCSS(css).then((key) => { this._darkKey = key; }).catch(() => {});
    } else if (this._darkKey) {
      wc.removeInsertedCSS(this._darkKey).catch(() => {});
      this._darkKey = null;
    }
    this.darkMode = on;
  }

  toggleReader() {
    if (this.sleeping) return;
    this.readerOn = !this.readerOn;
    this.webContents.send('curvy:reader', this.readerOn);
  }

  /* -------- tab sleep (RAM saver) -------- */
  sleepNow() {
    if (this.sleeping || !this.view) return;
    this.url = this.webContents.getURL() || this.url;
    this.title = this.webContents.getTitle() || this.title;
    this.win.detach(this);
    try { this.webContents.close(); } catch (e) {}
    blocker.forget(this.wcId);
    media.clearTab(this.wcId);
    this.view = null;
    this.sleeping = true;
    this.win.broadcast();
  }

  wake() {
    if (!this.sleeping) return;
    this.sleeping = false;
    this.createView();
    if (this.win.activeId === this.id) this.win.activate(this.id);
    this.win.broadcast();
  }

  destroy() {
    if (this.view) {
      this.win.detach(this);
      try { this.webContents.close(); } catch (e) {}
      blocker.forget(this.wcId);
      media.clearTab(this.wcId);
    }
    this.view = null;
  }

  state() {
    const nav = this.navState();
    return {
      id: this.id, url: this.url, display: prettyURL(this.url), title: this.title || this.url,
      favicon: this.favicon, loading: this.loading, canGoBack: nav.back,
      canGoForward: nav.forward, sleeping: this.sleeping, pinned: this.pinned,
      muted: this.muted, audible: this.audible, darkMode: this.darkMode, readerOn: this.readerOn,
      blocked: this.view ? blocker.countFor(this.wcId) : 0,
      mediaCount: this.view ? media.countFor(this.wcId, this.url) : 0,
      bookmarked: store.isBookmarked(this.url)
    };
  }

  showContextMenu(params) {
    const t = this;
    const items = [];
    if (params.linkURL) {
      items.push(
        { label: 'Open link in new tab', click: () => t.win.newTab(params.linkURL, { background: true }) },
        { label: 'Open link in new window', click: () => createWindow({ urls: [params.linkURL], incognito: t.win.incognito }) },
        { label: 'Open link in private window', click: () => createWindow({ urls: [params.linkURL], incognito: true }) },
        { type: 'separator' },
        { label: 'Copy link address', click: () => clipboard.writeText(params.linkURL) },
        { type: 'separator' }
      );
    }
    if (params.mediaType === 'image') {
      items.push(
        { label: 'Open image in new tab', click: () => t.win.newTab(params.srcURL, { background: true }) },
        { label: 'Copy image', click: () => t.webContents.copyImageAt(params.x, params.y) },
        { label: 'Copy image address', click: () => clipboard.writeText(params.srcURL) },
        { label: 'Save image as...', click: () => t.webContents.downloadURL(params.srcURL) },
        { type: 'separator' }
      );
    }
    if (params.isEditable) {
      items.push(
        { label: 'Undo', role: 'undo' }, { label: 'Redo', role: 'redo' }, { type: 'separator' },
        { label: 'Cut', role: 'cut' }, { label: 'Copy', role: 'copy' }, { label: 'Paste', role: 'paste' },
        { label: 'Select all', role: 'selectAll' }, { type: 'separator' }
      );
    } else if (params.selectionText) {
      const sel = params.selectionText.trim().slice(0, 40);
      items.push(
        { label: 'Copy', role: 'copy' },
        { label: 'Search for "' + sel + '"', click: () => t.win.newTab(normalizeInput(params.selectionText.trim()), { background: false }) },
        { type: 'separator' }
      );
    }
    if (!params.linkURL && !params.selectionText && params.mediaType !== 'image') {
      items.push(
        { label: 'Back', enabled: t.canGoBack, click: () => t.back() },
        { label: 'Forward', enabled: t.canGoForward, click: () => t.forward() },
        { label: 'Reload', click: () => t.reload() },
        { type: 'separator' },
        { label: 'Save page as...', click: () => t.win.savePage() },
        { label: 'Print...', click: () => t.webContents.print() },
        { label: 'Take screenshot', click: () => t.win.screenshot(true) },
        { type: 'separator' }
      );
    }
    items.push({ label: 'Inspect element', click: () => { t.webContents.inspectElement(params.x, params.y); } });
    Menu.buildFromTemplate(items).popup({ window: this.win.win });
  }
}

function errorPage(url, desc, code) {
  let host = url;
  try { host = new URL(url).hostname; } catch (e) {}
  return '<!doctype html><meta charset="utf-8"><style>' +
    'body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;' +
    'font:15px/1.6 Inter,"Segoe UI",system-ui,sans-serif;background:#0F172A;color:#E2E8F0}' +
    '.b{max-width:460px;padding:32px}h1{font-size:20px;margin:0 0 10px;color:#fff}' +
    'code{background:#1E293B;padding:2px 6px;border-radius:5px;font-size:13px}' +
    'p{color:#94A3B8}a{color:' + BRAND.accent + ';text-decoration:none}</style>' +
    '<div class="b"><h1>This page didn\u2019t load</h1>' +
    '<p><strong>' + host + '</strong> could not be reached.</p>' +
    '<p>' + String(desc || '').replace(/</g, '&lt;') + ' <code>' + code + '</code></p>' +
    '<p>Check the address, your connection, or your VPN/proxy setting, then try again.</p></div>';
}

/* ---------------------------- CurvyWindow ---------------------------- */
class CurvyWindow {
  constructor({ incognito = false, urls = [] } = {}) {
    this.incognito = incognito;
    this.tabs = new Map();
    this.order = [];
    this.activeId = null;
    this.closedStack = [];
    this.chrome = { top: 84, sidebar: 48 };
    this.overlay = false;
    this.findOpen = false;
    this.popup = null;

    this.session = incognito
      ? session.fromPartition('curvy-private-' + Date.now(), { cache: false })
      : session.defaultSession;

    if (incognito) {
      blocker.attach(this.session, (id, n) => this.onBlocked(id, n));
      media.attach(this.session, () => this.broadcastThrottled());
      vpn.track(this.session);
    }

    this.win = new BaseWindow({
      width: 1280, height: 820, minWidth: 620, minHeight: 440,
      frame: false,
      backgroundColor: incognito ? '#171433' : '#0F172A',
      title: BRAND.name,
      show: false,
      icon: path.join(PATHS.assets, 'icon.png')
    });

    this.ui = new WebContentsView({
      webPreferences: security.webPrefs({
        preload: path.join(PATHS.preload, 'ui.js'),
        transparent: true
      })
    });
    this.ui.setBackgroundColor('#00000000');
    this.win.contentView.addChildView(this.ui);
    this.ui.webContents.loadFile(path.join(PATHS.ui, 'index.html'));

    this.ui.webContents.on('did-finish-load', () => {
      this.ui.webContents.send('curvy:init', {
        incognito: this.incognito,
        brand: BRAND,
        settings: store.getSettings(),
        vpn: vpn.status()
      });
      this.broadcast();
    });

    this.win.on('resize', () => this.layout());
    this.win.on('maximize', () => { this.layout(); this.broadcast(); });
    this.win.on('unmaximize', () => { this.layout(); this.broadcast(); });
    this.win.on('closed', () => {
      this.hideAddonPopup();
      windows.delete(this);
      for (const t of this.tabs.values()) t.destroy();
      if (this.incognito) this.session.clearStorageData().catch(() => {});
    });

    windows.add(this);
    this.win.show();

    const list = urls.length ? urls : [internalURL('newtab')];
    list.forEach((u, i) => this.newTab(u, { background: i > 0 }));

    this.sleepTimer = setInterval(() => this.checkSleep(), 60 * 1000);
    this.win.on('closed', () => clearInterval(this.sleepTimer));
  }

  /* ------------------------- layout & overlay ------------------------ */
  layout() {
    const b = this.win.getContentBounds();
    this.ui.setBounds({ x: 0, y: 0, width: b.width, height: b.height });
    this.layoutPopup();
    const tab = this.activeTab;
    if (tab && tab.view) {
      tab.view.setBounds({
        x: this.chrome.sidebar,
        y: this.chrome.top,
        width: Math.max(0, b.width - this.chrome.sidebar),
        height: Math.max(0, b.height - this.chrome.top)
      });
    }
  }

  setChrome(metrics) {
    this.chrome = Object.assign(this.chrome, metrics || {});
    this.layout();
  }

  /* When a dropdown/menu opens, the UI must sit above the page. */
  setOverlay(on) {
    this.overlay = !!on;
    if (on) this.hideAddonPopup();
    const tab = this.activeTab;
    if (on) {
      this.win.contentView.addChildView(this.ui);      // re-add => on top
    } else if (tab && tab.view) {
      this.win.contentView.addChildView(tab.view);     // page back on top
    }
    this.layout();
  }

  /* ----------------------- add-on popup window ----------------------- */
  showAddonPopup(slug, url) {
    this.hideAddonPopup();
    const view = new WebContentsView({
      webPreferences: security.webPrefs({ session: this.session })
    });
    this.popup = { slug, view };
    try { view.setBorderRadius(12); } catch (e) { /* older Electron */ }
    view.setBackgroundColor('#FFFFFF');
    this.win.contentView.addChildView(view);
    this.layoutPopup();
    view.webContents.loadURL(url).catch((e) => {
      console.error('[addons] popup failed', e.message);
      this.hideAddonPopup();
    });
    // behave like a popup: close as soon as the user clicks away
    view.webContents.once('did-finish-load', () => {
      try { view.webContents.focus(); } catch (e) {}
      setTimeout(() => {
        if (this.popup && this.popup.view === view) {
          view.webContents.on('blur', () => {
            if (this.popup && this.popup.view === view) this.hideAddonPopup();
          });
        }
      }, 400);
    });
    view.webContents.on('before-input-event', (e, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); this.hideAddonPopup(); }
    });
    view.webContents.setWindowOpenHandler(({ url: u }) => {
      if (/^https?:/i.test(u)) this.newTab(u);
      return { action: 'deny' };
    });
  }

  layoutPopup() {
    if (!this.popup) return;
    const b = this.win.getContentBounds();
    const w = 380, h = 520;
    this.popup.view.setBounds({
      x: Math.max(this.chrome.sidebar, b.width - w - 12),
      y: this.chrome.top - 6,
      width: Math.min(w, Math.max(240, b.width - this.chrome.sidebar - 12)),
      height: Math.min(h, Math.max(200, b.height - this.chrome.top - 20))
    });
  }

  hideAddonPopup() {
    if (!this.popup) return;
    try {
      this.win.contentView.removeChildView(this.popup.view);
      this.popup.view.webContents.close();
    } catch (e) { /* already gone */ }
    this.popup = null;
  }

  /* --------------------------- tab plumbing -------------------------- */
  get activeTab() { return this.activeId ? this.tabs.get(this.activeId) : null; }

  attach(tab) {
    if (!tab.view) return;
    this.win.contentView.addChildView(tab.view);
  }

  detach(tab) {
    if (!tab.view) return;
    try { this.win.contentView.removeChildView(tab.view); } catch (e) {}
  }

  /* Until this copy is activated, every tab lands on the activation
     page. Curvy's own activation, about and publisher pages stay
     reachable so the user can read the screen and type a key. */
  gated(url) {
    if (!licence.required()) return null;
    if (licence.evaluate().status === 'ok') return null;
    const u = String(url || '');
    if (/^curvy:\/\/(activate|about|admin)/.test(u)) return null;
    return internalURL('activate');
  }

  newTab(url, opts = {}) {
    let target = url ? normalizeInput(url) : internalURL('newtab');
    target = this.gated(target) || target;
    const tab = new Tab(this, { url: target, background: opts.background });
    this.tabs.set(tab.id, tab);
    const at = typeof opts.index === 'number' ? opts.index : this.order.length;
    this.order.splice(at, 0, tab.id);
    if (!opts.background) this.activate(tab.id);
    this.broadcast();
    return tab;
  }

  activate(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    this.hideAddonPopup();
    const prev = this.activeTab;
    if (prev && prev !== tab) this.detach(prev);
    this.activeId = id;
    tab.lastActive = Date.now();
    if (tab.sleeping) { tab.wake(); return; }
    this.attach(tab);
    this.overlay = false;
    this.layout();
    if (tab.view) tab.webContents.focus();
    this.broadcast();
  }

  closeTab(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    const idx = this.order.indexOf(id);
    if (!tab.url.startsWith('curvy://newtab')) {
      this.closedStack.push({ url: tab.url, title: tab.title });
      if (this.closedStack.length > 25) this.closedStack.shift();
    }
    tab.destroy();
    this.tabs.delete(id);
    this.order.splice(idx, 1);
    if (this.activeId === id) {
      const next = this.order[Math.min(idx, this.order.length - 1)];
      this.activeId = null;
      if (next) this.activate(next);
    }
    if (!this.order.length) {
      if (this.incognito || windows.size > 1) this.win.close();
      else this.newTab(internalURL('newtab'));
    }
    this.broadcast();
  }

  reopenClosed() {
    const last = this.closedStack.pop();
    if (last) this.newTab(last.url);
  }

  moveTab(id, toIndex) {
    const from = this.order.indexOf(id);
    if (from < 0) return;
    this.order.splice(from, 1);
    this.order.splice(Math.max(0, Math.min(this.order.length, toIndex)), 0, id);
    this.broadcast();
  }

  cycleTab(dir) {
    if (this.order.length < 2) return;
    const i = this.order.indexOf(this.activeId);
    const next = this.order[(i + dir + this.order.length) % this.order.length];
    this.activate(next);
  }

  checkSleep() {
    const s = store.getSettings();
    if (!s.tabSleep) return;
    const limit = (s.tabSleepMinutes || 20) * 60 * 1000;
    for (const tab of this.tabs.values()) {
      if (tab.id === this.activeId || tab.sleeping || tab.pinned || tab.audible) continue;
      if (Date.now() - tab.lastActive > limit) tab.sleepNow();
    }
  }

  /* ------------------------------ actions ---------------------------- */
  find(text, opts) {
    const tab = this.activeTab;
    if (!tab || tab.sleeping) return;
    if (!text) { tab.webContents.stopFindInPage('clearSelection'); return; }
    tab.webContents.findInPage(text, opts || {});
  }

  stopFind() {
    const tab = this.activeTab;
    if (tab && !tab.sleeping) tab.webContents.stopFindInPage('clearSelection');
  }

  async savePage() {
    const tab = this.activeTab;
    if (!tab || tab.sleeping) return;
    tab.webContents.downloadURL(tab.webContents.getURL());
  }

  async screenshot(fullPage) {
    const tab = this.activeTab;
    if (!tab || tab.sleeping) return { ok: false, error: 'No page' };
    const wc = tab.webContents;
    try {
      let image;
      if (fullPage) {
        wc.debugger.isAttached() || wc.debugger.attach('1.3');
        const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
        try { wc.debugger.detach(); } catch (e) {}
        image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
      } else {
        image = await wc.capturePage();
      }
      const { app } = require('electron');
      const fs = require('fs');
      const dir = app.getPath('pictures');
      const name = BRAND.name + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
      const file = path.join(dir, name);
      fs.writeFileSync(file, image.toPNG());
      return { ok: true, file };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  onBlocked(wcId, n) {
    const tab = [...this.tabs.values()].find((t) => t.wcId === wcId);
    if (tab) this.broadcastThrottled();
  }

  broadcastThrottled() {
    if (this._bt) return;
    this._bt = setTimeout(() => { this._bt = null; this.broadcast(); }, 400);
  }

  broadcast() {
    if (!this.ui || this.ui.webContents.isDestroyed()) return;
    const tabs = this.order.map((id) => this.tabs.get(id)).filter(Boolean).map((t) => t.state());
    this.ui.webContents.send('curvy:state', {
      tabs,
      activeId: this.activeId,
      incognito: this.incognito,
      maximized: this.win.isMaximized(),
      canReopen: this.closedStack.length > 0,
      settings: store.getSettings(),
      vpn: vpn.status(),
      blockerStats: blocker.stats(),
      bookmarks: store.getBookmarks().slice(0, 40)
    });
  }

  sessionTabs() {
    return this.order.map((id) => this.tabs.get(id)).filter(Boolean)
      .map((t) => ({ url: t.url, title: t.title }))
      .filter((t) => t.url && !t.url.startsWith('curvy://newtab'));
  }
}

function createWindow(opts) { return new CurvyWindow(opts || {}); }
function allWindows() { return [...windows]; }
function windowFor(webContents) {
  for (const w of windows) {
    if (w.ui.webContents === webContents) return w;
    for (const t of w.tabs.values()) if (t.view && t.webContents === webContents) return w;
  }
  return null;
}
function focusedWindow() {
  for (const w of windows) if (w.win.isFocused()) return w;
  return [...windows][0] || null;
}

module.exports = { createWindow, allWindows, windowFor, focusedWindow, normalizeInput, internalURL, CurvyWindow };
