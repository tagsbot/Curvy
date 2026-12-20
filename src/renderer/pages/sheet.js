'use strict';
/* Curvy spreadsheet: read, edit and write .xlsx / .csv with live formulas. */

const api = window.curvyPage;
const $ = (s) => document.querySelector(s);

const S = {
  src: null, name: 'sheet.xlsx', localPath: null,
  wb: null,                 // SheetJS workbook
  sheets: [],               // [{ name, cells: Map, rows, cols }]
  active: 0,
  sel: { r: 0, c: 0 },
  dirty: false,
  undo: []
};

const MIN_ROWS = 40;
const MIN_COLS = 12;

const toast = (m) => {
  const t = $('#toast');
  t.textContent = m;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2400);
};

/* --------------------------- cell naming --------------------------- */
function colName(c) {
  let s = '';
  c += 1;
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s;
}
function colIndex(name) {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
const addr = (r, c) => colName(c) + (r + 1);
function parseAddr(ref) {
  const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(ref);
  if (!m) return null;
  return { c: colIndex(m[1]), r: Number(m[2]) - 1 };
}

const sheet = () => S.sheets[S.active];
const cellAt = (r, c) => sheet().cells.get(addr(r, c));

/* ----------------------------- loading ----------------------------- */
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

async function load() {
  const params = new URLSearchParams(location.search);
  S.src = params.get('src');
  if (!S.src) { blank(); return; }

  const r = await api.readFile(S.src);
  if (!r.ok) { toast(r.error || 'Could not read the file'); blank(); return; }

  S.name = r.name || 'sheet.xlsx';
  S.localPath = r.path || null;
  document.title = S.name;
  $('#fname').textContent = S.name;

  try {
    S.wb = XLSX.read(b64ToBytes(r.data), { type: 'array', cellNF: true, cellDates: true, cellFormula: true });
  } catch (e) {
    toast('Could not open: ' + e.message);
    blank();
    return;
  }

  S.sheets = S.wb.SheetNames.map((name) => fromWorksheet(name, S.wb.Sheets[name]));
  if (!S.sheets.length) return blank();
  S.active = 0;
  renderTabs();
  renderGrid();
}

function blank() {
  S.sheets = [{ name: 'Sheet1', cells: new Map(), rows: MIN_ROWS, cols: MIN_COLS }];
  $('#fname').textContent = S.name;
  renderTabs();
  renderGrid();
}

function fromWorksheet(name, ws) {
  const cells = new Map();
  let rows = MIN_ROWS;
  let cols = MIN_COLS;
  const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
  if (range) {
    rows = Math.max(MIN_ROWS, range.e.r + 1);
    cols = Math.max(MIN_COLS, range.e.c + 1);
  }
  for (const key of Object.keys(ws)) {
    if (key.startsWith('!')) continue;
    const cell = ws[key];
    const entry = {};
    if (cell.f) entry.f = '=' + cell.f;
    if (cell.v !== undefined) entry.v = cell.v instanceof Date ? cell.v : cell.v;
    if (cell.z) entry.z = cell.z;
    if (cell.t) entry.t = cell.t;
    cells.set(key.toUpperCase(), entry);
  }
  return { name, cells, rows: rows + 6, cols: cols + 2 };
}

/* --------------------------- formula engine ------------------------ */
const FN = {
  SUM: (a) => flat(a).filter(isNum).reduce((x, y) => x + y, 0),
  AVERAGE: (a) => { const v = flat(a).filter(isNum); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0; },
  MIN: (a) => Math.min(...flat(a).filter(isNum)),
  MAX: (a) => Math.max(...flat(a).filter(isNum)),
  COUNT: (a) => flat(a).filter(isNum).length,
  COUNTA: (a) => flat(a).filter((v) => v !== '' && v !== null && v !== undefined).length,
  ROUND: (a) => { const d = a[1] === undefined ? 0 : num(a[1]); const p = Math.pow(10, d); return Math.round(num(a[0]) * p) / p; },
  ROUNDUP: (a) => { const p = Math.pow(10, a[1] === undefined ? 0 : num(a[1])); return Math.ceil(num(a[0]) * p) / p; },
  ROUNDDOWN: (a) => { const p = Math.pow(10, a[1] === undefined ? 0 : num(a[1])); return Math.floor(num(a[0]) * p) / p; },
  ABS: (a) => Math.abs(num(a[0])),
  SQRT: (a) => Math.sqrt(num(a[0])),
  POWER: (a) => Math.pow(num(a[0]), num(a[1])),
  INT: (a) => Math.floor(num(a[0])),
  MOD: (a) => num(a[0]) % num(a[1]),
  IF: (a) => (truthy(a[0]) ? a[1] : (a[2] === undefined ? false : a[2])),
  IFERROR: (a) => (a[0] instanceof Error || (typeof a[0] === 'string' && a[0].startsWith('#')) ? a[1] : a[0]),
  AND: (a) => flat(a).every(truthy),
  OR: (a) => flat(a).some(truthy),
  NOT: (a) => !truthy(a[0]),
  LEN: (a) => String(a[0] === undefined ? '' : a[0]).length,
  UPPER: (a) => String(a[0] || '').toUpperCase(),
  LOWER: (a) => String(a[0] || '').toLowerCase(),
  TRIM: (a) => String(a[0] || '').trim(),
  LEFT: (a) => String(a[0] || '').slice(0, a[1] === undefined ? 1 : num(a[1])),
  RIGHT: (a) => { const n = a[1] === undefined ? 1 : num(a[1]); return String(a[0] || '').slice(-n); },
  MID: (a) => String(a[0] || '').substr(num(a[1]) - 1, num(a[2])),
  CONCAT: (a) => flat(a).join(''),
  CONCATENATE: (a) => flat(a).join(''),
  TODAY: () => new Date(),
  NOW: () => new Date(),
  SUMIF: (a, raw) => sumIf(raw, false),
  COUNTIF: (a, raw) => sumIf(raw, true),
  VLOOKUP: (a, raw) => vlookup(raw)
};

const isNum = (v) => typeof v === 'number' && isFinite(v);
const num = (v) => {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  const n = parseFloat(v);
  return isFinite(n) ? n : 0;
};
const truthy = (v) => !(v === false || v === 0 || v === '' || v === undefined || v === null);
function flat(arr) {
  const out = [];
  for (const a of arr) Array.isArray(a) ? out.push(...flat(a)) : out.push(a);
  return out;
}

function matches(value, criteria) {
  const c = String(criteria).trim();
  const m = /^(>=|<=|<>|>|<|=)?\s*(.*)$/.exec(c);
  const op = m[1] || '=';
  const target = m[2];
  const tn = parseFloat(target);
  const vn = typeof value === 'number' ? value : parseFloat(value);
  if (isFinite(tn) && isFinite(vn)) {
    switch (op) {
      case '>': return vn > tn; case '<': return vn < tn;
      case '>=': return vn >= tn; case '<=': return vn <= tn;
      case '<>': return vn !== tn; default: return vn === tn;
    }
  }
  const vs = String(value === undefined ? '' : value).toLowerCase();
  const ts = target.toLowerCase();
  return op === '<>' ? vs !== ts : vs === ts;
}

function sumIf(rawArgs, countOnly) {
  const range = rangeValues(rawArgs[0]);
  const crit = evalNode(rawArgs[1]);
  const sumRange = rawArgs[2] ? rangeValues(rawArgs[2]) : range;
  let total = 0;
  let count = 0;
  range.forEach((v, i) => {
    if (!matches(v, crit)) return;
    count++;
    const sv = sumRange[i];
    if (isNum(sv)) total += sv;
  });
  return countOnly ? count : total;
}

function vlookup(rawArgs) {
  const needle = evalNode(rawArgs[0]);
  const grid = rangeGrid(rawArgs[1]);
  const col = num(evalNode(rawArgs[2])) - 1;
  for (const row of grid) {
    if (matches(row[0], needle)) return row[col] === undefined ? '' : row[col];
  }
  return '#N/A';
}

/* --------- tokenizer + recursive-descent parser --------- */
function tokenize(src) {
  const t = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      t.push({ type: 'num', value: parseFloat(src.slice(i, j)) });
      i = j; continue;
    }
    if (ch === '"') {
      let j = i + 1; let s = '';
      while (j < src.length && src[j] !== '"') { s += src[j]; j++; }
      t.push({ type: 'str', value: s });
      i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_$.]/.test(src[j])) j++;
      let word = src.slice(i, j);
      i = j;
      if (src[i] === ':' && /^\$?[A-Za-z]+\$?\d+$/.test(word)) {
        let k = i + 1;
        while (k < src.length && /[A-Za-z0-9_$]/.test(src[k])) k++;
        t.push({ type: 'range', value: word + ':' + src.slice(i + 1, k) });
        i = k; continue;
      }
      if (src[i] === '(') t.push({ type: 'fn', value: word.toUpperCase() });
      else if (/^\$?[A-Za-z]+\$?\d+$/.test(word)) t.push({ type: 'ref', value: word.replace(/\$/g, '').toUpperCase() });
      else t.push({ type: 'name', value: word.toUpperCase() });
      continue;
    }
    if (src.startsWith('<=', i) || src.startsWith('>=', i) || src.startsWith('<>', i)) {
      t.push({ type: 'op', value: src.slice(i, i + 2) }); i += 2; continue;
    }
    t.push({ type: 'op', value: ch });
    i++;
  }
  return t;
}

