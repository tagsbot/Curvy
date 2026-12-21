'use strict';
const path = require('path');
const fs = require('fs');
const { app, protocol, net, session, Menu, dialog, shell, nativeTheme } = require('electron');
const { BRAND, PATHS, INTERNAL_PAGES } = require('./config');
const store = require('./store');
const blocker = require('./blocker');
const vpn = require('./vpn');
const media = require('./media');
const files = require('./files');
const hub = require('./webrequest');
const security = require('./security');
const licence = require('./licence');
const updater = require('./updater');
const addons = require('./addons');
const tabsmod = require('./tabs');
const ipc = require('./ipc');

app.setName(BRAND.name);

/* A packaged Curvy must never run with a debugging port open: anything
   else on the machine could then drive the browser and read every page
   you are signed in to. */
if (app.isPackaged) {
  const risky = process.argv.slice(1).find((a) =>
    /^--(remote-debugging-port|remote-debugging-pipe|inspect|inspect-brk|inspect-port|js-flags|remote-allow-origins)/i.test(a));
  if (risky) {
    console.error('[security] refusing to start with', risky);
    app.exit(1);
  }
}

/* Single instance: focus the existing window instead of starting twice */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (event, argv) => {
    const w = tabsmod.focusedWindow();
    if (w) {
      if (w.win.isMinimized()) w.win.restore();
      w.win.focus();
      const url = argv.find((a) => /^https?:\/\//i.test(a));
      if (url) w.newTab(url);
    } else {
      tabsmod.createWindow({});
    }
  });
}

/* curvy:// internal pages */
protocol.registerSchemesAsPrivileged([{
  scheme: 'curvy',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: false }
}]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.map': 'application/json'
};

function registerInternalProtocol() {
  protocol.handle('curvy', (request) => {
    let url;
    try { url = new URL(request.url); } catch (e) { return new Response('Bad URL', { status: 400 }); }
    const host = (url.hostname || 'newtab').toLowerCase();
    const sub = decodeURIComponent(url.pathname || '').replace(/^\/+/, '');

    let file;
    if (sub) {
      // serve assets (vendor scripts, css) from the pages folder, no traversal
      const resolved = path.resolve(PATHS.pages, sub);
      if (!resolved.startsWith(path.resolve(PATHS.pages))) return new Response('Forbidden', { status: 403 });
      file = resolved;
    } else if (INTERNAL_PAGES.includes(host)) {
      file = path.join(PATHS.pages, host + '.html');
    } else {
      file = path.join(PATHS.pages, 'newtab.html');
    }

    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      return new Response('Not found', { status: 404 });
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    return new Response(fs.readFileSync(file), { headers: { 'content-type': type } });
  });
}

/* ------------------------- downloads ------------------------------- */
const liveItems = new Map();   // record id -> Electron DownloadItem

function controlDownload(id, action) {
  const item = liveItems.get(id);
  if (!item) return false;
  try {
    if (action === 'pause' && item.canResume && !item.isPaused()) { item.pause(); return true; }
    if (action === 'pause' && !item.isPaused()) { item.pause(); return true; }
    if (action === 'resume' && item.isPaused()) { item.resume(); return true; }
    if (action === 'cancel') { item.cancel(); return true; }
  } catch (e) { /* item already finished */ }
  return false;
}

