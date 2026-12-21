'use strict';
const fs = require('fs');
const path = require('path');
const { app, dialog, net, session, shell } = require('electron');

/* ------------------------------------------------------------------
   File access for the internal document pages (PDF viewer, sheets).
   Pages can only read files the user picked, dropped or downloaded.
------------------------------------------------------------------- */

const allowed = new Set();

function allow(p) { if (p) allowed.add(path.resolve(p)); return p; }
function isAllowed(p) { return allowed.has(path.resolve(p)); }

const FILTERS = {
  pdf: [{ name: 'PDF documents', extensions: ['pdf'] }],
  sheet: [{ name: 'Spreadsheets', extensions: ['xlsx', 'xlsm', 'xls', 'csv', 'tsv'] }],
  doc: [{ name: 'Word documents', extensions: ['docx', 'txt'] }],
  any: [
    { name: 'Documents', extensions: ['pdf', 'docx', 'xlsx', 'xlsm', 'xls', 'csv', 'tsv', 'txt'] },
    { name: 'All files', extensions: ['*'] }
  ]
};

async function openDialog(win, kind) {
  const res = await dialog.showOpenDialog(win, {
    title: 'Open file',
    properties: ['openFile'],
    filters: FILTERS[kind] || FILTERS.any
  });
  if (res.canceled || !res.filePaths.length) return { ok: false };
  const file = allow(res.filePaths[0]);
  return { ok: true, path: file, url: pageFor(file) };
}

/* which internal page handles this file */
function pageFor(fileOrUrl) {
  const clean = String(fileOrUrl).split('?')[0].split('#')[0].toLowerCase();
  const ext = path.extname(clean);
  const src = /^https?:/i.test(fileOrUrl) ? fileOrUrl : 'file://' + String(fileOrUrl).replace(/\\/g, '/');
  if (ext === '.pdf') return 'curvy://pdf/?src=' + encodeURIComponent(src);
  if (['.xlsx', '.xlsm', '.xls', '.csv', '.tsv'].includes(ext)) return 'curvy://sheet/?src=' + encodeURIComponent(src);
  if (['.docx', '.txt'].includes(ext)) return 'curvy://doc/?src=' + encodeURIComponent(src);
  return src;
}

function localPathOf(src) {
  if (!src) return null;
  if (src.startsWith('file://')) {
    let p = decodeURIComponent(src.slice(7));
    if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p;
  }
  if (!/^[a-z]+:/i.test(src)) return src;     // plain path
  return null;
}

async function readSource(src, ses) {
  const local = localPathOf(src);
  if (local) {
    if (!isAllowed(local)) return { ok: false, error: 'This file was not opened through Curvy' };
    try {
      const buf = fs.readFileSync(local);
      return { ok: true, name: path.basename(local), path: local, data: buf.toString('base64') };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  if (/^https?:/i.test(src)) {
    try {
      const fetcher = ses || session.defaultSession;
      const res = await fetcher.fetch(src);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      let name = 'document';
      try { name = path.basename(new URL(src).pathname) || 'document'; } catch (e) {}
      return { ok: true, name, url: src, data: buf.toString('base64') };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  return { ok: false, error: 'Unsupported source' };
}

/* Save bytes: overwrite in place when we own the path, else ask. */
async function saveFile(win, { data, name, targetPath, saveAs }) {
  const buf = Buffer.from(data, 'base64');
  let out = targetPath && isAllowed(targetPath) ? targetPath : null;

  if (!out || saveAs) {
    const res = await dialog.showSaveDialog(win, {
      title: 'Save file',
      defaultPath: path.join(out ? path.dirname(out) : app.getPath('documents'), name || 'document'),
      filters: (() => {
        const e = path.extname(name || '').toLowerCase();
        if (e === '.pdf') return FILTERS.pdf;
        if (e === '.docx' || e === '.txt') return FILTERS.doc;
        return FILTERS.sheet;
      })()
    });
    if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
    out = res.filePath;
  }
  try {
    fs.writeFileSync(out, buf);
    allow(out);
    return { ok: true, path: out };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function revealFile(p) { if (p) shell.showItemInFolder(p); }
/* Only hand a file to Windows if the user opened or saved it through
   Curvy in this run. Otherwise this call is a way to launch anything
   on the machine. */
function openExternally(p) {
  if (!p) return { ok: false };
  if (!isAllowed(p)) return { ok: false, error: 'This file was not opened through Curvy' };
  shell.openPath(p);
  return { ok: true };
}

module.exports = { openDialog, readSource, saveFile, pageFor, allow, isAllowed, localPathOf, revealFile, openExternally };
