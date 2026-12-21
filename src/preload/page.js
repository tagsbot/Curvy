'use strict';
const { contextBridge, ipcRenderer } = require('electron');

/* ------------------------------------------------------------------
   Preload for page views.
   - Internal curvy:// pages get a data API.
   - Normal web pages only get the reader-mode hook.
------------------------------------------------------------------- */

const isInternal = location.protocol === 'curvy:';

if (isInternal) {
  const invoke = (c, ...a) => ipcRenderer.invoke(c, ...a);
  const on = (c, fn) => { ipcRenderer.on(c, (e, ...args) => fn(...args)); };
  contextBridge.exposeInMainWorld('curvyPage', {
    newTab: (url, background) => invoke('tab:new', url, background),
    go: (url) => invoke('nav:go', url),
    history: (q) => invoke('history:list', q),
    removeHistory: (key) => invoke('history:remove', key),
    clearHistory: () => invoke('history:clear'),
    bookmarks: () => invoke('bookmark:list'),
    addBookmark: (bm) => invoke('bookmark:add', bm),
    removeBookmark: (key) => invoke('bookmark:remove', key),
    downloads: () => invoke('downloads:list'),
    clearDownloads: () => invoke('downloads:clear'),
    openDownload: (f) => invoke('download:open', f),
    controlDownload: (id, action) => invoke('download:control', id, action),
    showDownload: (f) => invoke('download:show', f),
    settings: () => invoke('settings:get'),
    setSettings: (patch) => invoke('settings:set', patch),
    clearData: (what) => invoke('privacy:clear', what),
    topSites: () => invoke('topsites'),
    adblockStats: () => invoke('adblock:stats'),
    updateFilters: () => invoke('adblock:update'),
    vpnStatus: () => invoke('vpn:status'),
    vpnSet: (mode, cfg) => invoke('vpn:set', mode, cfg),
    vpnIP: () => invoke('vpn:ip'),
    mediaHelper: () => invoke('media:helper'),
    mediaUpdateHelper: () => invoke('media:update-helper'),
    mediaCancel: (id) => invoke('media:cancel', id),
    openFileDialog: (kind) => invoke('file:open', kind),
    readFile: (src) => invoke('file:read', src),
    saveFile: (payload) => invoke('file:save', payload),
    revealFile: (p) => invoke('file:reveal', p),
    openExternally: (p) => invoke('file:open-external', p),
    openInCurvy: (p) => invoke('file:open-in-curvy', p),
    closeThisTab: () => invoke('tab:close-self'),
    printThisPage: () => invoke('print:open-for'),
    printers: () => invoke('print:list'),
    printPreview: (opts) => invoke('print:preview', opts),
    printSend: (opts) => invoke('print:send', opts),
    printTargetInfo: () => invoke('print:target'),
    addonsList: () => invoke('addons:list'),
    addonsInstallFile: () => invoke('addons:install-file'),
    addonsInstallFolder: () => invoke('addons:install-folder'),
    addonsInstallUrl: (url, name) => invoke('addons:install-url', url, name),
    addonsInstallCatalogue: (id) => invoke('addons:install-catalogue', id),
    addonsRefreshCatalogue: () => invoke('addons:refresh-catalogue'),
    addonsToggle: (slug, on) => invoke('addons:toggle', slug, on),
    addonsRemove: (slug) => invoke('addons:remove', slug),
    addonsButtons: () => invoke('addons:buttons'),
    addonsOpenPage: (slug, which) => invoke('addons:open-page', slug, which),
    addonsClosePopup: () => invoke('addons:close-popup'),
    addonsFolder: () => invoke('addons:folder'),
    licenceStatus: () => invoke('licence:status'),
    licenceActivate: (key) => invoke('licence:activate', key),
    licenceDeactivate: () => invoke('licence:deactivate'),
    licenceRefreshPolicy: () => invoke('licence:refresh-policy'),
    adminKeypair: () => invoke('admin:keypair'),
    adminPublicFromPrivate: (p) => invoke('admin:public-from-private', p),
    adminIssue: (p, claims) => invoke('admin:issue', p, claims),
    adminSignPolicy: (p, policy) => invoke('admin:sign-policy', p, policy),
    adminSaveText: (name, text) => invoke('admin:save-text', name, text),
    adminLoadText: () => invoke('admin:load-text'),
    updateStatus: () => invoke('update:status'),
    updateCheck: () => invoke('update:check'),
    updateDownload: () => invoke('update:download'),
    updateInstall: () => invoke('update:install'),
    onUpdate: (fn) => on('curvy:update', fn),
    allowHttp: (url) => invoke('security:allow-http', url),
    securityReport: () => invoke('security:report'),
    appInfo: () => invoke('app:info'),
    openExternal: (url) => invoke('app:open-external', url),
    onDownloads: (fn) => on('curvy:downloads', fn),
    onSettings: (fn) => on('curvy:settings', fn),
    onBookmarks: (fn) => on('curvy:bookmarks', fn),
  });
}

