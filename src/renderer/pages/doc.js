'use strict';
/* Curvy document editor: open, edit and save .docx (and plain .txt).

   How it works: a .docx is a zip. We read word/document.xml, render it into a
   contenteditable page, and on save we rebuild only the body XML and drop it
   back into the same zip. Everything we do not touch - images, headers,
   footers, styles, page setup - travels through untouched. */

const api = window.curvyPage;
const $ = (s) => document.querySelector(s);
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const S = {
  src: null, name: 'document.docx', localPath: null,
  kind: 'docx',              // 'docx' | 'txt'
  zip: null,
  xml: null,                 // parsed document.xml
  ppr: [], rpr: [], draw: [], tblx: [], hl: [],   // kept original fragments
  sectPr: null, trailing: [],
  rels: null, relsXml: null,
  numbering: null, numXml: null,
  numIds: { bullet: null, decimal: null },
  styles: null, stylesXml: null,
  dirty: false
};

const toast = (m) => {
  const t = $('#toast');
  t.textContent = m; t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2600);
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

/* ----------------------------- XML helpers ----------------------------- */
const parseXml = (text) => new DOMParser().parseFromString(text, 'application/xml');
const xmlText = (node) => new XMLSerializer().serializeToString(node);

function el(doc, name, attrs) {
  const n = doc.createElementNS(W, name);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}
const kids = (node, name) => Array.from(node.children).filter((c) => c.nodeName === name);
const kid = (node, name) => kids(node, name)[0] || null;
const val = (node) => (node ? node.getAttribute('w:val') : null);

/* schema child order - Word is picky about these */
const PPR_ORDER = ['w:pStyle', 'w:keepNext', 'w:keepLines', 'w:pageBreakBefore', 'w:framePr',
  'w:widowControl', 'w:numPr', 'w:suppressLineNumbers', 'w:pBdr', 'w:shd', 'w:tabs',
  'w:suppressAutoHyphens', 'w:kinsoku', 'w:wordWrap', 'w:overflowPunct', 'w:topLinePunct',
  'w:autoSpaceDE', 'w:autoSpaceDN', 'w:bidi', 'w:adjustRightInd', 'w:snapToGrid', 'w:spacing',
  'w:ind', 'w:contextualSpacing', 'w:mirrorIndents', 'w:suppressOverlap', 'w:jc',
  'w:textDirection', 'w:textAlignment', 'w:textboxTightWrap', 'w:outlineLvl', 'w:divId',
  'w:cnfStyle', 'w:rPr', 'w:sectPr', 'w:pPrChange'];
const RPR_ORDER = ['w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:caps', 'w:smallCaps',
  'w:strike', 'w:dstrike', 'w:outline', 'w:shadow', 'w:emboss', 'w:imprint', 'w:noProof',
  'w:snapToGrid', 'w:vanish', 'w:webHidden', 'w:color', 'w:spacing', 'w:w', 'w:kern',
  'w:position', 'w:sz', 'w:szCs', 'w:highlight', 'w:u', 'w:effect', 'w:bdr', 'w:shd',
  'w:fitText', 'w:vertAlign', 'w:rtl', 'w:cs', 'w:em', 'w:lang'];

function setOrdered(parent, name, attrs, order) {
  Array.from(parent.children).filter((c) => c.nodeName === name).forEach((c) => c.remove());
  if (attrs === null) return null;
  const node = el(parent.ownerDocument, name, attrs);
  const rank = order.indexOf(name);
  let before = null;
  for (const c of Array.from(parent.children)) {
    const r = order.indexOf(c.nodeName);
    if (r === -1) continue;
    if (r > rank) { before = c; break; }
  }
  parent.insertBefore(node, before);
  return node;
}
const setP = (pPr, name, attrs) => setOrdered(pPr, name, attrs, PPR_ORDER);
const setR = (rPr, name, attrs) => setOrdered(rPr, name, attrs, RPR_ORDER);

/* ----------------------------- loading ----------------------------- */
async function load() {
  const params = new URLSearchParams(location.search);
  S.src = params.get('src');
  if (!S.src) { blank(); return; }

  const res = await api.readFile(S.src);
  if (!res.ok) { fail(res.error || 'Could not open this file'); return; }

  S.name = res.name || 'document.docx';
  S.localPath = res.path || null;
  document.title = S.name;
  $('#fname').textContent = S.name;
  $('#fname').title = S.localPath || S.src;

  const bytes = b64ToBytes(res.data);
  if (/\.txt$/i.test(S.name)) { loadTxt(bytes); return; }
  if (/\.doc$/i.test(S.name)) {
    fail('Old .doc files are not supported. Open it in Word once and save as .docx.');
    return;
  }
  try {
    await loadDocx(bytes);
  } catch (e) {
    console.error(e);
    fail('This document could not be read: ' + e.message);
  }
}

function fail(msg) {
  $('#loading').textContent = msg;
  $('#loading').hidden = false;
  $('#btn-save').disabled = true;
}

function loadTxt(bytes) {
  S.kind = 'txt';
  const text = new TextDecoder('utf-8').decode(bytes);
  const ed = $('#body-ed');
  ed.innerHTML = '';
  for (const line of text.split(/\r?\n/)) {
    const p = document.createElement('p');
    p.textContent = line;
    if (!line) p.innerHTML = '<br>';
    ed.appendChild(p);
  }
  ready();
}