function parse(tokens) {
  let p = 0;
  const peek = () => tokens[p];
  const eat = (v) => { if (peek() && (v === undefined || peek().value === v)) return tokens[p++]; return null; };

  function expr() {
    let left = concatExpr();
    while (peek() && peek().type === 'op' && ['=', '<', '>', '<=', '>=', '<>'].includes(peek().value)) {
      const op = tokens[p++].value;
      left = { kind: 'cmp', op, left, right: concatExpr() };
    }
    return left;
  }
  function concatExpr() {
    let left = addExpr();
    while (peek() && peek().value === '&') { p++; left = { kind: 'cat', left, right: addExpr() }; }
    return left;
  }
  function addExpr() {
    let left = mulExpr();
    while (peek() && (peek().value === '+' || peek().value === '-')) {
      const op = tokens[p++].value;
      left = { kind: 'bin', op, left, right: mulExpr() };
    }
    return left;
  }
  function mulExpr() {
    let left = powExpr();
    while (peek() && (peek().value === '*' || peek().value === '/')) {
      const op = tokens[p++].value;
      left = { kind: 'bin', op, left, right: powExpr() };
    }
    return left;
  }
  function powExpr() {
    let left = unary();
    while (peek() && peek().value === '^') { p++; left = { kind: 'bin', op: '^', left, right: unary() }; }
    return left;
  }
  function unary() {
    if (peek() && (peek().value === '-' || peek().value === '+')) {
      const op = tokens[p++].value;
      return { kind: 'unary', op, arg: unary() };
    }
    return primary();
  }
  function primary() {
    const tok = tokens[p];
    if (!tok) return { kind: 'lit', value: '' };
    if (tok.type === 'num' || tok.type === 'str') { p++; return { kind: 'lit', value: tok.value }; }
    if (tok.type === 'ref') { p++; return { kind: 'ref', value: tok.value }; }
    if (tok.type === 'range') { p++; return { kind: 'range', value: tok.value.toUpperCase() }; }
    if (tok.type === 'name') {
      p++;
      if (tok.value === 'TRUE') return { kind: 'lit', value: true };
      if (tok.value === 'FALSE') return { kind: 'lit', value: false };
      return { kind: 'lit', value: tok.value };
    }
    if (tok.type === 'fn') {
      p++; eat('(');
      const args = [];
      if (peek() && peek().value !== ')') {
        args.push(expr());
        while (peek() && (peek().value === ',' || peek().value === ';')) { p++; args.push(expr()); }
      }
      eat(')');
      return { kind: 'call', name: tok.value, args };
    }
    if (tok.value === '(') { p++; const e = expr(); eat(')'); return e; }
    p++;
    return { kind: 'lit', value: '' };
  }
  return expr();
}

