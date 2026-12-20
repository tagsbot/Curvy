'use strict';
import * as pdfjsLib from './vendor/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const api = window.curvyPage;
const $ = (s) => document.querySelector(s);

const S = {
  src: null,
  name: 'document.pdf',
  localPath: null,
  bytes: null,            // original Uint8Array
  doc: null,              // pdf.js document
  scale: 1.2,
  order: [],              // display order -> original page index
  rotations: {},          // original index -> extra rotation (deg)
  deleted: new Set(),
  anns: [],               // { page(original idx), type, x, y, w, h, text, color, size, strokes }
  tool: 'select',
  selectedAnn: null,
  selectedPage: null,
  dirty: false,
  pageViews: new Map()    // original idx -> { el, canvas, viewport }
};

window.addEventListener('error', (e) => { window.__curvyError = String(e.message); });
window.addEventListener('unhandledrejection', (e) => {
  window.__curvyError = String((e.reason && (e.reason.stack || e.reason.message)) || e.reason);
});

const toast = (m) => {
  const t = $('#toast');
  t.textContent = m;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
};

const b64ToBytes = (b64) => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const bytesToB64 = (bytes) => {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(bin);
};

/* ------------------------------ load ------------------------------ */
async function load() {
  const params = new URLSearchParams(location.search);
  S.src = params.get('src');
  if (!S.src) { $('#fname').textContent = 'No file'; return; }

  const r = await api.readFile(S.src);
  if (!r.ok) { $('#fname').textContent = 'Could not open'; toast(r.error || 'Could not read the file'); return; }

  S.name = r.name || 'document.pdf';
  S.localPath = r.path || null;
  S.bytes = b64ToBytes(r.data);
  document.title = S.name;
  $('#fname').textContent = S.name;
  $('#fname').title = S.src;

  await openDoc(S.bytes.slice());
}

async function openDoc(bytes) {
  S.doc = await pdfjsLib.getDocument({ data: bytes }).promise;
  S.order = Array.from({ length: S.doc.numPages }, (_, i) => i);
  $('#pagecount').textContent = '/ ' + S.doc.numPages;
  await renderAll();
}

/* ----------------------------- render ----------------------------- */
async function renderAll() {
  const host = $('#pages');
  host.innerHTML = '';
  S.pageViews.clear();

  for (let pos = 0; pos < S.order.length; pos++) {
    const idx = S.order[pos];
    if (S.deleted.has(idx)) continue;
    const page = await S.doc.getPage(idx + 1);
    const rotation = (page.rotate + (S.rotations[idx] || 0)) % 360;
    const viewport = page.getViewport({ scale: S.scale, rotation });

    const wrap = document.createElement('div');
    wrap.className = 'page';
    wrap.style.width = viewport.width + 'px';
    wrap.style.height = viewport.height + 'px';
    wrap.dataset.idx = idx;
    wrap.dataset.pos = pos;

    const canvas = document.createElement('canvas');
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = viewport.width + 'px';
    canvas.style.height = viewport.height + 'px';
    wrap.appendChild(canvas);

    const textLayer = document.createElement('div');
    textLayer.className = 'textlayer';
    wrap.appendChild(textLayer);

    const annLayer = document.createElement('div');
    annLayer.className = 'annlayer';
    annLayer.dataset.idx = idx;
    wrap.appendChild(annLayer);

    host.appendChild(wrap);

    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    await page.render({ canvasContext: ctx, viewport }).promise;

    buildTextLayer(page, viewport, textLayer);
    S.pageViews.set(idx, { el: wrap, viewport, rotation, page });
    wrap.addEventListener('mousedown', (e) => onPageMouseDown(e, idx, wrap));
  }
  drawAnnotations();
  updatePageIndicator();
}

