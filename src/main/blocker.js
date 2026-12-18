'use strict';
const fs = require('fs');
const path = require('path');
const { app, net } = require('electron');
const store = require('./store');

/* ------------------------------------------------------------------
   Ad / tracker blocker.
   - Bundled baseline list (blocklist.json)
   - Optional EasyList update downloaded at runtime (user's machine)
   - Per-site allowlist, per-tab counters
------------------------------------------------------------------- */

const base = require('./blocklist.json');

const state = {
  adDomains: new Set(),
  trackerDomains: new Set(),
  patterns: [],
  cosmetic: base.cosmetic || [],
  counts: new Map(),          // webContentsId -> blocked count
  hostOfTab: new Map(),       // webContentsId -> top-level hostname
  totalBlocked: 0,
  extraCount: 0,
  listUpdated: null
};

function addAll(set, arr) { for (const d of arr || []) set.add(String(d).toLowerCase().replace(/^\./, '')); }

function loadBase() {
  state.adDomains = new Set();
  state.trackerDomains = new Set();
  addAll(state.adDomains, base.ads.filter((d) => !d.includes('/')));
  addAll(state.trackerDomains, base.trackers.filter((d) => !d.includes('/')));
  state.patterns = [].concat(
    base.patterns || [],
    base.ads.filter((d) => d.includes('/')),
    base.trackers.filter((d) => d.includes('/'))
  ).map((p) => p.toLowerCase());
}

/* ------- custom (EasyList) list, cached in userData ------- */
function cacheFile() { return path.join(app.getPath('userData'), 'filters.txt'); }

function parseEasyList(text) {
  const domains = [];
  const patterns = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line[0] === '!' || line[0] === '[') continue;
    if (line.startsWith('@@')) continue;                 // exception rules: skip
    if (line.includes('##') || line.includes('#@#') || line.includes('#?#')) continue; // cosmetic
    const parts = line.split('$');
    const rule = parts[0];
    const opts = (parts[1] || '').toLowerCase();
    if (opts.includes('domain=') || opts.includes('~')) continue; // too specific for this engine
    if (rule.startsWith('||')) {
      const d = rule.slice(2).replace(/[\^|].*$/, '');
      if (d && /^[a-z0-9.-]+$/i.test(d) && d.includes('.')) domains.push(d.toLowerCase());
    } else if (rule.startsWith('/') && rule.endsWith('/')) {
      continue; // regex rules: skip
    } else if (rule.length > 6 && !rule.includes('*')) {
      patterns.push(rule.toLowerCase().replace(/^\|/, ''));
    }
  }
  return { domains, patterns };
}

function applyExtra(text) {
  const { domains, patterns } = parseEasyList(text);
  addAll(state.adDomains, domains);
  for (const p of patterns) if (!state.patterns.includes(p)) state.patterns.push(p);
  state.extraCount = domains.length + patterns.length;
}

function loadCachedList() {
  try {
    const txt = fs.readFileSync(cacheFile(), 'utf8');
    applyExtra(txt);
    state.listUpdated = fs.statSync(cacheFile()).mtime.toISOString();
  } catch (e) { /* no cache yet */ }
}

