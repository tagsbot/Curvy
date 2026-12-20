'use strict';
const { webContents } = require('electron');

/* ------------------------------------------------------------------
   Print preview + printing.
   The UI opens curvy://print in a new tab; that page renders a preview
   (printToPDF of the source tab) and sends the final job to a printer.
------------------------------------------------------------------- */

const targets = new Map();   // print page webContents id -> source webContents id
let pending = null;          // source wc id waiting for its print page to load

function requestFor(sourceWcId) { pending = sourceWcId; }

function claim(printWcId) {
  if (pending != null) {
    targets.set(printWcId, pending);
    pending = null;
  }
  return targets.get(printWcId) || null;
}

function sourceOf(printWcId) {
  const id = targets.has(printWcId) ? targets.get(printWcId) : claim(printWcId);
  if (id == null) return null;
  const wc = webContents.fromId(id);
  return wc && !wc.isDestroyed() ? wc : null;
}

function release(printWcId) { targets.delete(printWcId); }

async function listPrinters(anyWc) {
  try {
    const list = await anyWc.getPrintersAsync();
    return list.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      description: p.description || '',
      status: p.status,
      isDefault: !!p.isDefault
    }));
  } catch (e) {
    return [];
  }
}

function pdfOptions(o) {
  const opts = {
    landscape: !!o.landscape,
    printBackground: !!o.background,
    scale: Math.max(0.1, Math.min(2, (Number(o.scale) || 100) / 100)),
    preferCSSPageSize: false,
    generateTaggedPDF: false
  };
  if (o.pageSize) opts.pageSize = o.pageSize;             // A4, Letter, Legal...
  if (o.pageRanges) opts.pageRanges = o.pageRanges;        // "1-3,5"
  const m = o.margins || 'default';
  if (m === 'none') opts.margins = { top: 0, bottom: 0, left: 0, right: 0 };
  else if (m === 'minimum') opts.margins = { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 };
  return opts;
}

async function preview(printWcId, options) {
  const wc = sourceOf(printWcId);
  if (!wc) return { ok: false, error: 'The page to print is no longer open' };
  try {
    const buf = await wc.printToPDF(pdfOptions(options || {}));
    return { ok: true, data: Buffer.from(buf).toString('base64') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function send(printWcId, options) {
  const wc = sourceOf(printWcId);
  if (!wc) return Promise.resolve({ ok: false, error: 'The page to print is no longer open' });
  const o = options || {};
  const opts = {
    silent: !!o.deviceName,
    deviceName: o.deviceName || undefined,
    printBackground: !!o.background,
    color: o.color !== false,
    copies: Math.max(1, Math.min(99, Number(o.copies) || 1)),
    landscape: !!o.landscape,
    scaleFactor: Math.max(10, Math.min(200, Number(o.scale) || 100)),
    duplexMode: o.duplex || 'simplex',
    pageRanges: parseRanges(o.pageRanges)
  };
  if (o.pageSize) opts.pageSize = o.pageSize;
  if (o.margins === 'none') opts.margins = { marginType: 'none' };
  else if (o.margins === 'minimum') opts.margins = { marginType: 'printableArea' };

  return new Promise((resolve) => {
    try {
      wc.print(opts, (success, reason) => {
        resolve(success ? { ok: true } : { ok: false, error: reason || 'Cancelled' });
      });
    } catch (e) {
      resolve({ ok: false, error: e.message });
    }
  });
}

/* "1-3,5" -> [{from:0,to:2},{from:4,to:4}] (print() uses zero-based pages) */
function parseRanges(text) {
  if (!text) return undefined;
  const out = [];
  for (const part of String(text).split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) continue;
    const from = Number(m[1]) - 1;
    const to = m[2] ? Number(m[2]) - 1 : from;
    if (from >= 0 && to >= from) out.push({ from, to });
  }
  return out.length ? out : undefined;
}

async function targetInfo(printWcId) {
  const wc = sourceOf(printWcId);
  if (!wc) return { ok: false };
  return { ok: true, title: wc.getTitle(), url: wc.getURL() };
}

module.exports = { requestFor, preview, send, listPrinters, targetInfo, release };