function wireDownloads(ses) {
  ses.on('will-download', (event, item, webContents) => {
    const id = Date.now() + '-' + Math.round(Math.random() * 1e5);

    /* Anything Windows would run on a double-click gets a question
       first. A drive-by download should never land silently in the
       Downloads folder with a name the user never saw. */
    if (security.isRiskyDownload(item.getFilename())) {
      const parent = tabsmod.focusedWindow();
      const choice = dialog.showMessageBoxSync(parent ? parent.win : null, {
        type: 'warning',
        buttons: ['Discard', 'Keep this file'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: 'This file can run programs on your PC',
        message: item.getFilename(),
        detail: 'From: ' + String(item.getURL()).slice(0, 160) +
          '\n\nThis kind of file can install software or change settings. Keep it only if you asked for it and you trust the site.'
      });
      if (choice !== 1) { item.cancel(); return; }
    }

    // save straight to the Downloads folder unless the user wants to be asked
    if (!store.getSettings().askBeforeDownload) {
      try {
        const dir = app.getPath('downloads');
        fs.mkdirSync(dir, { recursive: true });
        const original = item.getFilename() || 'download';
        const ext = path.extname(original);
        const base = path.basename(original, ext);
        let target = path.join(dir, original);
        let n = 1;
        while (fs.existsSync(target)) target = path.join(dir, base + ' (' + (n++) + ')' + ext);
        item.setSavePath(target);
      } catch (e) { /* fall back to the system dialog */ }
    }
    const record = {
      id,
      filename: item.getFilename(),
      url: item.getURL(),
      path: '',
      total: item.getTotalBytes(),
      received: 0,
      state: 'progressing',
      started: Date.now()
    };
    store.upsertDownload(record);
    liveItems.set(id, item);
    ipc.broadcastAll('curvy:downloads', store.getDownloads());

    item.on('updated', (e, state) => {
      record.received = item.getReceivedBytes();
      record.total = item.getTotalBytes();
      record.state = item.isPaused() ? 'paused' : (state === 'interrupted' ? 'interrupted' : 'progressing');
      record.percent = record.total ? Math.round((record.received / record.total) * 100) : 0;
      record.path = item.getSavePath();
      store.upsertDownload(record);
      ipc.broadcastAll('curvy:downloads', store.getDownloads());
    });

    item.once('done', (e, state) => {
      liveItems.delete(id);
      record.state = state;                       // completed | cancelled | interrupted
      if (state === 'completed') record.percent = 100;
      record.path = item.getSavePath();
      record.received = item.getReceivedBytes();
      record.finished = Date.now();
      if (state === 'completed' && record.path) files.allow(record.path);
      store.upsertDownload(record);
      ipc.broadcastAll('curvy:downloads', store.getDownloads());
    });
  });
}

/* ------------- open documents in Curvy's own viewers ---------------- */
const DOC_ROUTES = [
  { ext: ['.pdf'], page: 'pdf', setting: 'pdfViewer' },
  { ext: ['.docx'], page: 'doc', setting: 'docEditor' },
  { ext: ['.xlsx', '.xlsm', '.csv'], page: 'sheet', setting: 'docEditor' }
];

function wireHttpsFirst(ses) {
  hub.onBeforeRequest(ses, (details) => {
    if (details.resourceType !== 'mainFrame') return null;
    if (!store.getSettings().httpsOnly) return null;
    const up = security.upgradeUrl(details.url);
    return up ? { redirectURL: up } : null;
  });
}

function wirePdfViewer(ses) {
  hub.onBeforeRequest(ses, (details) => {
    if (details.resourceType !== 'mainFrame') return null;
    if (details.url.startsWith('curvy://')) return null;
    let parsed;
    try { parsed = new URL(details.url); } catch (e) { return null; }
    const path = parsed.pathname.toLowerCase();
    const settings = store.getSettings();
    for (const r of DOC_ROUTES) {
      if (!settings[r.setting]) continue;
      if (r.ext.some((e) => path.endsWith(e))) {
        return { redirectURL: 'curvy://' + r.page + '/?src=' + encodeURIComponent(details.url) };
      }
    }
    return null;
  });
}

/* ------------------------ permissions ------------------------------ */
function wirePermissions(ses) {
  const AUTO_DENY = ['notifications', 'geolocation', 'midi', 'midiSysex', 'hid', 'serial', 'idle-detection', 'background-sync'];
  const AUTO_ALLOW = ['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'media'];
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (AUTO_DENY.includes(permission)) return callback(false);
    if (AUTO_ALLOW.includes(permission)) return callback(true);
    callback(false);
  });
  ses.setPermissionCheckHandler((wc, permission) => AUTO_ALLOW.includes(permission));
}