async function loadDocx(bytes) {
  S.kind = 'docx';
  S.zip = await JSZip.loadAsync(bytes);
  const docFile = S.zip.file('word/document.xml');
  if (!docFile) throw new Error('not a Word document');
  S.xml = parseXml(await docFile.async('string'));

  const relsFile = S.zip.file('word/_rels/document.xml.rels');
  if (relsFile) { S.relsXml = await relsFile.async('string'); S.rels = parseXml(S.relsXml); }
  const numFile = S.zip.file('word/numbering.xml');
  if (numFile) { S.numXml = await numFile.async('string'); S.numbering = parseXml(S.numXml); }
  const stFile = S.zip.file('word/styles.xml');
  if (stFile) { S.stylesXml = await stFile.async('string'); S.styles = parseXml(S.stylesXml); }

  await renderDocument();
  ready();
}

function ready() {
  $('#loading').hidden = true;
  updateStats();
  $('#body-ed').focus();
}

/* ------------------------- numbering lookup ------------------------- */
function numFormat(numId, ilvl) {
  if (!S.numbering) return 'bullet';
  const nums = Array.from(S.numbering.getElementsByTagName('w:num'));
  const num = nums.find((n) => n.getAttribute('w:numId') === String(numId));
  if (!num) return 'bullet';
  const absId = val(kid(num, 'w:abstractNumId'));
  const abs = Array.from(S.numbering.getElementsByTagName('w:abstractNum'))
    .find((a) => a.getAttribute('w:abstractNumId') === absId);
  if (!abs) return 'bullet';
  const lvl = kids(abs, 'w:lvl').find((l) => (l.getAttribute('w:ilvl') || '0') === String(ilvl || 0))
    || kid(abs, 'w:lvl');
  return val(kid(lvl, 'w:numFmt')) || 'bullet';
}

/* --------------------------- image helpers --------------------------- */
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' };