/* --------- evaluation --------- */
let evalDepth = 0;
const visiting = new Set();

function rangeValues(node) {
  const grid = rangeGrid(node);
  return flat(grid);
}
function rangeGrid(node) {
  if (!node) return [];
  if (node.kind === 'range') {
    const [a, b] = node.value.split(':');
    const A = parseAddr(a);
    const B = parseAddr(b);
    if (!A || !B) return [];
    const out = [];
    for (let r = Math.min(A.r, B.r); r <= Math.max(A.r, B.r); r++) {
      const row = [];
      for (let c = Math.min(A.c, B.c); c <= Math.max(A.c, B.c); c++) row.push(valueOf(addr(r, c)));
      out.push(row);
    }
    return out;
  }
  return [[evalNode(node)]];
}

function evalNode(node) {
  switch (node.kind) {
    case 'lit': return node.value;
    case 'ref': return valueOf(node.value);
    case 'range': return rangeValues(node);
    case 'unary': {
      const v = evalNode(node.arg);
      return node.op === '-' ? -num(v) : num(v);
    }
    case 'cat': return String(evalNode(node.left) ?? '') + String(evalNode(node.right) ?? '');
    case 'cmp': {
      const a = evalNode(node.left);
      const b = evalNode(node.right);
      const an = typeof a === 'number' ? a : parseFloat(a);
      const bn = typeof b === 'number' ? b : parseFloat(b);
      const cmpNum = isFinite(an) && isFinite(bn);
      const x = cmpNum ? an : String(a ?? '').toLowerCase();
      const y = cmpNum ? bn : String(b ?? '').toLowerCase();
      switch (node.op) {
        case '=': return x === y;
        case '<>': return x !== y;
        case '<': return x < y;
        case '>': return x > y;
        case '<=': return x <= y;
        case '>=': return x >= y;
        default: return false;
      }
    }
    case 'bin': {
      const a = num(evalNode(node.left));
      const b = num(evalNode(node.right));
      switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return b === 0 ? '#DIV/0!' : a / b;
        case '^': return Math.pow(a, b);
        default: return 0;
      }
    }
    case 'call': {
      const fn = FN[node.name];
      if (!fn) return '#NAME?';
      if (['SUMIF', 'COUNTIF', 'VLOOKUP'].includes(node.name)) return fn(null, node.args);
      const args = node.args.map((a) => (a.kind === 'range' ? rangeValues(a) : evalNode(a)));
      try { return fn(args, node.args); } catch (e) { return '#VALUE!'; }
    }
    default: return '';
  }
}