/* -------------------------- shortcuts ------------------------------ */
function wireShortcuts() {
  app.on('web-contents-created', (event, wc) => {
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const w = tabsmod.windowFor(wc) || tabsmod.focusedWindow();
      if (!w) return;
      const ctrl = input.control || input.meta;
      const shift = input.shift;
      const key = (input.key || '').toLowerCase();
      const ui = w.ui.webContents;
      const send = (ch, ...args) => { if (!ui.isDestroyed()) ui.send(ch, ...args); };
      const stop = () => e.preventDefault();

      if (ctrl && !shift) {
        switch (key) {
          case 't': stop(); w.newTab(); return;
          case 'w': stop(); w.closeTab(w.activeId); return;
          case 'n': stop(); tabsmod.createWindow({}); return;
          case 'l': stop(); send('curvy:focus-address'); return;
          case 'r': stop(); w.activeTab && w.activeTab.reload(); return;
          case 'f': stop(); send('curvy:find-open'); return;
          case 'd': stop(); send('curvy:bookmark'); return;
          case 'h': stop(); w.newTab('curvy://history'); return;
          case 'j': stop(); w.newTab('curvy://downloads'); return;
          case 'b': stop(); send('curvy:toggle-bookmarks-bar'); return;
          case 'p': stop(); send('curvy:print'); return;
          case 's': stop(); w.savePage(); return;
          case 'o': stop(); send('curvy:open-file'); return;
          case 'tab': stop(); w.cycleTab(1); return;
          case '+': case '=': stop(); send('curvy:zoom', w.activeTab && w.activeTab.setZoom(1)); return;
          case '-': stop(); send('curvy:zoom', w.activeTab && w.activeTab.setZoom(-1)); return;
          case '0': stop(); send('curvy:zoom', w.activeTab && w.activeTab.setZoom(0)); return;
          default: break;
        }
        if (/^[1-8]$/.test(key)) { stop(); const id = w.order[Number(key) - 1]; if (id) w.activate(id); return; }
        if (key === '9') { stop(); const id = w.order[w.order.length - 1]; if (id) w.activate(id); return; }
      }

      if (ctrl && shift) {
        switch (key) {
          case 'n': stop(); tabsmod.createWindow({ incognito: true }); return;
          case 't': stop(); w.reopenClosed(); return;
          case 'i': stop(); w.activeTab && !w.activeTab.sleeping && w.activeTab.webContents.openDevTools({ mode: 'bottom' }); return;
          case 'delete': stop(); w.newTab('curvy://settings'); return;
          case 'tab': stop(); w.cycleTab(-1); return;
          case 's': stop(); w.screenshot(true).then((r) => send('curvy:toast', r.ok ? 'Screenshot saved' : 'Screenshot failed')); return;
          default: break;
        }
      }

      if (key === 'f5') { stop(); w.activeTab && w.activeTab.reload(input.control); return; }
      if (key === 'f12') { stop(); w.activeTab && !w.activeTab.sleeping && w.activeTab.webContents.openDevTools({ mode: 'bottom' }); return; }
      if (key === 'f11') { stop(); w.win.setFullScreen(!w.win.isFullScreen()); return; }
      if (key === 'escape') { w.stopFind(); send('curvy:escape'); return; }
      if (key === 'browserback') { stop(); w.activeTab && w.activeTab.back(); return; }
      if (key === 'browserforward') { stop(); w.activeTab && w.activeTab.forward(); return; }
    });
  });
}