async function updateFilters() {
  const url = store.getSettings().customFilterUrl;
  if (!url) return { ok: false, error: 'No filter URL configured' };
  try {
    const res = await net.fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.length < 1000) throw new Error('List looks empty');
    fs.writeFileSync(cacheFile(), text);
    loadBase();
    applyExtra(text);
    state.listUpdated = new Date().toISOString();
    return { ok: true, rules: state.extraCount, updated: state.listUpdated };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* ----------------------------- matching ----------------------------- */
function domainHit(set, host) {
  let h = host;
  while (h && h.includes('.')) {
    if (set.has(h)) return true;
    const i = h.indexOf('.');
    h = h.slice(i + 1);
  }
  return set.has(h);
}

function isAllowlisted(tabHost) {
  if (!tabHost) return false;
  const list = store.getSettings().adblockAllowlist || [];
  return list.some((d) => tabHost === d || tabHost.endsWith('.' + d));
}

function shouldBlock(url, webContentsId) {
  const s = store.getSettings();
  if (!s.blockAds && !s.blockTrackers) return false;
  let u;
  try { u = new URL(url); } catch (e) { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;

  const tabHost = state.hostOfTab.get(webContentsId);
  if (isAllowlisted(tabHost)) return false;
  // never block requests to the site the user is actually on
  if (tabHost && (u.hostname === tabHost || u.hostname.endsWith('.' + tabHost))) {
    // still allow pattern blocking of first-party ad paths
  }

  const host = u.hostname.toLowerCase();
  if (s.blockAds && domainHit(state.adDomains, host)) return true;
  if (s.blockTrackers && domainHit(state.trackerDomains, host)) return true;

  const full = (u.pathname + u.search).toLowerCase();
  if (s.blockAds) {
    for (const p of state.patterns) if (full.includes(p)) return true;
  }
  return false;
}

/* --------------------------- session wiring -------------------------- */
function attach(session, onCount) {
  const s = store.getSettings();

  session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    if (details.resourceType === 'mainFrame') {
      try { state.hostOfTab.set(details.webContentsId, new URL(details.url).hostname.toLowerCase()); } catch (e) {}
      return callback({ cancel: false });
    }
    if (shouldBlock(details.url, details.webContentsId)) {
      const id = details.webContentsId;
      state.counts.set(id, (state.counts.get(id) || 0) + 1);
      state.totalBlocked++;
      if (onCount) onCount(id, state.counts.get(id));
      return callback({ cancel: true });
    }
    callback({ cancel: false });
  });

  session.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, callback) => {
    const cfg = store.getSettings();
    const headers = details.requestHeaders;
    if (cfg.doNotTrack) {
      headers['DNT'] = '1';
      headers['Sec-GPC'] = '1';
    }
    callback({ requestHeaders: headers });
  });

  if (s.blockThirdPartyCookies) {
    // Chromium handles the heavy lifting; we strip obvious third-party cookie writes
    session.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
      const cfg = store.getSettings();
      if (!cfg.blockThirdPartyCookies || details.resourceType === 'mainFrame') return callback({});
      const headers = details.responseHeaders || {};
      const tabHost = state.hostOfTab.get(details.webContentsId);
      let reqHost = '';
      try { reqHost = new URL(details.url).hostname.toLowerCase(); } catch (e) {}
      const thirdParty = tabHost && reqHost && !(reqHost === tabHost || reqHost.endsWith('.' + tabHost) || tabHost.endsWith('.' + reqHost));
      if (thirdParty) {
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() === 'set-cookie') delete headers[key];
        }
        return callback({ responseHeaders: headers });
      }
      callback({});
    });
  }
}

function countFor(id) { return state.counts.get(id) || 0; }
function resetCount(id) { state.counts.set(id, 0); }
function forget(id) { state.counts.delete(id); state.hostOfTab.delete(id); }
function stats() {
  return {
    totalBlocked: state.totalBlocked,
    bundledRules: state.adDomains.size + state.trackerDomains.size + state.patterns.length,
    extraRules: state.extraCount,
    listUpdated: state.listUpdated
  };
}
function cosmeticCSS() {
  if (!store.getSettings().blockAds) return '';
  return state.cosmetic.join(',') + '{display:none !important;}';
}
function toggleSite(host, allow) {
  const s = store.getSettings();
  const list = new Set(s.adblockAllowlist || []);
  if (allow) list.add(host); else list.delete(host);
  store.setSettings({ adblockAllowlist: [...list] });
  return [...list];
}

function init() { loadBase(); loadCachedList(); }

module.exports = { init, attach, countFor, resetCount, forget, stats, cosmeticCSS, updateFilters, toggleSite, isAllowlisted };
