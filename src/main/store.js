'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { DEFAULT_SETTINGS } = require('./config');

/* Small, dependency-free JSON store. One file per collection. */

const dir = () => app.getPath('userData');
const file = (name) => path.join(dir(), name + '.json');

function readJSON(name, fallback) {
  try {
    const raw = fs.readFileSync(file(name), 'utf8');
    const data = JSON.parse(raw);
    return data === null || data === undefined ? fallback : data;
  } catch (e) {
    return fallback;
  }
}

const pending = new Map();
function writeJSON(name, data) {
  if (pending.has(name)) clearTimeout(pending.get(name));
  pending.set(name, setTimeout(() => {
    pending.delete(name);
    try {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(file(name), JSON.stringify(data, null, 1));
    } catch (e) {
      console.error('[store] write failed', name, e.message);
    }
  }, 250));
}
function flush() {
  for (const [name, t] of pending) clearTimeout(t);
  pending.clear();
}

/* ----------------------------- settings ----------------------------- */
let settings = null;
function getSettings() {
  if (!settings) settings = Object.assign({}, DEFAULT_SETTINGS, readJSON('settings', {}));
  return settings;
}
function setSettings(patch) {
  settings = Object.assign(getSettings(), patch || {});
  writeJSON('settings', settings);
  return settings;
}

/* ------------------------------ history ----------------------------- */
let history = null;
const HISTORY_MAX = 5000;
function getHistory() {
  if (!history) history = readJSON('history', []);
  return history;
}
function addHistory(entry) {
  const list = getHistory();
  const last = list[0];
  if (last && last.url === entry.url && Date.now() - last.time < 60000) {
    last.title = entry.title || last.title;
    last.time = Date.now();
  } else {
    list.unshift({ url: entry.url, title: entry.title || entry.url, time: Date.now() });
  }
  if (list.length > HISTORY_MAX) list.length = HISTORY_MAX;
  writeJSON('history', list);
}
function updateHistoryTitle(url, title) {
  const list = getHistory();
  const hit = list.find((h) => h.url === url);
  if (hit && title) { hit.title = title; writeJSON('history', list); }
}
function removeHistory(urlOrTime) {
  let list = getHistory();
  history = list.filter((h) => h.url !== urlOrTime && h.time !== urlOrTime);
  writeJSON('history', history);
  return history;
}
function clearHistory() { history = []; writeJSON('history', history); }

/* ----------------------------- bookmarks ---------------------------- */
let bookmarks = null;
function getBookmarks() {
  if (!bookmarks) bookmarks = readJSON('bookmarks', []);
  return bookmarks;
}
function addBookmark(bm) {
  const list = getBookmarks();
  if (list.some((b) => b.url === bm.url)) return list;
  list.unshift({ id: Date.now() + '' + Math.round(Math.random() * 1e4), url: bm.url, title: bm.title || bm.url, time: Date.now() });
  writeJSON('bookmarks', list);
  return list;
}
function removeBookmark(url) {
  bookmarks = getBookmarks().filter((b) => b.url !== url && b.id !== url);
  writeJSON('bookmarks', bookmarks);
  return bookmarks;
}
function isBookmarked(url) { return getBookmarks().some((b) => b.url === url); }

/* ----------------------------- downloads ---------------------------- */
let downloads = null;
function getDownloads() {
  if (!downloads) downloads = readJSON('downloads', []);
  return downloads;
}
function upsertDownload(d) {
  const list = getDownloads();
  const i = list.findIndex((x) => x.id === d.id);
  if (i >= 0) Object.assign(list[i], d); else list.unshift(d);
  writeJSON('downloads', list);
  return list;
}
function clearDownloads() { downloads = []; writeJSON('downloads', downloads); }

/* ------------------------------ session ----------------------------- */
function getSession() { return readJSON('session', { tabs: [] }); }
function setSession(data) { writeJSON('session', data); }

/* -------------------------- top sites (speed dial) ------------------ */
function getTopSites(limit = 8) {
  const counts = new Map();
  for (const h of getHistory()) {
    try {
      const u = new URL(h.url);
      if (u.protocol === 'curvy:' || u.protocol === 'file:') continue;
      const key = u.origin;
      const prev = counts.get(key) || { url: u.origin, title: h.title, host: u.hostname, count: 0 };
      prev.count++;
      if (!prev.title || prev.title === prev.url) prev.title = h.title;
      counts.set(key, prev);
    } catch (e) { /* ignore */ }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

/* ------------------------- address bar suggestions ------------------ */
function suggest(query, limit = 8) {
  const q = (query || '').toLowerCase().trim();
  if (!q) return [];
  const seen = new Set();
  const out = [];
  const push = (item) => {
    if (seen.has(item.url) || out.length >= limit) return;
    seen.add(item.url);
    out.push(item);
  };
  for (const b of getBookmarks()) {
    if (b.url.toLowerCase().includes(q) || (b.title || '').toLowerCase().includes(q)) {
      push({ type: 'bookmark', url: b.url, title: b.title });
    }
  }
  for (const h of getHistory()) {
    if (h.url.toLowerCase().includes(q) || (h.title || '').toLowerCase().includes(q)) {
      push({ type: 'history', url: h.url, title: h.title });
    }
  }
  return out;
}

module.exports = {
  getSettings, setSettings,
  getHistory, addHistory, updateHistoryTitle, removeHistory, clearHistory,
  getBookmarks, addBookmark, removeBookmark, isBookmarked,
  getDownloads, upsertDownload, clearDownloads,
  getSession, setSession,
  getTopSites, suggest, flush
};
