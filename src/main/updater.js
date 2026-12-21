'use strict';
const { app, net } = require('electron');
const { PUBLISHER } = require('./config');
const licence = require('./licence');

/* ------------------------------------------------------------------
   Updates.

   Curvy checks the GitHub releases page for a newer version, tells you
   about it, and installs it when you say so. Nothing downloads or
   installs on its own: an update that replaces the browser silently is
   the same shape as an attack, so it always asks first.

   A policy file can set `minVersion`. If the running copy is older
   than that, the update is marked required and Curvy says so.
------------------------------------------------------------------- */

let autoUpdater = null;
let available = null;          // { version, notes, date }
let downloaded = false;
let busy = false;
let lastError = null;
let lastCheck = null;
let broadcast = () => {};

function init(onChange) {
  if (typeof onChange === 'function') broadcast = onChange;
  if (!app.isPackaged) return;                 // nothing to update in a dev run
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    console.warn('[update] electron-updater is not available:', e.message);
    return;
  }
  autoUpdater.autoDownload = false;            // always ask first
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('update-available', (info) => {
    available = { version: info.version, notes: shortNotes(info.releaseNotes), date: info.releaseDate };
    downloaded = false; busy = false; lastError = null;
    broadcast(status());
  });
  autoUpdater.on('update-not-available', () => {
    available = null; busy = false; lastError = null;
    broadcast(status());
  });
  autoUpdater.on('download-progress', (p) => {
    busy = true;
    broadcast(Object.assign(status(), { progress: Math.round(p.percent) }));
  });
  autoUpdater.on('update-downloaded', () => {
    downloaded = true; busy = false;
    broadcast(status());
  });
  autoUpdater.on('error', (err) => {
    busy = false;
    lastError = String(err && err.message ? err.message : err).slice(0, 200);
    broadcast(status());
  });

  // a quiet look once, a little after startup
  setTimeout(() => { check(false).catch(() => {}); }, 25000);
}

function shortNotes(notes) {
  if (!notes) return '';
  const text = typeof notes === 'string' ? notes
    : Array.isArray(notes) ? notes.map((n) => n.note || '').join('\n') : '';
  return text.replace(/<[^>]+>/g, '').trim().slice(0, 600);
}

/* Is this version older than the minimum the publisher set? */
function belowMinimum() {
  const policy = licence.currentPolicy();
  if (!policy || !policy.minVersion) return false;
  return compare(app.getVersion(), String(policy.minVersion)) < 0;
}

function compare(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

async function check(manual) {
  lastCheck = Date.now();
  if (!app.isPackaged) {
    return { ok: false, error: 'Updates only work in an installed copy, not a development run.' };
  }
  if (!autoUpdater) return { ok: false, error: 'The updater is not available in this build.' };
  try {
    busy = !!manual;
    broadcast(status());
    const res = await autoUpdater.checkForUpdates();
    busy = false;
    return { ok: true, version: res && res.updateInfo ? res.updateInfo.version : null };
  } catch (e) {
    busy = false;
    lastError = String(e.message || e).slice(0, 200);
    broadcast(status());
    return { ok: false, error: lastError };
  }
}

async function download() {
  if (!autoUpdater || !available) return { ok: false, error: 'There is nothing to download.' };
  try {
    busy = true; broadcast(status());
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (e) {
    busy = false;
    lastError = String(e.message || e).slice(0, 200);
    broadcast(status());
    return { ok: false, error: lastError };
  }
}

function install() {
  if (!autoUpdater || !downloaded) return { ok: false, error: 'The update has not finished downloading.' };
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return { ok: true };
}

function status() {
  return {
    current: app.getVersion(),
    supported: app.isPackaged,
    available,
    downloaded,
    busy,
    error: lastError,
    lastCheck,
    required: belowMinimum(),
    publisher: PUBLISHER.name || null
  };
}

module.exports = { init, check, download, install, status, compare };
