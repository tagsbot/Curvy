'use strict';
import * as pdfjsLib from './vendor/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const api = window.curvyPage;
const $ = (s) => document.querySelector(s);
let lastBytes = null;
let renderToken = 0;

const bytesToB64 = (bytes) => {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
};

const b64ToBytes = (b64) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

function options() {
  return {
    deviceName: $('#printer').value,
    copies: Number($('#copies').value) || 1,
    pageRanges: $('#pages').value.trim(),
    landscape: $('#layout').value === 'landscape',
    pageSize: $('#paper').value,
    margins: $('#margins').value,
    scale: Number($('#scale').value) || 100,
    color: $('#color').checked,
    background: $('#background').checked,
    duplex: $('#duplex').checked ? 'longEdge' : 'simplex'
  };
}

function status(text, busy) {
  $('#status').innerHTML = (busy ? '<span class="spin"></span>' : '') + (text || '');
}

let timer = null;
function schedulePreview() {
  clearTimeout(timer);
  timer = setTimeout(renderPreview, 250);
}

async function renderPreview() {
  const token = ++renderToken;
  status('Building preview…', true);
  const r = await api.printPreview(options());
  if (token !== renderToken) return;
  if (!r.ok) { status(r.error || 'Preview failed'); return; }

  lastBytes = b64ToBytes(r.data);
  const host = $('#preview');
  host.innerHTML = '';
  try {
    const doc = await pdfjsLib.getDocument({ data: lastBytes.slice() }).promise;
    const maxWidth = Math.min(host.clientWidth - 48, 680);
    for (let i = 1; i <= doc.numPages; i++) {
      if (token !== renderToken) return;
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: maxWidth / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      host.appendChild(canvas);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    }
    status(doc.numPages + (doc.numPages === 1 ? ' page' : ' pages'));
  } catch (e) {
    status('Preview failed: ' + e.message);
  }
}

(async () => {
  const info = await api.printTargetInfo();
  $('#docname').textContent = info.ok ? (info.title || info.url) : 'Nothing to print';
  $('#docname').title = info.ok ? info.url : '';

  const printers = await api.printers();
  const sel = $('#printer');
  sel.innerHTML = '';
  if (!printers.length) {
    sel.innerHTML = '<option value="">No printer found</option>';
    $('#go').disabled = true;
    $('#go').title = 'No printer detected — you can still save as PDF';
  }
  for (const p of printers) {
    const o = document.createElement('option');
    o.value = p.name;
    o.textContent = p.displayName + (p.isDefault ? '  (default)' : '');
    if (p.isDefault) o.selected = true;
    sel.appendChild(o);
  }
  renderPreview();
})();

for (const id of ['#layout', '#paper', '#margins', '#scale', '#pages', '#background']) {
  $(id).addEventListener('change', schedulePreview);
}

$('#go').onclick = async () => {
  $('#go').disabled = true;
  status('Sending to printer…', true);
  const r = await api.printSend(options());
  $('#go').disabled = false;
  if (r.ok) { status('Sent to printer'); setTimeout(() => api.closeThisTab(), 900); }
  else status(r.error || 'Printing failed');
};

$('#pdf').onclick = async () => {
  if (!lastBytes) return status('Nothing to save yet');
  const name = ($('#docname').textContent || 'document').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80);
  const r = await api.saveFile({ data: bytesToB64(lastBytes), name: name + '.pdf', saveAs: true });
  status(r.ok ? 'Saved as PDF' : (r.cancelled ? '' : (r.error || 'Could not save')));
};

$('#cancel').onclick = () => api.closeThisTab();