function valueOf(ref) {
  const cell = sheet().cells.get(ref);
  if (!cell) return '';
  if (!cell.f) return cell.v === undefined ? '' : cell.v;
  if (visiting.has(ref)) return '#CIRC!';
  if (cell._cache !== undefined && cell._cacheGen === S.gen) return cell._cache;
  visiting.add(ref);
  let out;
  try {
    out = evalNode(parse(tokenize(cell.f.slice(1))));
  } catch (e) {
    out = '#ERROR';
  }
  visiting.delete(ref);
  if (Array.isArray(out)) out = out[0];
  cell._cache = out;
  cell._cacheGen = S.gen;
  return out;
}

/* ----------------------------- rendering ---------------------------- */
S.gen = 0;

function displayValue(ref) {
  const cell = sheet().cells.get(ref);
  if (!cell) return { text: '', numeric: false, error: false };
  const raw = cell.f ? valueOf(ref) : cell.v;
  if (raw === undefined || raw === null || raw === '') return { text: '', numeric: false, error: false };
  const error = typeof raw === 'string' && raw.startsWith('#');
  if (raw instanceof Date) {
    return { text: raw.toISOString().slice(0, 10), numeric: true, error };
  }
  if (typeof raw === 'number') return { text: formatNumber(raw, cell.z), numeric: true, error };
  return { text: String(raw), numeric: false, error };
}

function formatNumber(v, z) {
  if (!z) return String(Math.round(v * 1e10) / 1e10);
  try { return XLSX.SSF.format(z, v); } catch (e) { return String(v); }
}

