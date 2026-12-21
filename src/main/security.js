'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { PATHS } = require('./config');

/* ------------------------------------------------------------------
   Curvy's security rules, in one place.

   The threat we care about most: a web page you visit should never be
   able to reach anything outside its own tab. It must not touch your
   files, your settings, your add-ons, or the machine Curvy runs on.

   Three layers do that:
     1. every tab renders in a sandboxed process with no Node access;
     2. every IPC message is checked against the page that sent it, so
        only Curvy's own UI and curvy:// pages can call internals;
     3. web content can never navigate or embed its way into a
        curvy:// page, where that API lives.
------------------------------------------------------------------- */

/* The only two places allowed to talk to the main process. */
const UI_FILE = pathToFileURL(path.join(PATHS.ui, 'index.html')).href;

function isTrustedUrl(url) {
  if (!url) return false;
  if (url.startsWith('curvy://')) return true;
  if (!url.startsWith('file://')) return false;
  // only Curvy's own chrome, never an arbitrary local file
  const clean = url.split('?')[0].split('#')[0];
  return clean === UI_FILE || clean === encodeURI(UI_FILE);
}

const blocked = [];

function trusted(event) {
  let url = null;
  try { url = event.senderFrame && event.senderFrame.url; } catch (e) { url = null; }
  if (!url) {
    // the frame went away mid-call; fall back to the whole contents
    try { url = event.sender && event.sender.getURL(); } catch (e) { url = null; }
  }
  const ok = isTrustedUrl(url);
  if (!ok) {
    blocked.push({ url: String(url).slice(0, 200), at: Date.now() });
    if (blocked.length > 50) blocked.shift();
  }
  return ok;
}

function blockedCalls() { return blocked.slice(-20); }

/* Wrap ipcMain so no handler can be reached from a web page. A handler
   is written once and guarded for free; nothing is opt-in. */
function guardIpc(ipcMain) {
  return {
    handle(channel, fn) {
      ipcMain.handle(channel, (event, ...args) => {
        if (!trusted(event)) {
          console.warn('[security] blocked "' + channel + '" from', (event.senderFrame || {}).url);
          throw new Error('Curvy blocked this call: the page is not allowed to use browser internals.');
        }
        return fn(event, ...args);
      });
    },
    on(channel, fn) {
      ipcMain.on(channel, (event, ...args) => {
        if (!trusted(event)) {
          console.warn('[security] blocked "' + channel + '" from', (event.senderFrame || {}).url);
          return;
        }
        return fn(event, ...args);
      });
    },
    removeHandler: (c) => ipcMain.removeHandler(c)
  };
}

/* ---------------------- webPreferences presets ---------------------- */
/* Every renderer Curvy creates goes through one of these. */
function webPrefs(extra) {
  return Object.assign({
    sandbox: true,                  // no Node in the renderer process
    contextIsolation: true,         // page JS cannot touch the preload
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,              // same-origin policy stays on
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    webviewTag: false,              // <webview> is an escape hatch
    enableWebSQL: false,
    safeDialogs: true,              // no alert() loops
    safeDialogsMessage: 'Curvy stopped this page from showing more dialogs.',
    spellcheck: true
  }, extra || {});
}

/* --------------------------- navigation ---------------------------- */
/* Schemes a page is never allowed to send the browser to. */
const NEVER = ['file:', 'chrome:', 'devtools:', 'javascript:', 'vbscript:', 'ms-appx:', 'ms-appx-web:'];

function isWebOrigin(url) {
  return /^https?:/i.test(url || '');
}

/* May content currently at `from` navigate to `to`? */
function navigationAllowed(from, to) {
  let scheme = '';
  try { scheme = new URL(to).protocol.toLowerCase(); } catch (e) { return false; }
  if (NEVER.includes(scheme)) return false;
  // web pages must never reach Curvy's own pages, where the internal API lives
  if (scheme === 'curvy:' && isWebOrigin(from)) return false;
  if (scheme === 'chrome-extension:' && isWebOrigin(from)) return false;
  return true;
}

/* Apply the navigation rules to one tab's webContents. */
function guardNavigation(wc) {
  const check = (ev, url) => {
    const from = wc.getURL();
    if (!navigationAllowed(from, url)) {
      ev.preventDefault();
      console.warn('[security] blocked navigation', from, '->', String(url).slice(0, 120));
    }
  };
  wc.on('will-navigate', check);
  if (wc.on) wc.on('will-frame-navigate', (ev) => {
    // subframes follow the same rules, judged by the frame's own parent
    const url = ev.url || '';
    const from = wc.getURL();
    if (!navigationAllowed(from, url)) {
      ev.preventDefault();
      console.warn('[security] blocked frame navigation ->', String(url).slice(0, 120));
    }
  });
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
}

/* ---------------------------- downloads ----------------------------- */
/* Files Windows will happily execute on a double-click. */
const RISKY = new Set(['exe', 'msi', 'msix', 'appx', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl',
  'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'jar', 'reg', 'lnk', 'inf',
  'dll', 'sys', 'gadget', 'msc', 'msp', 'application', 'iso', 'img', 'vhd']);

function isRiskyDownload(name) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  return RISKY.has(ext);
}

/* --------------------------- HTTPS first ---------------------------- */
/* Plain http means anyone on the same wifi can read and rewrite the
   page before it reaches you. Curvy tries https first and only falls
   back when the user says so, for that host, for this run. */

const httpAllowed = new Set();     // hosts the user chose to load unencrypted
const upgraded = new Map();        // https url -> the http url it came from

function isLocalHost(host) {
  if (!host) return true;
  const h = host.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]') return true;
  if (h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.test')) return true;
  // private ranges - home routers, dev boxes, printers
  if (/^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

/* Returns the https URL to use instead, or null to leave it alone. */
function upgradeUrl(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch (e) { return null; }
  if (u.protocol !== 'http:') return null;
  if (isLocalHost(u.hostname)) return null;
  if (httpAllowed.has(u.hostname)) return null;
  const https = new URL(rawUrl);
  https.protocol = 'https:';
  if (u.port === '80') https.port = '';
  upgraded.set(https.href, rawUrl);
  return https.href;
}

function originalHttpFor(httpsUrl) { return upgraded.get(httpsUrl) || null; }
function allowHttpFor(host) { if (host) httpAllowed.add(String(host).toLowerCase()); }
function httpAllowedFor(host) { return httpAllowed.has(String(host || '').toLowerCase()); }
function clearHttpAllowances() { httpAllowed.clear(); }

module.exports = {
  trusted, isTrustedUrl, guardIpc, blockedCalls,
  webPrefs, guardNavigation, navigationAllowed, isRiskyDownload, UI_FILE,
  upgradeUrl, originalHttpFor, allowHttpFor, httpAllowedFor, clearHttpAllowances, isLocalHost
};