/* ----------------------------- reader mode ------------------------- */
let readerState = { on: false, original: null, styleEl: null };

function extractArticle() {
  const candidates = [...document.querySelectorAll('article, main, [role="main"], .post, .entry-content, .article-body, #content, .content')];
  let best = null;
  let bestScore = 0;
  const score = (el) => {
    const text = el.innerText || '';
    const ps = el.querySelectorAll('p').length;
    return text.length + ps * 120;
  };
  for (const el of candidates.concat([document.body])) {
    if (!el) continue;
    const s = score(el);
    if (s > bestScore) { bestScore = s; best = el; }
  }
  if (!best) return null;
  const title = (document.querySelector('h1') || {}).innerText || document.title;
  const parts = [];
  best.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre,figcaption,img').forEach((n) => {
    if (n.tagName === 'IMG') {
      if (n.naturalWidth > 250) parts.push('<img src="' + n.src + '">');
      return;
    }
    const t = (n.innerText || '').trim();
    if (!t || t.length < 2) return;
    const tag = n.tagName.toLowerCase();
    parts.push('<' + tag + '>' + t.replace(/</g, '&lt;') + '</' + tag + '>');
  });
  return { title, html: parts.join('\n') };
}

function enableReader() {
  const art = extractArticle();
  if (!art) return;
  readerState.original = document.body.innerHTML;
  readerState.scroll = window.scrollY;
  document.body.innerHTML =
    '<div id="curvy-reader"><h1>' + String(art.title).replace(/</g, '&lt;') + '</h1>' + art.html + '</div>';
  const style = document.createElement('style');
  style.textContent =
    'html,body{background:#0F172A !important;margin:0 !important;padding:0 !important}' +
    '#curvy-reader{max-width:720px;margin:0 auto;padding:56px 24px 96px;color:#E2E8F0;' +
    'font:18px/1.75 Georgia,"Times New Roman",serif}' +
    '#curvy-reader h1{font:600 32px/1.3 Inter,"Segoe UI",system-ui,sans-serif;color:#fff;margin:0 0 24px}' +
    '#curvy-reader h2,#curvy-reader h3{font-family:Inter,"Segoe UI",system-ui,sans-serif;color:#fff;margin:32px 0 10px}' +
    '#curvy-reader p{margin:0 0 20px}#curvy-reader img{max-width:100%;height:auto;border-radius:10px;margin:18px 0}' +
    '#curvy-reader a{color:#818CF8}#curvy-reader blockquote{border-left:3px solid #4F46E5;margin:0 0 20px;padding-left:18px;color:#94A3B8}' +
    '#curvy-reader pre{background:#1E293B;padding:14px;border-radius:8px;overflow:auto;font-size:14px}';
  document.head.appendChild(style);
  readerState.styleEl = style;
  readerState.on = true;
  window.scrollTo(0, 0);
}

function disableReader() {
  if (readerState.original !== null) document.body.innerHTML = readerState.original;
  if (readerState.styleEl) readerState.styleEl.remove();
  readerState.original = null;
  readerState.styleEl = null;
  readerState.on = false;
  window.scrollTo(0, readerState.scroll || 0);
}

ipcRenderer.on('curvy:reader', (e, on) => {
  try { on ? enableReader() : disableReader(); } catch (err) { /* page too hostile */ }
});