function renderGrid() {
  S.gen++;
  const sh = sheet();
  const table = $('#grid');
  const head = ['<tr><th class="corner"></th>'];
  for (let c = 0; c < sh.cols; c++) head.push('<th>' + colName(c) + '</th>');
  head.push('</tr>');

  const body = [];
  for (let r = 0; r < sh.rows; r++) {
    const row = ['<tr><td class="rowhead">' + (r + 1) + '</td>'];
    for (let c = 0; c < sh.cols; c++) {
      const ref = addr(r, c);
      const d = displayValue(ref);
      row.push('<td data-r="' + r + '" data-c="' + c + '" class="' +
        (d.numeric ? 'num ' : '') + (d.error ? 'err' : '') + '"><div class="cell"></div></td>');
    }
    row.push('</tr>');
    body.push(row.join(''));
  }
  table.innerHTML = head.join('') + body.join('');

  // fill text safely
  for (const td of table.querySelectorAll('td[data-r]')) {
    const ref = addr(Number(td.dataset.r), Number(td.dataset.c));
    td.querySelector('.cell').textContent = displayValue(ref).text;
  }
  select(S.sel.r, S.sel.c, true);
  $('#stat').textContent = sh.cells.size + ' filled cells';
}

function tdAt(r, c) { return $('#grid').querySelector('td[data-r="' + r + '"][data-c="' + c + '"]'); }

function select(r, c, keepFormula) {
  const sh = sheet();
  r = Math.max(0, Math.min(sh.rows - 1, r));
  c = Math.max(0, Math.min(sh.cols - 1, c));
  for (const td of document.querySelectorAll('td.sel')) td.classList.remove('sel');
  const td = tdAt(r, c);
  if (!td) return;
  td.classList.add('sel');
  S.sel = { r, c };
  const ref = addr(r, c);
  $('#cellref').textContent = ref;
  if (!keepFormula || document.activeElement !== $('#formula')) {
    const cell = sh.cells.get(ref);
    $('#formula').value = cell ? (cell.f || (cell.v === undefined ? '' : String(cell.v))) : '';
  }
  td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/* ------------------------------ editing ----------------------------- */
function pushUndo() {
  S.undo.push(JSON.stringify([...sheet().cells].map(([k, v]) => [k, { v: v.v, f: v.f, z: v.z, t: v.t }])));
  if (S.undo.length > 40) S.undo.shift();
}

function setCell(ref, input, skipUndo) {
  const sh = sheet();
  if (!skipUndo) pushUndo();
  const text = String(input === undefined || input === null ? '' : input);
  if (text === '') { sh.cells.delete(ref); }
  else if (text.startsWith('=')) {
    const prev = sh.cells.get(ref) || {};
    sh.cells.set(ref, Object.assign({}, prev, { f: text, v: undefined, t: 'n' }));
  } else {
    const prev = sh.cells.get(ref) || {};
    const n = Number(text.replace(/,/g, ''));
    const isNumber = text.trim() !== '' && isFinite(n);
    const dateMatch = /^\d{4}-\d{2}-\d{2}$/.test(text.trim());
    sh.cells.set(ref, Object.assign({}, prev, {
      f: undefined,
      v: dateMatch ? new Date(text.trim() + 'T00:00:00') : (isNumber ? n : text),
      t: dateMatch ? 'd' : (isNumber ? 'n' : 's')
    }));
  }
  S.dirty = true;
  S.gen++;
  refreshValues();
}

function refreshValues() {
  S.gen++;
  const table = $('#grid');
  for (const td of table.querySelectorAll('td[data-r]')) {
    const ref = addr(Number(td.dataset.r), Number(td.dataset.c));
    const d = displayValue(ref);
    td.querySelector('.cell').textContent = d.text;
    td.classList.toggle('num', d.numeric);
    td.classList.toggle('err', d.error);
  }
  $('#stat').textContent = sheet().cells.size + ' filled cells' + (S.dirty ? ' · unsaved' : '');
}

$('#grid').addEventListener('mousedown', (e) => {
  const td = e.target.closest('td[data-r]');
  if (!td) return;
  select(Number(td.dataset.r), Number(td.dataset.c));
});

$('#grid').addEventListener('dblclick', (e) => {
  const td = e.target.closest('td[data-r]');
  if (!td) return;
  startInlineEdit(td);
});

function startInlineEdit(td) {
  const ref = addr(Number(td.dataset.r), Number(td.dataset.c));
  const cell = sheet().cells.get(ref);
  const div = td.querySelector('.cell');
  div.contentEditable = 'true';
  div.textContent = cell ? (cell.f || (cell.v === undefined ? '' : String(cell.v))) : '';
  div.focus();
  document.execCommand('selectAll', false, null);

  const finish = (commit) => {
    div.contentEditable = 'false';
    div.removeEventListener('keydown', onKey);
    div.removeEventListener('blur', onBlur);
    if (commit) setCell(ref, div.textContent);
    else refreshValues();
    select(S.sel.r, S.sel.c);
  };
  const onKey = (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); finish(true); select(S.sel.r + 1, S.sel.c); }
    else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
    else if (ev.key === 'Tab') { ev.preventDefault(); finish(true); select(S.sel.r, S.sel.c + 1); }
    ev.stopPropagation();
  };
  const onBlur = () => finish(true);
  div.addEventListener('keydown', onKey);
  div.addEventListener('blur', onBlur);
}