async function imageFor(drawing) {
  const blip = drawing.getElementsByTagName('a:blip')[0];
  if (!blip) return null;
  const rid = blip.getAttribute('r:embed') || blip.getAttribute('r:link');
  if (!rid || !S.rels) return null;
  const rel = Array.from(S.rels.getElementsByTagName('Relationship'))
    .find((r) => r.getAttribute('Id') === rid);
  if (!rel) return null;
  let target = rel.getAttribute('Target');
  if (/^https?:/i.test(target)) return { url: target };
  if (!target.startsWith('/')) target = 'word/' + target.replace(/^\.\//, '');
  else target = target.slice(1);
  const f = S.zip.file(target);
  if (!f) return null;
  const ext = (target.split('.').pop() || '').toLowerCase();
  const b64 = await f.async('base64');
  const ext2 = drawing.getElementsByTagName('wp:extent')[0];
  return {
    url: 'data:' + (MIME[ext] || 'application/octet-stream') + ';base64,' + b64,
    w: ext2 ? Math.round(Number(ext2.getAttribute('cx')) / 914400 * 96) : null
  };
}

/* ----------------------------- rendering ----------------------------- */
async function renderDocument() {
  const body = S.xml.getElementsByTagName('w:body')[0];
  const ed = $('#body-ed');
  ed.innerHTML = '';
  let list = null, listNum = null;

  for (const node of Array.from(body.children)) {
    if (node.nodeName === 'w:sectPr') { S.sectPr = node.cloneNode(true); continue; }
    if (node.nodeName === 'w:tbl') {
      list = null;
      ed.appendChild(await renderTable(node));
      continue;
    }
    if (node.nodeName !== 'w:p') { S.trailing.push(node.cloneNode(true)); continue; }

    const pPr = kid(node, 'w:pPr');
    const numPr = pPr ? kid(pPr, 'w:numPr') : null;
    const numId = numPr ? val(kid(numPr, 'w:numId')) : null;
    const ilvl = numPr ? Number(val(kid(numPr, 'w:ilvl')) || 0) : 0;

    if (numId && numId !== '0') {
      const fmt = numFormat(numId, ilvl);
      const tag = fmt === 'bullet' ? 'UL' : 'OL';
      if (!list || list.tagName !== tag || listNum !== numId) {
        list = document.createElement(tag.toLowerCase());
        list.dataset.num = numId;
        ed.appendChild(list);
        listNum = numId;
      }
      const li = document.createElement('li');
      if (ilvl) li.dataset.ilvl = String(ilvl);
      await fillPara(li, node, pPr);
      list.appendChild(li);
      continue;
    }

    list = null; listNum = null;
    ed.appendChild(await renderPara(node, pPr));
  }
}

const HEAD_MAP = { Heading1: 'h1', Heading2: 'h2', Heading3: 'h3', Heading4: 'h4',
  Heading5: 'h4', Heading6: 'h4' };

async function renderPara(node, pPr) {
  const style = pPr ? val(kid(pPr, 'w:pStyle')) : null;
  const key = (style || '').replace(/\s/g, '');
  let tag = 'p', cls = '';
  if (HEAD_MAP[key]) tag = HEAD_MAP[key];
  else if (/^title$/i.test(key)) cls = 'dtitle';
  else if (/^(quote|intensequote|blockquote)$/i.test(key)) cls = 'dquote';

  const p = document.createElement(tag);
  if (cls) p.className = cls;
  await fillPara(p, node, pPr);
  return p;
}

async function fillPara(p, node, pPr) {
  if (pPr) {
    S.ppr.push(pPr.cloneNode(true));
    p.dataset.ppr = String(S.ppr.length - 1);
    const jc = val(kid(pPr, 'w:jc'));
    if (jc === 'center') p.style.textAlign = 'center';
    else if (jc === 'right' || jc === 'end') p.style.textAlign = 'right';
    else if (jc === 'both' || jc === 'justify') p.style.textAlign = 'justify';
    const ind = kid(pPr, 'w:ind');
    if (ind && ind.getAttribute('w:left')) {
      const px = Math.round(Number(ind.getAttribute('w:left')) / 1440 * 96);
      if (px > 4 && px < 400) p.style.paddingLeft = px + 'px';
    }
  }
  await fillRuns(p, node);
  if (!p.textContent && !p.querySelector('img,br')) p.appendChild(document.createElement('br'));
}

async function fillRuns(target, container) {
  for (const node of Array.from(container.children)) {
    if (node.nodeName === 'w:r') { await appendRun(target, node); continue; }
    if (node.nodeName === 'w:hyperlink') {
      S.hl.push(node.cloneNode(true));
      const a = document.createElement('a');
      a.dataset.hl = String(S.hl.length - 1);
      a.href = '#';
      await fillRuns(a, node);
      target.appendChild(a);
      continue;
    }
    if (node.nodeName === 'w:ins' || node.nodeName === 'w:smartTag' || node.nodeName === 'w:sdt') {
      await fillRuns(target, node.nodeName === 'w:sdt' ? (kid(node, 'w:sdtContent') || node) : node);
    }
  }
}

async function appendRun(target, r) {
  const rPr = kid(r, 'w:rPr');
  let span = null;
  const mk = () => {
    if (span) return span;
    span = document.createElement('span');
    if (rPr) {
      S.rpr.push(rPr.cloneNode(true));
      span.dataset.rpr = String(S.rpr.length - 1);
      if (kid(rPr, 'w:b')) span.style.fontWeight = '700';
      if (kid(rPr, 'w:i')) span.style.fontStyle = 'italic';
      const deco = [];
      if (kid(rPr, 'w:u') && val(kid(rPr, 'w:u')) !== 'none') deco.push('underline');
      if (kid(rPr, 'w:strike')) deco.push('line-through');
      if (deco.length) span.style.textDecoration = deco.join(' ');
      const color = kid(rPr, 'w:color');
      const cv = color && color.getAttribute('w:val');
      if (cv && /^[0-9a-f]{6}$/i.test(cv) && cv.toLowerCase() !== '000000') span.style.color = '#' + cv;
      const sz = kid(rPr, 'w:sz');
      const szv = sz && sz.getAttribute('w:val');
      if (szv) span.style.fontSize = (Number(szv) / 2) + 'pt';
      const hl = kid(rPr, 'w:highlight');
      if (hl && val(hl) && val(hl) !== 'none') span.style.background = val(hl);
    }
    target.appendChild(span);
    return span;
  };

  for (const n of Array.from(r.children)) {
    if (n.nodeName === 'w:t') { mk().appendChild(document.createTextNode(n.textContent)); }
    else if (n.nodeName === 'w:tab') { mk().appendChild(document.createTextNode('\u2003')); }
    else if (n.nodeName === 'w:br') {
      if (n.getAttribute('w:type') === 'page') {
        const hr = document.createElement('hr');
        hr.className = 'pbreak';
        target.appendChild(hr);
        span = null;
      } else mk().appendChild(document.createElement('br'));
    } else if (n.nodeName === 'w:drawing' || n.nodeName === 'w:pict') {
      S.draw.push(n.cloneNode(true));
      const idx = S.draw.length - 1;
      const img = document.createElement('img');
      img.dataset.draw = String(idx);
      const info = n.nodeName === 'w:drawing' ? await imageFor(n) : null;
      if (info && info.url) { img.src = info.url; if (info.w) img.style.width = info.w + 'px'; }
      else { img.alt = '[image]'; img.src = 'data:image/svg+xml;base64,' +
        btoa('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#e5e7eb"/><text x="60" y="44" font-size="11" text-anchor="middle" fill="#6b7280">image</text></svg>'); }
      target.appendChild(img);
      span = null;
    }
  }
}

async function renderTable(tbl) {
  S.tblx.push(tbl.cloneNode(true));
  const t = document.createElement('table');
  t.dataset.tbl = String(S.tblx.length - 1);
  const tbody = document.createElement('tbody');
  for (const tr of kids(tbl, 'w:tr')) {
    const row = document.createElement('tr');
    for (const tc of kids(tr, 'w:tc')) {
      const td = document.createElement('td');
      const tcPr = kid(tc, 'w:tcPr');
      const wEl = tcPr ? kid(tcPr, 'w:tcW') : null;
      if (wEl && wEl.getAttribute('w:type') === 'dxa') {
        const px = Math.round(Number(wEl.getAttribute('w:w')) / 1440 * 96);
        if (px > 10) td.style.width = px + 'px';
      }
      for (const p of kids(tc, 'w:p')) td.appendChild(await renderPara(p, kid(p, 'w:pPr')));
      if (!td.children.length) td.innerHTML = '<p><br></p>';
      row.appendChild(td);
    }
    tbody.appendChild(row);
  }
  t.appendChild(tbody);
  return t;
}

/* =====================================================================
   Serialising the editor back into WordprocessingML
   ===================================================================== */

function styleIdOf(node) {
  const tag = node.tagName;
  if (tag === 'H1') return 'Heading1';
  if (tag === 'H2') return 'Heading2';
  if (tag === 'H3') return 'Heading3';
  if (tag === 'H4') return 'Heading4';
  if (node.classList.contains('dtitle')) return 'Title';
  if (node.classList.contains('dquote')) return 'Quote';
  return null;
}

/* formatting in force at a text node, read from its ancestors (innermost wins) */
function formatAt(node, stop) {
  const f = { b: null, i: null, u: null, strike: null, color: null, sz: null, rpr: null, hl: null };
  let n = node.parentElement;
  while (n && n !== stop) {
    const tag = n.tagName;
    if (f.b === null && (tag === 'B' || tag === 'STRONG')) f.b = true;
    if (f.i === null && (tag === 'I' || tag === 'EM')) f.i = true;
    if (f.u === null && tag === 'U') f.u = true;
    if (f.strike === null && (tag === 'S' || tag === 'STRIKE' || tag === 'DEL')) f.strike = true;
    if (tag === 'A' && n.dataset.hl !== undefined && f.hl === null) f.hl = n;
    const st = n.style;
    if (st) {
      const fw = st.fontWeight;
      if (f.b === null && fw) f.b = (fw === 'bold' || Number(fw) >= 600);
      if (f.i === null && st.fontStyle) f.i = (st.fontStyle === 'italic' || st.fontStyle === 'oblique');
      const td = st.textDecoration || st.textDecorationLine;
      if (td) {
        if (f.u === null) f.u = td.includes('underline');
        if (f.strike === null) f.strike = td.includes('line-through');
      }
      if (st.color && f.color === null) f.color = cssToHex(st.color);
      if (st.fontSize && f.sz === null) {
        const pt = cssToPt(st.fontSize);
        if (pt) f.sz = Math.round(pt * 2);
      }
    }
    if (tag === 'FONT') {
      if (f.color === null && n.getAttribute('color')) f.color = cssToHex(n.getAttribute('color'));
    }
    if (n.dataset && n.dataset.rpr !== undefined && f.rpr === null) f.rpr = Number(n.dataset.rpr);
    n = n.parentElement;
  }
  f.b = !!f.b; f.i = !!f.i; f.u = !!f.u; f.strike = !!f.strike;
  return f;
}

function cssToHex(c) {
  if (!c) return null;
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
  if (m) {
    const h = (x) => Number(x).toString(16).padStart(2, '0');
    return (h(m[1]) + h(m[2]) + h(m[3])).toUpperCase();
  }
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.slice(1).toUpperCase();
  return null;
}
function cssToPt(v) {
  const m = /^([\d.]+)(px|pt)$/.exec(String(v).trim());
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'pt' ? n : n * 0.75;
}

/* build one <w:r> for a piece of text */
function runFor(doc, text, f, extra) {
  const r = el(doc, 'w:r');
  let rPr = f.rpr !== null && S.rpr[f.rpr] ? S.rpr[f.rpr].cloneNode(true) : el(doc, 'w:rPr');
  rPr = doc.importNode(rPr, true);
  setR(rPr, 'w:b', f.b ? {} : null);
  setR(rPr, 'w:bCs', f.b ? {} : null);
  setR(rPr, 'w:i', f.i ? {} : null);
  setR(rPr, 'w:iCs', f.i ? {} : null);
  setR(rPr, 'w:strike', f.strike ? {} : null);
  setR(rPr, 'w:u', f.u ? { 'w:val': 'single' } : null);
  if (f.color) setR(rPr, 'w:color', { 'w:val': f.color });
  if (f.sz) { setR(rPr, 'w:sz', { 'w:val': String(f.sz) }); setR(rPr, 'w:szCs', { 'w:val': String(f.sz) }); }
  if (rPr.children.length) r.appendChild(rPr);
  if (extra) { r.appendChild(extra); return r; }
  const t = el(doc, 'w:t', { 'xml:space': 'preserve' });
  t.textContent = text;
  r.appendChild(t);
  return r;
}

/* walk a block element and return [{hl, node}] in order */
function runsFrom(doc, block) {
  const out = [];
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = walker.nextNode();
  while (n) {
    if (n.nodeType === 3) {
      const text = n.nodeValue;
      if (text && text !== '\u200b') {
        const f = formatAt(n, block);
        out.push({ hl: f.hl, node: runFor(doc, text.replace(/\u200b/g, ''), f) });
      }
    } else if (n.tagName === 'BR') {
      const f = formatAt(n, block);
      out.push({ hl: f.hl, node: runFor(doc, '', f, el(doc, 'w:br')) });
    } else if (n.tagName === 'IMG' && n.dataset.draw !== undefined) {
      const src = S.draw[Number(n.dataset.draw)];
      if (src) {
        const r = el(doc, 'w:r');
        r.appendChild(doc.importNode(src, true));
        out.push({ hl: null, node: r });
      }
    }
    n = walker.nextNode();
  }
  return out;
}

function paraXml(doc, block, opts) {
  opts = opts || {};
  const p = el(doc, 'w:p');
  let pPr = null;
  const base = block.dataset && block.dataset.ppr !== undefined ? S.ppr[Number(block.dataset.ppr)] : null;
  pPr = base ? doc.importNode(base.cloneNode(true), true) : el(doc, 'w:pPr');

  const sid = styleIdOf(block);
  setP(pPr, 'w:pStyle', sid ? { 'w:val': sid } : null);

  const align = block.style.textAlign;
  if (align === 'center') setP(pPr, 'w:jc', { 'w:val': 'center' });
  else if (align === 'right') setP(pPr, 'w:jc', { 'w:val': 'right' });
  else if (align === 'justify') setP(pPr, 'w:jc', { 'w:val': 'both' });
  else if (align === 'left') setP(pPr, 'w:jc', { 'w:val': 'left' });

  if (opts.numId) {
    const numPr = setP(pPr, 'w:numPr', {});
    numPr.appendChild(el(doc, 'w:ilvl', { 'w:val': String(opts.ilvl || 0) }));
    numPr.appendChild(el(doc, 'w:numId', { 'w:val': String(opts.numId) }));
    if (!kid(pPr, 'w:ind')) setP(pPr, 'w:ind', { 'w:left': String(720 * ((opts.ilvl || 0) + 1)), 'w:hanging': '360' });
  } else {
    setP(pPr, 'w:numPr', null);
  }
  if (pPr.children.length) p.appendChild(pPr);

  const segs = runsFrom(doc, block);
  let curHl = null, holder = null;
  for (const seg of segs) {
    if (seg.hl !== curHl) {
      curHl = seg.hl;
      if (curHl) {
        const src = S.hl[Number(curHl.dataset.hl)];
        holder = doc.importNode(src.cloneNode(true), true);
        Array.from(holder.children).forEach((c) => c.remove());
        p.appendChild(holder);
      } else holder = null;
    }
    (holder || p).appendChild(seg.node);
  }
  return p;
}

function tableXml(doc, table) {
  const src = table.dataset.tbl !== undefined ? S.tblx[Number(table.dataset.tbl)] : null;
  const tbl = el(doc, 'w:tbl');
  if (src) {
    const pr = kid(src, 'w:tblPr');
    const grid = kid(src, 'w:tblGrid');
    if (pr) tbl.appendChild(doc.importNode(pr.cloneNode(true), true));
    if (grid) tbl.appendChild(doc.importNode(grid.cloneNode(true), true));
  } else {
    const pr = el(doc, 'w:tblPr');
    pr.appendChild(el(doc, 'w:tblStyle', { 'w:val': 'TableGrid' }));
    pr.appendChild(el(doc, 'w:tblW', { 'w:w': '0', 'w:type': 'auto' }));
    const bd = el(doc, 'w:tblBorders');
    for (const side of ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']) {
      bd.appendChild(el(doc, 'w:' + side, { 'w:val': 'single', 'w:sz': '4', 'w:space': '0', 'w:color': 'AAAAAA' }));
    }
    pr.appendChild(bd);
    tbl.appendChild(pr);
  }
  const srcRows = src ? kids(src, 'w:tr') : [];
  Array.from(table.querySelectorAll('tr')).forEach((domRow, ri) => {
    const tr = el(doc, 'w:tr');
    const srcRow = srcRows[ri] || null;
    const srcCells = srcRow ? kids(srcRow, 'w:tc') : [];
    if (srcRow) {
      const trPr = kid(srcRow, 'w:trPr');
      if (trPr) tr.appendChild(doc.importNode(trPr.cloneNode(true), true));
    }
    Array.from(domRow.children).forEach((td, ci) => {
      const tc = el(doc, 'w:tc');
      const srcCell = srcCells[ci] || null;
      const tcPr = srcCell ? kid(srcCell, 'w:tcPr') : null;
      if (tcPr) tc.appendChild(doc.importNode(tcPr.cloneNode(true), true));
      const blocks = Array.from(td.children).filter((c) => /^(P|H1|H2|H3|H4|DIV)$/.test(c.tagName));
      if (blocks.length) blocks.forEach((b) => tc.appendChild(paraXml(doc, b)));
      else {
        const fake = document.createElement('p');
        fake.textContent = td.textContent;
        tc.appendChild(paraXml(doc, fake));
      }
      tr.appendChild(tc);
    });
    if (tr.querySelector('w\\:tc') || kids(tr, 'w:tc').length) tbl.appendChild(tr);
  });
  return tbl;
}

function buildBody() {
  const doc = S.xml;
  const body = doc.getElementsByTagName('w:body')[0];
  Array.from(body.children).forEach((c) => c.remove());
  const ed = $('#body-ed');

  const pushBlock = (node) => {
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (tag === 'TABLE') { body.appendChild(tableXml(doc, node)); return; }
    if (tag === 'HR') {
      const p = el(doc, 'w:p');
      const r = el(doc, 'w:r');
      r.appendChild(el(doc, 'w:br', { 'w:type': 'page' }));
      p.appendChild(r);
      body.appendChild(p);
      return;
    }
    if (tag === 'UL' || tag === 'OL') {
      const numId = ensureNum(tag === 'UL' ? 'bullet' : 'decimal', node);
      walkList(node, numId, 0);
      return;
    }
    if (tag === 'DIV') { Array.from(node.children).forEach(pushBlock); return; }
    body.appendChild(paraXml(doc, node));
  };

  const walkList = (list, numId, depth) => {
    for (const li of Array.from(list.children)) {
      if (li.tagName !== 'LI') continue;
      const nested = Array.from(li.children).filter((c) => c.tagName === 'UL' || c.tagName === 'OL');
      const lvl = depth + (li.dataset.ilvl ? Number(li.dataset.ilvl) : 0);
      const clone = li.cloneNode(true);
      Array.from(clone.children).filter((c) => c.tagName === 'UL' || c.tagName === 'OL').forEach((c) => c.remove());
      body.appendChild(paraXml(doc, clone, { numId, ilvl: lvl }));
      for (const sub of nested) {
        const subId = ensureNum(sub.tagName === 'UL' ? 'bullet' : 'decimal', sub);
        walkList(sub, subId, depth + 1);
      }
    }
  };

  Array.from(ed.children).forEach(pushBlock);
  if (!body.children.length) body.appendChild(el(doc, 'w:p'));
  S.trailing.forEach((n) => body.appendChild(doc.importNode(n.cloneNode(true), true)));
  if (S.sectPr) body.appendChild(doc.importNode(S.sectPr.cloneNode(true), true));
  return doc;
}

/* ------------------- numbering + styles injection ------------------- */
const BULLET_ABS = 9876;
const DEC_ABS = 9877;

function ensureNum(kind, listEl) {
  if (listEl && listEl.dataset.num) {
    const existing = listEl.dataset.num;
    const fmt = numFormat(existing, 0);
    const want = kind === 'bullet' ? 'bullet' : 'decimal';
    if ((fmt === 'bullet') === (want === 'bullet')) return existing;
  }
  if (S.numIds[kind]) return S.numIds[kind];

  if (!S.numbering) {
    S.numbering = parseXml('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<w:numbering xmlns:w="' + W + '"></w:numbering>');
  }
  const root = S.numbering.documentElement;
  const nd = S.numbering;
  const absId = kind === 'bullet' ? BULLET_ABS : DEC_ABS;

  if (!Array.from(root.getElementsByTagName('w:abstractNum')).some((a) => a.getAttribute('w:abstractNumId') === String(absId))) {
    const abs = nd.createElementNS(W, 'w:abstractNum');
    abs.setAttribute('w:abstractNumId', String(absId));
    const nsid = nd.createElementNS(W, 'w:nsid');
    nsid.setAttribute('w:val', kind === 'bullet' ? '0A1B2C3D' : '0A1B2C3E');
    abs.appendChild(nsid);
    const mlt = nd.createElementNS(W, 'w:multiLevelType');
    mlt.setAttribute('w:val', 'hybridMultilevel');
    abs.appendChild(mlt);
    for (let i = 0; i < 6; i++) {
      const lvl = nd.createElementNS(W, 'w:lvl');
      lvl.setAttribute('w:ilvl', String(i));
      const add = (n, a) => { const e = nd.createElementNS(W, n); for (const k in a) e.setAttribute(k, a[k]); lvl.appendChild(e); return e; };
      add('w:start', { 'w:val': '1' });
      add('w:numFmt', { 'w:val': kind === 'bullet' ? 'bullet' : ['decimal', 'lowerLetter', 'lowerRoman'][i % 3] });
      add('w:lvlText', { 'w:val': kind === 'bullet' ? ['\u25CF', '\u25CB', '\u25AA'][i % 3] : '%' + (i + 1) + '.' });
      add('w:lvlJc', { 'w:val': 'left' });
      const pPr = nd.createElementNS(W, 'w:pPr');
      const ind = nd.createElementNS(W, 'w:ind');
      ind.setAttribute('w:left', String(720 * (i + 1)));
      ind.setAttribute('w:hanging', '360');
      pPr.appendChild(ind);
      lvl.appendChild(pPr);
      if (kind === 'bullet') {
        const rPr = nd.createElementNS(W, 'w:rPr');
        const f = nd.createElementNS(W, 'w:rFonts');
        f.setAttribute('w:ascii', 'Symbol'); f.setAttribute('w:hAnsi', 'Symbol'); f.setAttribute('w:hint', 'default');
        rPr.appendChild(f); lvl.appendChild(rPr);
      }
      abs.appendChild(lvl);
    }
    const firstNum = root.getElementsByTagName('w:num')[0];
    root.insertBefore(abs, firstNum || null);
  }

  let maxId = 0;
  for (const n of Array.from(root.getElementsByTagName('w:num'))) {
    maxId = Math.max(maxId, Number(n.getAttribute('w:numId')) || 0);
  }
  const numId = String(Math.max(maxId + 1, 900));
  const num = nd.createElementNS(W, 'w:num');
  num.setAttribute('w:numId', numId);
  const a = nd.createElementNS(W, 'w:abstractNumId');
  a.setAttribute('w:val', String(absId));
  num.appendChild(a);
  root.appendChild(num);
  S.numIds[kind] = numId;
  S.numDirty = true;
  return numId;
}

const STYLE_DEFS = {
  Title: { name: 'Title', sz: 56, bold: true, color: '111111', after: 240 },
  Heading1: { name: 'heading 1', sz: 40, bold: true, color: '1F2A44', before: 240, after: 120, outline: 0 },
  Heading2: { name: 'heading 2', sz: 32, bold: true, color: '1F2A44', before: 200, after: 100, outline: 1 },
  Heading3: { name: 'heading 3', sz: 26, bold: true, color: '1F2A44', before: 180, after: 80, outline: 2 },
  Heading4: { name: 'heading 4', sz: 23, bold: true, color: '1F2A44', before: 160, after: 80, outline: 3 },
  Quote: { name: 'Quote', italic: true, color: '475569', before: 120, after: 120 }
};

function ensureStyles(usedIds) {
  if (!usedIds.length) return;
  if (!S.styles) {
    S.styles = parseXml('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<w:styles xmlns:w="' + W + '"></w:styles>');
    S.stylesDirty = true;
  }
  const root = S.styles.documentElement;
  const have = new Set(Array.from(root.getElementsByTagName('w:style')).map((s) => s.getAttribute('w:styleId')));
  const sd = S.styles;
  for (const id of usedIds) {
    if (have.has(id) || !STYLE_DEFS[id]) continue;
    const d = STYLE_DEFS[id];
    const st = sd.createElementNS(W, 'w:style');
    st.setAttribute('w:type', 'paragraph');
    st.setAttribute('w:styleId', id);
    const add = (parent, n, attrs) => { const e = sd.createElementNS(W, n); for (const k in (attrs || {})) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
    add(st, 'w:name', { 'w:val': d.name });
    add(st, 'w:basedOn', { 'w:val': 'Normal' });
    add(st, 'w:qFormat');
    const pPr = add(st, 'w:pPr');
    if (d.before || d.after) add(pPr, 'w:spacing', { 'w:before': String(d.before || 0), 'w:after': String(d.after || 0) });
    if (d.outline !== undefined) add(pPr, 'w:outlineLvl', { 'w:val': String(d.outline) });
    const rPr = add(st, 'w:rPr');
    if (d.bold) { add(rPr, 'w:b'); add(rPr, 'w:bCs'); }
    if (d.italic) { add(rPr, 'w:i'); }
    if (d.color) add(rPr, 'w:color', { 'w:val': d.color });
    if (d.sz) { add(rPr, 'w:sz', { 'w:val': String(d.sz) }); add(rPr, 'w:szCs', { 'w:val': String(d.sz) }); }
    root.appendChild(st);
    S.stylesDirty = true;
  }
}

function ensureRel(target, type) {
  if (!S.rels) return;
  const rels = S.rels.documentElement;
  const found = Array.from(rels.getElementsByTagName('Relationship'))
    .find((r) => r.getAttribute('Target') === target);
  if (found) return;
  let max = 0;
  for (const r of Array.from(rels.getElementsByTagName('Relationship'))) {
    const m = /^rId(\d+)$/.exec(r.getAttribute('Id') || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  const rel = S.rels.createElement('Relationship');
  rel.setAttribute('Id', 'rId' + (max + 1));
  rel.setAttribute('Type', type);
  rel.setAttribute('Target', target);
  rels.appendChild(rel);
  S.relsDirty = true;
}

async function ensureContentType(partName, contentType) {
  const f = S.zip.file('[Content_Types].xml');
  if (!f) return;
  const txt = await f.async('string');
  if (txt.includes('PartName="' + partName + '"')) return;
  const add = '<Override PartName="' + partName + '" ContentType="' + contentType + '"/>';
  S.zip.file('[Content_Types].xml', txt.replace('</Types>', add + '</Types>'));
}

/* ------------------------------- saving ------------------------------- */
async function save(saveAs) {
  if (S.kind === 'txt') {
    const lines = Array.from($('#body-ed').children).map((b) => b.innerText.replace(/\n$/, ''));
    const bytes = new TextEncoder().encode(lines.join('\r\n'));
    return finishSave(bytes, saveAs);
  }
  try {
    buildBody();
    const used = [];
    $('#body-ed').querySelectorAll('h1,h2,h3,h4,.dtitle,.dquote').forEach((n) => {
      const id = styleIdOf(n);
      if (id && !used.includes(id)) used.push(id);
    });
    ensureStyles(used);

    S.zip.file('word/document.xml', xmlText(S.xml));
    if (S.numDirty && S.numbering) {
      S.zip.file('word/numbering.xml', xmlText(S.numbering));
      ensureRel('numbering.xml', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering');
      await ensureContentType('/word/numbering.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml');
    }
    if (S.stylesDirty && S.styles) {
      S.zip.file('word/styles.xml', xmlText(S.styles));
      ensureRel('styles.xml', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles');
      await ensureContentType('/word/styles.xml',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml');
    }
    if (S.relsDirty && S.rels) S.zip.file('word/_rels/document.xml.rels', xmlText(S.rels));

    const bytes = await S.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    return finishSave(bytes, saveAs);
  } catch (e) {
    console.error(e);
    toast('Could not save: ' + e.message);
  }
}

async function finishSave(bytes, saveAs) {
  const res = await api.saveFile({
    data: bytesToB64(bytes), name: S.name, targetPath: S.localPath, saveAs: !!saveAs
  });
  if (res.cancelled) return;
  if (!res.ok) { toast('Could not save: ' + (res.error || 'unknown error')); return; }
  S.localPath = res.path;
  S.name = res.path.split(/[\\/]/).pop();
  $('#fname').textContent = S.name;
  document.title = S.name;
  markClean();
  toast('Saved to ' + res.path);
}

/* --------------------------- blank document --------------------------- */
const MIN_DOC = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<w:document xmlns:w="' + W + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
  '<w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
  '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>' +
  '</w:sectPr></w:body></w:document>';

const MIN_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
  '</Types>';

const MIN_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>';

const MIN_DOCRELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
  '</Relationships>';

const MIN_STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<w:styles xmlns:w="' + W + '">' +
  '<w:docDefaults><w:rPrDefault><w:rPr>' +
  '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/>' +
  '</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/>' +
  '<w:tblPr><w:tblBorders>' +
  '<w:top w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/><w:left w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/>' +
  '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/><w:right w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/>' +
  '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/>' +
  '</w:tblBorders></w:tblPr></w:style></w:styles>';

async function blank() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', MIN_TYPES);
  zip.folder('_rels').file('.rels', MIN_RELS);
  const w = zip.folder('word');
  w.file('document.xml', MIN_DOC);
  w.file('styles.xml', MIN_STYLES);
  w.folder('_rels').file('document.xml.rels', MIN_DOCRELS);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  S.name = 'Untitled.docx';
  document.title = S.name;
  $('#fname').textContent = S.name;
  await loadDocx(bytes);
  $('#note').textContent = 'New document';
}

/* ------------------------------ editing ------------------------------ */
const cmd = (name, arg) => { document.execCommand(name, false, arg === undefined ? null : arg); $('#body-ed').focus(); markDirty(); };

function currentBlock() {
  const sel = window.getSelection();
  if (!sel || !sel.anchorNode) return null;
  let n = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
  const ed = $('#body-ed');
  while (n && n !== ed) {
    if (/^(P|H1|H2|H3|H4|LI|TD|DIV)$/.test(n.tagName)) return n;
    n = n.parentElement;
  }
  return null;
}

function applyStyle(value) {
  const block = currentBlock();
  if (!block) return;
  if (block.tagName === 'LI' || block.tagName === 'TD') {
    toast('Paragraph styles do not apply inside lists or tables');
    return;
  }
  const tag = HEAD_MAP[value] || 'p';
  document.execCommand('formatBlock', false, '<' + tag + '>');
  const nb = currentBlock();
  if (!nb) return;
  nb.classList.remove('dtitle', 'dquote');
  if (value === 'Title') nb.classList.add('dtitle');
  if (value === 'Quote') nb.classList.add('dquote');
  $('#body-ed').focus();
  markDirty();
}

function applySize(pt) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) { toast('Select some text first'); return; }
  document.execCommand('fontSize', false, '7');
  $('#body-ed').querySelectorAll('font[size="7"]').forEach((f) => {
    const span = document.createElement('span');
    span.style.fontSize = pt + 'pt';
    while (f.firstChild) span.appendChild(f.firstChild);
    f.replaceWith(span);
  });
  $('#body-ed').focus();
  markDirty();
}

function insertTable() {
  const spec = prompt('Table size (rows x columns)', '3 x 3');
  if (!spec) return;
  const m = /(\d+)\s*[x\u00d7,]\s*(\d+)/i.exec(spec);
  const rows = Math.min(Math.max(m ? Number(m[1]) : 3, 1), 40);
  const cols = Math.min(Math.max(m ? Number(m[2]) : 3, 1), 12);
  let html = '<table><tbody>';
  for (let r = 0; r < rows; r++) {
    html += '<tr>';
    for (let c = 0; c < cols; c++) html += '<td><p><br></p></td>';
    html += '</tr>';
  }
  html += '</tbody></table><p><br></p>';
  document.execCommand('insertHTML', false, html);
  markDirty();
}

function markDirty() {
  if (!S.dirty) { S.dirty = true; $('#dirty').hidden = false; }
  clearTimeout(markDirty._t);
  markDirty._t = setTimeout(updateStats, 400);
}
function markClean() { S.dirty = false; $('#dirty').hidden = true; }

function updateStats() {
  const text = $('#body-ed').innerText || '';
  const words = (text.match(/\S+/g) || []).length;
  const chars = text.replace(/\s/g, '').length;
  const paras = $('#body-ed').querySelectorAll('p,h1,h2,h3,h4,li').length;
  $('#stats').textContent = words + ' words \u00b7 ' + chars + ' characters \u00b7 ' + paras + ' paragraphs';
}

function syncToolbar() {
  const q = (c) => { try { return document.queryCommandState(c); } catch (e) { return false; } };
  $('#b').classList.toggle('on', q('bold'));
  $('#i').classList.toggle('on', q('italic'));
  $('#u').classList.toggle('on', q('underline'));
  $('#s').classList.toggle('on', q('strikeThrough'));
  const block = currentBlock();
  if (block) {
    const id = styleIdOf(block) || '';
    const sel = $('#pstyle');
    if (sel.value !== id) sel.value = id;
  }
}

/* ------------------------------- wiring ------------------------------- */
function wire() {
  document.execCommand('styleWithCSS', false, true);
  document.execCommand('defaultParagraphSeparator', false, 'p');

  $('#undo').onclick = () => cmd('undo');
  $('#redo').onclick = () => cmd('redo');
  $('#b').onclick = () => cmd('bold');
  $('#i').onclick = () => cmd('italic');
  $('#u').onclick = () => cmd('underline');
  $('#s').onclick = () => cmd('strikeThrough');
  $('#clearfmt').onclick = () => cmd('removeFormat');
  $('#color').oninput = (e) => cmd('foreColor', e.target.value);
  $('#al').onclick = () => cmd('justifyLeft');
  $('#ac').onclick = () => cmd('justifyCenter');
  $('#ar').onclick = () => cmd('justifyRight');
  $('#aj').onclick = () => cmd('justifyFull');
  $('#ul').onclick = () => cmd('insertUnorderedList');
  $('#ol').onclick = () => cmd('insertOrderedList');
  $('#table').onclick = insertTable;
  $('#pstyle').onchange = (e) => applyStyle(e.target.value);
  $('#fsize').onchange = (e) => { if (e.target.value) applySize(e.target.value); e.target.value = ''; };
  $('#btn-save').onclick = () => save(false);
  $('#btn-print').onclick = () => api.printThisPage();

  $('#search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const q = e.target.value.trim();
    if (!q) return;
    const found = window.find(q, false, e.shiftKey, true, false, false, false);
    $('#searchinfo').textContent = found ? '' : 'not found';
  });

  const ed = $('#body-ed');
  ed.addEventListener('input', markDirty);
  ed.addEventListener('keyup', syncToolbar);
  ed.addEventListener('mouseup', syncToolbar);
  ed.addEventListener('paste', (e) => {
    const html = e.clipboardData.getData('text/html');
    if (!html) return;
    e.preventDefault();
    const clean = html.replace(/<(script|style|meta|link)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/\son\w+="[^"]*"/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');
    document.execCommand('insertHTML', false, clean);
    markDirty();
  });

  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === 's') { e.preventDefault(); save(e.shiftKey); }
    else if (k === 'f') { e.preventDefault(); $('#search').focus(); $('#search').select(); }
    else if (k === 'p') { e.preventDefault(); api.printThisPage(); }
  });

  window.addEventListener('beforeunload', (e) => {
    if (!S.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });
}

wire();
load();
window.__curvyDoc = { S, buildBody, save, updateStats, applyStyle, insertTable };