/* --------------------------- lifecycle ------------------------------ */
app.whenReady().then(async () => {
  registerInternalProtocol();
  blocker.init();

  const ses = session.defaultSession;
  ses.setUserAgent(ses.getUserAgent().replace(/Electron\/[\d.]+\s*/, '') + ' ' + BRAND.name + '/' + app.getVersion());
  ses.setSpellCheckerEnabled(true);
  blocker.attach(ses, (id, n) => {
    const w = tabsmod.allWindows().find((x) => [...x.tabs.values()].some((t) => t.wcId === id));
    if (w) w.broadcastThrottled();
  });
  media.attach(ses, (wcId) => {
    const w = tabsmod.allWindows().find((x) => [...x.tabs.values()].some((t) => t.wcId === wcId));
    if (w) w.broadcastThrottled();
  });
  vpn.track(ses);
  wireDownloads(ses);
  wireHttpsFirst(ses);
  wirePdfViewer(ses);
  wirePermissions(ses);
  wireShortcuts();
  ipc.register();

  licence.load();
  licence.evaluate();
  ipc.applyPolicy();
  updater.init((st) => ipc.broadcastAll('curvy:update', st));
  /* refresh the publisher policy in the background - it can withdraw a
     licence or change a forced setting */
  licence.refreshPolicy().then((r) => { if (r.ok) ipc.applyPolicy(); }).catch(() => {});

  await addons.init(ses, store.getSettings());
  Menu.setApplicationMenu(null);
  const themePref = store.getSettings().theme || 'light';
  nativeTheme.themeSource = themePref === 'system' ? 'system' : themePref;

  // downloads that were still running when the app closed can never resume
  for (const d of store.getDownloads()) {
    if (d.state === 'progressing' || d.state === 'paused') {
      store.upsertDownload(Object.assign({}, d, { state: 'interrupted' }));
    }
  }

  const s = store.getSettings();
  let urls = [];
  if (s.startup === 'restore') {
    const sess = store.getSession();
    urls = (sess.tabs || []).map((t) => t.url).slice(0, 25);
  } else if (s.startup === 'homepage') {
    urls = [s.homepage];
  }
  const argUrl = process.argv.find((a) => /^https?:\/\//i.test(a));
  if (argUrl) urls = [argUrl];

  tabsmod.createWindow({ urls });
});

app.on('window-all-closed', () => { app.quit(); });

app.on('before-quit', async () => {
  const tabs = [];
  for (const w of tabsmod.allWindows()) {
    if (!w.incognito) tabs.push(...w.sessionTabs());
  }
  store.setSession({ tabs, time: Date.now() });
  if (store.getSettings().clearOnExit) {
    store.clearHistory();
    try { await session.defaultSession.clearStorageData({ storages: ['cookies', 'localstorage', 'cachestorage'] }); } catch (e) {}
  }
  vpn.stopTor();
  store.flush();
});

/* A bad certificate is never waved through. There is no "continue
   anyway" in Curvy: if the chain does not verify, the connection is
   not trustworthy and the page does not load. */
app.on('certificate-error', (event, wc, url, error, cert, callback) => {
  event.preventDefault();
  console.warn('[security] rejected certificate for', String(url).slice(0, 120), '-', error);
  callback(false);
});

app.on('select-client-certificate', (event, wc, url, list, callback) => {
  // do not auto-send a client certificate to a site that asks for one
  event.preventDefault();
  callback();
});

/* Keep renderers from navigating the shell away from the app */
app.on('web-contents-created', (e, wc) => {
  wc.on('will-navigate', (ev, url) => {
    if (wc.getType() === 'window' && !url.startsWith('file://') && !url.startsWith('curvy://')) {
      // the chrome UI itself must never navigate
      const w = tabsmod.allWindows().find((x) => x.ui.webContents === wc);
      if (w) { ev.preventDefault(); w.newTab(url); }
    }
  });
});

module.exports = { controlDownload };

process.on('uncaughtException', (err) => {
  console.error('[curvy] uncaught', err);
});