document.addEventListener('keydown', (e) => {
  if (document.activeElement === $('#formula')) return;
  if (document.activeElement && document.activeElement.isContentEditable) return;
  const { r, c } = S.sel;
  if (e.key === 'ArrowDown') { e.preventDefault(); select(r + 1, c); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); select(r - 1, c); }
  else if (e.key === 'ArrowRight' || e.key === 'Tab') { e.preventDefault(); select(r, c + 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); select(r, c - 1); }
  else if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startInlineEdit(tdAt(r, c)); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setCell(addr(r, c), ''); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
  else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) {
    const td = tdAt(r, c);
    startInlineEdit(td);
    td.querySelector('.cell').textContent = e.key;
    const range = document.createRange();
    range.selectNodeContents(td.querySelector('.cell'));
    range.collapse(false);
    const selo = window.getSelection();
    selo.removeAllRanges();
    selo.addRange(range);
    e.preventDefault();
  }
});

$('#formula').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { setCell(addr(S.sel.r, S.sel.c), $('#formula').value); select(S.sel.r + 1, S.sel.c); $('#grid').focus(); }
  if (e.key === 'Escape') select(S.sel.r, S.sel.c);
});

function undo() {
  const prev = S.undo.pop();
  if (!prev) return toast('Nothing to undo');
  sheet().cells = new Map(JSON.parse(prev).map(([k, v]) => [k, v]));
  S.gen++;
  refreshValues();
  toast('Undone');
}
$('#undo').onclick = undo;

/* --------------------------- structure ops -------------------------- */
$('#addrow').onclick = () => { sheet().rows++; renderGrid(); };
$('#addcol').onclick = () => { sheet().cols++; renderGrid(); };
$('#delrow').onclick = () => {
  const sh = sheet();
  pushUndo();
  const r = S.sel.r;
  const next = new Map();
  for (const [ref, cell] of sh.cells) {
    const a = parseAddr(ref);
    if (!a) continue;
    if (a.r === r) continue;
    next.set(a.r > r ? addr(a.r - 1, a.c) : ref, cell);
  }
  sh.cells = next;
  sh.rows = Math.max(MIN_ROWS, sh.rows - 1);
  S.dirty = true;
  renderGrid();
};
$('#delcol').onclick = () => {
  const sh = sheet();
  pushUndo();
  const c = S.sel.c;
  const next = new Map();
  for (const [ref, cell] of sh.cells) {
    const a = parseAddr(ref);
    if (!a) continue;
    if (a.c === c) continue;
    next.set(a.c > c ? addr(a.r, a.c - 1) : ref, cell);
  }
  sh.cells = next;
  sh.cols = Math.max(MIN_COLS, sh.cols - 1);
  S.dirty = true;
  renderGrid();
};