async function buildTextLayer(page, viewport, layer) {
  const content = await page.getTextContent();
  const frag = document.createDocumentFragment();
  for (const item of content.items) {
    if (!item.str || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    const span = document.createElement('span');
    span.textContent = item.str;
    span.style.left = tx[4] + 'px';
    span.style.top = (tx[5] - fontHeight) + 'px';
    span.style.fontSize = fontHeight + 'px';
    span.style.fontFamily = 'sans-serif';
    span.dataset.h = fontHeight;
    frag.appendChild(span);
  }
  layer.appendChild(frag);
}

function updatePageIndicator() {
  const visible = S.order.filter((i) => !S.deleted.has(i));
  $('#pagecount').textContent = '/ ' + visible.length;
  $('#zoomval').textContent = Math.round(S.scale * 100) + '%';
  $('#pg-info').textContent = visible.length + ' pages' +
    (S.deleted.size ? ' · ' + S.deleted.size + ' removed' : '');
}

/* --------------------------- annotations --------------------------- */
function drawAnnotations() {
  for (const layer of document.querySelectorAll('.annlayer')) layer.innerHTML = '';
  for (const ann of S.anns) {
    const view = S.pageViews.get(ann.page);
    if (!view) continue;
    const layer = view.el.querySelector('.annlayer');
    layer.appendChild(annElement(ann));
  }
}

function annElement(ann) {
  const s = S.scale;
  const el = document.createElement('div');
  el.className = 'ann ' + ann.type + (S.selectedAnn === ann ? ' sel' : '');
  el.style.left = (ann.x * s) + 'px';
  el.style.top = (ann.y * s) + 'px';
  el.style.width = (ann.w * s) + 'px';
  el.style.height = (ann.h * s) + 'px';

  if (ann.type === 'text') {
    el.contentEditable = 'true';
    el.textContent = ann.text || '';
    el.style.color = ann.color;
    el.style.fontSize = (ann.size * s) + 'px';
    el.style.lineHeight = 1.25;
    el.style.height = 'auto';
    el.addEventListener('input', () => { ann.text = el.innerText; S.dirty = true; });
    el.addEventListener('focus', () => selectAnn(ann));
  } else if (ann.type === 'highlight') {
    el.classList.add('rect');
    el.style.background = ann.color;
    el.style.opacity = 0.35;
  } else if (ann.type === 'white') {
    el.classList.add('rect');
    el.style.background = '#ffffff';
  } else if (ann.type === 'draw') {
    const c = document.createElement('canvas');
    c.width = Math.max(1, ann.w * s);
    c.height = Math.max(1, ann.h * s);
    c.style.width = '100%';
    c.style.height = '100%';
    const ctx = c.getContext('2d');
    ctx.strokeStyle = ann.color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of ann.strokes || []) {
      ctx.beginPath();
      stroke.forEach((pt, i) => {
        const x = (pt[0] - ann.x) * s;
        const y = (pt[1] - ann.y) * s;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
      ctx.stroke();
    }
    el.appendChild(c);
  }

  el.addEventListener('mousedown', (e) => {
    if (S.tool !== 'select') return;
    e.stopPropagation();
    selectAnn(ann);
    startDrag(e, ann, el);
  });
  return el;
}

function selectAnn(ann) {
  S.selectedAnn = ann;
  for (const el of document.querySelectorAll('.ann')) el.classList.remove('sel');
  drawAnnotations();
}

function startDrag(e, ann, el) {
  const s = S.scale;
  const startX = e.clientX;
  const startY = e.clientY;
  const ox = ann.x;
  const oy = ann.y;
  const move = (ev) => {
    ann.x = ox + (ev.clientX - startX) / s;
    ann.y = oy + (ev.clientY - startY) / s;
    el.style.left = (ann.x * s) + 'px';
    el.style.top = (ann.y * s) + 'px';
    S.dirty = true;
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

function onPageMouseDown(e, idx, wrap) {
  if (S.rotations[idx]) { toast('Rotate back to 0° before editing this page'); return; }
  const rect = wrap.getBoundingClientRect();
  const s = S.scale;
  const x = (e.clientX - rect.left) / s;
  const y = (e.clientY - rect.top) / s;

  if (S.tool === 'select') {
    S.selectedPage = idx;
    for (const p of document.querySelectorAll('.page')) p.classList.toggle('sel', p === wrap);
    return;
  }

  if (S.tool === 'text') {
    const ann = { page: idx, type: 'text', x, y, w: 160, h: 20, text: 'Type here',
      color: $('#color').value, size: Number($('#fsize').value) || 12 };
    S.anns.push(ann);
    S.dirty = true;
    drawAnnotations();
    setTool('select');
    const el = [...wrap.querySelectorAll('.ann.text')].pop();
    if (el) { el.focus(); document.execCommand('selectAll', false, null); }
    return;
  }

  if (S.tool === 'highlight' || S.tool === 'white') {
    dragRect(e, wrap, idx, (x0, y0, w, h) => {
      if (w < 3 || h < 3) return;
      S.anns.push({ page: idx, type: S.tool, x: x0, y: y0, w, h,
        color: S.tool === 'highlight' ? $('#color').value : '#ffffff' });
      S.dirty = true;
      drawAnnotations();
    });
    return;
  }

  if (S.tool === 'draw') {
    freeDraw(e, wrap, idx);
  }
}

function dragRect(e, wrap, idx, done) {
  const rect = wrap.getBoundingClientRect();
  const s = S.scale;
  const x0 = (e.clientX - rect.left) / s;
  const y0 = (e.clientY - rect.top) / s;
  const ghost = document.createElement('div');
  ghost.className = 'ann rect';
  ghost.style.border = '1px dashed var(--accent)';
  ghost.style.left = (x0 * s) + 'px';
  ghost.style.top = (y0 * s) + 'px';
  wrap.querySelector('.annlayer').appendChild(ghost);

  const move = (ev) => {
    const x1 = (ev.clientX - rect.left) / s;
    const y1 = (ev.clientY - rect.top) / s;
    ghost.style.left = (Math.min(x0, x1) * s) + 'px';
    ghost.style.top = (Math.min(y0, y1) * s) + 'px';
    ghost.style.width = (Math.abs(x1 - x0) * s) + 'px';
    ghost.style.height = (Math.abs(y1 - y0) * s) + 'px';
  };
  const up = (ev) => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    ghost.remove();
    const x1 = (ev.clientX - rect.left) / s;
    const y1 = (ev.clientY - rect.top) / s;
    done(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

function freeDraw(e, wrap, idx) {
  const rect = wrap.getBoundingClientRect();
  const s = S.scale;
  const pts = [[(e.clientX - rect.left) / s, (e.clientY - rect.top) / s]];
  const canvas = document.createElement('canvas');
  canvas.width = wrap.clientWidth;
  canvas.height = wrap.clientHeight;
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  wrap.querySelector('.annlayer').appendChild(canvas);
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = $('#color').value;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';

  const move = (ev) => {
    const p = [(ev.clientX - rect.left) / s, (ev.clientY - rect.top) / s];
    pts.push(p);
    ctx.beginPath();
    ctx.moveTo(pts[pts.length - 2][0] * s, pts[pts.length - 2][1] * s);
    ctx.lineTo(p[0] * s, p[1] * s);
    ctx.stroke();
  };
  const up = () => {
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', up);
    canvas.remove();
    if (pts.length < 2) return;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    S.anns.push({
      page: idx, type: 'draw', color: $('#color').value,
      x: Math.min(...xs) - 2, y: Math.min(...ys) - 2,
      w: Math.max(...xs) - Math.min(...xs) + 4, h: Math.max(...ys) - Math.min(...ys) + 4,
      strokes: [pts]
    });
    S.dirty = true;
    drawAnnotations();
  };
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
}

/* ------------------- edit existing text (experimental) ------------- */
document.addEventListener('dblclick', (e) => {
  if (S.tool !== 'edittext') return;
  const span = e.target.closest('.textlayer span');
  if (!span) return;
  const wrap = span.closest('.page');
  const idx = Number(wrap.dataset.idx);
  if (S.rotations[idx]) { toast('Rotate back to 0° before editing text'); return; }

  const pageRect = wrap.getBoundingClientRect();
  const r = span.getBoundingClientRect();
  const s = S.scale;
  const x = (r.left - pageRect.left) / s;
  const y = (r.top - pageRect.top) / s;
  const w = r.width / s;
  const h = r.height / s;

  // cover the old text, then drop an editable copy in its place
  S.anns.push({ page: idx, type: 'white', x: x - 1, y: y - 1, w: w + 3, h: h + 2, color: '#ffffff' });
  const ann = { page: idx, type: 'text', x, y: y - 1, w: Math.max(w, 40), h,
    text: span.textContent, color: '#111827', size: Math.max(6, h * 0.82) };
  S.anns.push(ann);
  S.dirty = true;
  drawAnnotations();
  const el = [...wrap.querySelectorAll('.ann.text')].pop();
  if (el) { el.focus(); document.execCommand('selectAll', false, null); }
  toast('Text replaced — edit it, then Save');
});

/* ------------------------------ save ------------------------------- */
async function buildPdf() {
  const { PDFDocument, StandardFonts, rgb, degrees } = window.PDFLib;
  const src = await PDFDocument.load(S.bytes.slice(), { ignoreEncryption: true });
  const font = await src.embedFont(StandardFonts.Helvetica);

  const hex = (c) => {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(c || '#000000');
    return m ? rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255) : rgb(0, 0, 0);
  };

  let skipped = 0;
  for (const ann of S.anns) {
    const page = src.getPage(ann.page);
    const { height } = page.getSize();
    const top = (v) => height - v;

    if (ann.type === 'white' || ann.type === 'highlight') {
      page.drawRectangle({
        x: ann.x, y: top(ann.y + ann.h), width: ann.w, height: ann.h,
        color: hex(ann.type === 'white' ? '#ffffff' : ann.color),
        opacity: ann.type === 'highlight' ? 0.35 : 1
      });
    } else if (ann.type === 'text') {
      const lines = String(ann.text || '').split('\n');
      lines.forEach((line, i) => {
        try {
          page.drawText(line, {
            x: ann.x, y: top(ann.y + ann.size * (i + 1) * 1.05),
            size: ann.size, font, color: hex(ann.color)
          });
        } catch (err) { skipped++; }
      });
    } else if (ann.type === 'draw') {
      for (const stroke of ann.strokes || []) {
        for (let i = 1; i < stroke.length; i++) {
          page.drawLine({
            start: { x: stroke[i - 1][0], y: top(stroke[i - 1][1]) },
            end: { x: stroke[i][0], y: top(stroke[i][1]) },
            thickness: 1.6, color: hex(ann.color)
          });
        }
      }
    }
  }

  for (const [idx, deg] of Object.entries(S.rotations)) {
    if (!deg) continue;
    const page = src.getPage(Number(idx));
    page.setRotation(degrees((page.getRotation().angle + Number(deg)) % 360));
  }

  const keep = S.order.filter((i) => !S.deleted.has(i));
  const unchanged = keep.length === S.doc.numPages && keep.every((v, i) => v === i);
  if (unchanged) return { bytes: await src.save(), skipped };

  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, keep);
  copied.forEach((p) => out.addPage(p));
  return { bytes: await out.save(), skipped };
}

async function save(saveAs) {
  try {
    $('#btn-save').textContent = 'Saving…';
    const { bytes, skipped } = await buildPdf();
    const r = await api.saveFile({
      data: bytesToB64(bytes),
      name: S.name,
      targetPath: S.localPath,
      saveAs: !!saveAs || !S.localPath
    });
    $('#btn-save').innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5zM8 4v6h7"/></svg> Save';
    if (r.ok) {
      S.localPath = r.path;
      S.dirty = false;
      toast('Saved' + (skipped ? ' — ' + skipped + ' line(s) had characters this font cannot write' : ''));
    } else if (!r.cancelled) {
      toast(r.error || 'Could not save');
    }
  } catch (e) {
    $('#btn-save').textContent = 'Save';
    toast('Save failed: ' + e.message);
  }
}

/* ---------------------------- page ops ----------------------------- */
function selectedPos() {
  return S.order.findIndex((i) => i === S.selectedPage);
}

$('#pg-rotate').onclick = async () => {
  if (S.selectedPage == null) return toast('Click a page first');
  S.rotations[S.selectedPage] = ((S.rotations[S.selectedPage] || 0) + 90) % 360;
  S.dirty = true;
  await renderAll();
};
$('#pg-delete').onclick = async () => {
  if (S.selectedPage == null) return toast('Click a page first');
  if (S.order.filter((i) => !S.deleted.has(i)).length <= 1) return toast('A PDF needs at least one page');
  S.deleted.add(S.selectedPage);
  S.selectedPage = null;
  S.dirty = true;
  await renderAll();
};
const movePage = async (dir) => {
  const pos = selectedPos();
  if (pos < 0) return toast('Click a page first');
  const to = pos + dir;
  if (to < 0 || to >= S.order.length) return;
  const [v] = S.order.splice(pos, 1);
  S.order.splice(to, 0, v);
  S.dirty = true;
  await renderAll();
};
$('#pg-left').onclick = () => movePage(-1);
$('#pg-right').onclick = () => movePage(1);

$('#pg-extract').onclick = async () => {
  if (S.selectedPage == null) return toast('Click a page first');
  const { PDFDocument } = window.PDFLib;
  const srcDoc = await PDFDocument.load(S.bytes.slice(), { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const [p] = await out.copyPages(srcDoc, [S.selectedPage]);
  out.addPage(p);
  const bytes = await out.save();
  const r = await api.saveFile({
    data: bytesToB64(bytes),
    name: S.name.replace(/\.pdf$/i, '') + ' - page ' + (selectedPos() + 1) + '.pdf',
    saveAs: true
  });
  if (r.ok) toast('Page saved');
};

$('#pg-merge').onclick = async () => {
  const pick = await api.openFileDialog('pdf');
  if (!pick.ok) return;
  const other = await api.readFile('file://' + pick.path.replace(/\\/g, '/'));
  if (!other.ok) return toast('Could not read that PDF');
  const { PDFDocument } = window.PDFLib;
  const base = await PDFDocument.load(await currentBytes(), { ignoreEncryption: true });
  const add = await PDFDocument.load(b64ToBytes(other.data), { ignoreEncryption: true });
  const copied = await base.copyPages(add, add.getPageIndices());
  copied.forEach((p) => base.addPage(p));
  S.bytes = new Uint8Array(await base.save());
  S.anns = [];
  S.rotations = {};
  S.deleted = new Set();
  S.dirty = true;
  await openDoc(S.bytes.slice());
  toast('Merged ' + add.getPageCount() + ' pages');
};

async function currentBytes() {
  const { bytes } = await buildPdf();
  return bytes;
}

/* ---------------------------- toolbar ------------------------------ */
function setTool(tool) {
  S.tool = tool;
  document.body.classList.toggle('tool-active', tool !== 'select');
  for (const b of document.querySelectorAll('.tool')) b.classList.toggle('on', b.dataset.tool === tool);
  $('#edit-hint').textContent = {
    select: 'Click a page to select it, drag an item to move it.',
    text: 'Click where the text should go.',
    edittext: 'Double-click any existing text to replace it.',
    highlight: 'Drag over the text you want to highlight.',
    white: 'Drag over anything you want to cover.',
    draw: 'Draw or sign with the mouse.'
  }[tool] || '';
}
for (const b of document.querySelectorAll('.tool')) b.onclick = () => setTool(b.dataset.tool);

$('#btn-edit').onclick = () => {
  const open = $('#edit-bar').classList.toggle('open');
  $('#btn-edit').classList.toggle('on', open);
  $('#pages-bar').classList.remove('open');
  $('#btn-pages').classList.remove('on');
  setTool(open ? 'select' : 'select');
};
$('#btn-pages').onclick = () => {
  const open = $('#pages-bar').classList.toggle('open');
  $('#btn-pages').classList.toggle('on', open);
  $('#edit-bar').classList.remove('open');
  $('#btn-edit').classList.remove('on');
  setTool('select');
};
$('#btn-save').onclick = () => save(false);
$('#btn-print').onclick = () => api.printThisPage();
$('#del-ann').onclick = () => {
  if (!S.selectedAnn) return toast('Select an item first');
  S.anns = S.anns.filter((a) => a !== S.selectedAnn);
  S.selectedAnn = null;
  S.dirty = true;
  drawAnnotations();
};

const setScale = async (v) => {
  S.scale = Math.max(0.25, Math.min(4, v));
  await renderAll();
};
$('#zoomin').onclick = () => setScale(S.scale + 0.2);
$('#zoomout').onclick = () => setScale(S.scale - 0.2);
$('#fit').onclick = async () => {
  const view = S.pageViews.get(S.order[0]);
  if (!view) return;
  const avail = $('#viewer').clientWidth - 48;
  const base = view.viewport.width / S.scale;
  await setScale(avail / base);
};
$('#rotate').onclick = () => $('#pg-rotate').click();

const gotoPage = (n) => {
  const visible = S.order.filter((i) => !S.deleted.has(i));
  const idx = visible[Math.max(0, Math.min(visible.length - 1, n - 1))];
  const view = S.pageViews.get(idx);
  if (view) view.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
$('#next').onclick = () => gotoPage((Number($('#pagenum').value) || 1) + 1);
$('#prev').onclick = () => gotoPage((Number($('#pagenum').value) || 1) - 1);
$('#pagenum').onchange = () => gotoPage(Number($('#pagenum').value) || 1);

$('#viewer').addEventListener('scroll', () => {
  const top = $('#viewer').scrollTop;
  let current = 1;
  let i = 0;
  for (const idx of S.order.filter((x) => !S.deleted.has(x))) {
    i++;
    const view = S.pageViews.get(idx);
    if (view && view.el.offsetTop - 40 <= top) current = i;
  }
  $('#pagenum').value = current;
});

/* ----------------------------- search ------------------------------ */
$('#search').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  let hits = 0;
  let first = null;
  for (const span of document.querySelectorAll('.textlayer span')) {
    const hit = q && span.textContent.toLowerCase().includes(q);
    span.classList.toggle('hit', !!hit);
    if (hit) { hits++; if (!first) first = span; }
  }
  $('#searchinfo').textContent = q ? (hits ? hits + ' matches' : 'no match') : '';
  if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

window.addEventListener('beforeunload', (e) => {
  if (S.dirty) { e.preventDefault(); e.returnValue = ''; }
});

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(e.shiftKey); }
  if (e.key === 'Delete' && S.selectedAnn) $('#del-ann').click();
  if (e.key === 'Escape') setTool('select');
});

/* internal hook used by Curvy's own tests */
window.__curvy = { S, buildPdf, drawAnnotations, renderAll, setTool, save };

setTool('select');
load();