$('#numfmt').onchange = (e) => {
  const z = e.target.value;
  if (!z) return;
  const ref = addr(S.sel.r, S.sel.c);
  const cell = sheet().cells.get(ref);
  if (!cell) { toast('Type a value in the cell first'); e.target.value = ''; return; }
  pushUndo();
  cell.z = z;
  S.dirty = true;
  refreshValues();
  e.target.value = '';
};

/* ------------------------------ sheets ------------------------------ */
function renderTabs() {
  const host = $('#tabs');
  host.innerHTML = '';
  S.sheets.forEach((sh, i) => {
    const b = document.createElement('button');
    b.className = 'stab' + (i === S.active ? ' on' : '');
    b.textContent = sh.name;
    b.onclick = () => { S.active = i; S.sel = { r: 0, c: 0 }; renderTabs(); renderGrid(); };
    host.appendChild(b);
  });
  const add = document.createElement('button');
  add.className = 'stab';
  add.textContent = '+';
  add.title = 'New sheet';
  add.onclick = () => {
    S.sheets.push({ name: 'Sheet' + (S.sheets.length + 1), cells: new Map(), rows: MIN_ROWS, cols: MIN_COLS });
    S.active = S.sheets.length - 1;
    S.dirty = true;
    renderTabs();
    renderGrid();
  };
  host.appendChild(add);
}

/* ------------------------------- saving ----------------------------- */
function toWorkbook() {
  const wb = XLSX.utils.book_new();
  for (const sh of S.sheets) {
    const ws = {};
    let maxR = 0;
    let maxC = 0;
    for (const [ref, cell] of sh.cells) {
      const a = parseAddr(ref);
      if (!a) continue;
      maxR = Math.max(maxR, a.r);
      maxC = Math.max(maxC, a.c);
      const out = {};
      if (cell.f) {
        out.f = cell.f.slice(1);
        const v = valueOf(ref);
        out.v = typeof v === 'number' || typeof v === 'string' ? v : 0;
        out.t = typeof out.v === 'number' ? 'n' : 's';
      } else if (cell.v instanceof Date) {
        out.v = cell.v; out.t = 'd';
      } else if (typeof cell.v === 'number') {
        out.v = cell.v; out.t = 'n';
      } else if (cell.v !== undefined && cell.v !== '') {
        out.v = String(cell.v); out.t = 's';
      } else continue;
      if (cell.z) out.z = cell.z;
      ws[ref] = out;
    }
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(maxR, 0), c: Math.max(maxC, 0) } });
    XLSX.utils.book_append_sheet(wb, ws, sh.name.slice(0, 31));
  }
  return wb;
}

async function save(saveAs) {
  try {
    const wb = toWorkbook();
    const isCsv = /\.(csv|tsv)$/i.test(S.name);
    const out = XLSX.write(wb, { bookType: isCsv ? 'csv' : 'xlsx', type: 'array', cellDates: true });
    const r = await api.saveFile({
      data: bytesToB64(new Uint8Array(out)),
      name: S.name,
      targetPath: S.localPath,
      saveAs: !!saveAs || !S.localPath
    });
    if (r.ok) {
      S.localPath = r.path;
      S.dirty = false;
      refreshValues();
      toast('Saved');
    } else if (!r.cancelled) toast(r.error || 'Could not save');
  } catch (e) {
    toast('Save failed: ' + e.message);
  }
}

$('#btn-save').onclick = () => save(false);
$('#btn-csv').onclick = async () => {
  const wb = toWorkbook();
  const csv = XLSX.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[S.active]]);
  const bytes = new TextEncoder().encode(csv);
  const r = await api.saveFile({
    data: bytesToB64(bytes),
    name: S.name.replace(/\.[^.]+$/, '') + '.csv',
    saveAs: true
  });
  if (r.ok) toast('CSV saved');
};
$('#btn-print').onclick = () => api.printThisPage();

window.addEventListener('beforeunload', (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

window.__curvySheet = { S, setCell, valueOf, toWorkbook, renderGrid, refreshValues, save };
load();
