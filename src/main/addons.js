'use strict';
const fs = require('fs');
const path = require('path');
const { app, dialog, net, session } = require('electron');
const JSZip = require('jszip');

/* ------------------------------------------------------------------
   Add-ons: Chrome-style extensions loaded into the browsing session.

   Curvy cannot talk to the Chrome Web Store (that store only serves
   Google Chrome), so add-ons are installed from a folder, a .zip or a
   .crx file, or from Curvy's own catalogue. Manifest V2 extensions and
   the common parts of V3 work; anything that needs Google's own
   services does not.
------------------------------------------------------------------- */

const DIRS = {
  root: () => path.join(app.getPath('userData'), 'extensions'),
  registry: () => path.join(app.getPath('userData'), 'addons.json')
};

let registry = [];        // [{ id, slug, name, version, dir, enabled, source, mv, popup, icon, addedAt }]
let ses = null;
const loaded = new Map(); // slug -> electron Extension

/* ---------------------------- catalogue ----------------------------- */
const CATALOGUE_URL = 'https://raw.githubusercontent.com/tagsbot/Curvy/main/src/main/catalogue.json';
let cat = null;

function catalogue() {
  if (cat) return cat;
  // a copy fetched earlier wins, so the list can be updated without a new build
  try {
    const cached = path.join(app.getPath('userData'), 'catalogue.json');
    if (fs.existsSync(cached)) { cat = JSON.parse(fs.readFileSync(cached, 'utf8')); return cat; }
  } catch (e) { /* fall through to the bundled copy */ }
  try { cat = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalogue.json'), 'utf8')); }
  catch (e) { cat = { items: [] }; }
  return cat;
}

async function refreshCatalogue() {
  try {
    const res = await net.fetch(CATALOGUE_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !Array.isArray(data.items)) throw new Error('bad catalogue');
    fs.writeFileSync(path.join(app.getPath('userData'), 'catalogue.json'), JSON.stringify(data));
    cat = data;
    return { ok: true, catalogue: cat };
  } catch (e) {
    return { ok: false, error: e.message, catalogue: catalogue() };
  }
}

/* find the download for a catalogue entry: its newest release asset */
async function resolveDownload(item) {
  if (item.url) return item.url;
  if (!item.github) throw new Error('this add-on has no download');
  const res = await net.fetch('https://api.github.com/repos/' + item.github + '/releases/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Curvy' }
  });
  if (!res.ok) throw new Error('could not reach the release page (HTTP ' + res.status + ')');
  const rel = await res.json();
  const re = new RegExp(item.asset || '\\.zip$', 'i');
  const asset = (rel.assets || []).find((a) => re.test(a.name));
  if (!asset) throw new Error('the latest release of ' + item.name + ' has no installable file');
  return asset.browser_download_url;
}

async function installFromCatalogue(id) {
  const item = (catalogue().items || []).find((i) => i.id === id);
  if (!item) return { ok: false, error: 'not in the catalogue' };
  try {
    const url = await resolveDownload(item);
    return await installFromUrl(url, item.name);
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* ----------------------------- registry ----------------------------- */
function read() {
  try { registry = JSON.parse(fs.readFileSync(DIRS.registry(), 'utf8')); }
  catch (e) { registry = []; }
  if (!Array.isArray(registry)) registry = [];
}
function write() {
  try {
    fs.mkdirSync(path.dirname(DIRS.registry()), { recursive: true });
    fs.writeFileSync(DIRS.registry(), JSON.stringify(registry, null, 2));
  } catch (e) { console.error('[addons] registry write failed', e.message); }
}

const slugify = (s) => String(s || 'addon').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'addon';

/* --------------------------- manifest read --------------------------- */
function readManifest(dir) {
  const file = path.join(dir, 'manifest.json');
  if (!fs.existsSync(file)) throw new Error('no manifest.json in this add-on');
  let raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  // some extensions ship JSON with comments
  raw = raw.replace(/^\s*\/\/.*$/gm, '');
  const m = JSON.parse(raw);
  const action = m.action || m.browser_action || m.page_action || {};
  let icon = null;
  const icons = m.icons || action.default_icon || {};
  if (typeof icons === 'string') icon = icons;
  else {
    const sizes = Object.keys(icons).map(Number).filter((n) => !isNaN(n)).sort((a, b) => a - b);
    const pick = sizes.find((n) => n >= 32) || sizes[sizes.length - 1];
    if (pick !== undefined) icon = icons[String(pick)];
  }
  return {
    name: m.name || 'Untitled add-on',
    version: m.version || '0.0.0',
    mv: m.manifest_version || 2,
    description: m.short_name || m.description || '',
    popup: action.default_popup || null,
    options: m.options_page || (m.options_ui && m.options_ui.page) || null,
    permissions: [].concat(m.permissions || [], m.host_permissions || []),
    icon
  };
}

function iconData(dir, rel) {
  if (!rel) return null;
  try {
    const p = path.join(dir, rel.replace(/^\//, ''));
    if (!p.startsWith(dir) || !fs.existsSync(p)) return null;
    const ext = path.extname(p).slice(1).toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp' }[ext];
    if (!mime) return null;
    return 'data:' + mime + ';base64,' + fs.readFileSync(p).toString('base64');
  } catch (e) { return null; }
}

/* ------------------------------ unpacking ---------------------------- */
function stripCrx(buf) {
  if (buf.length < 16 || buf.toString('utf8', 0, 4) !== 'Cr24') return buf;
  const version = buf.readUInt32LE(4);
  if (version === 3) {
    const headerLen = buf.readUInt32LE(8);
    return buf.subarray(12 + headerLen);
  }
  if (version === 2) {
    const keyLen = buf.readUInt32LE(8);
    const sigLen = buf.readUInt32LE(12);
    return buf.subarray(16 + keyLen + sigLen);
  }
  return buf;
}

function uniqueDir(slug) {
  const root = DIRS.root();
  fs.mkdirSync(root, { recursive: true });
  let dir = path.join(root, slug);
  let i = 2;
  while (fs.existsSync(dir)) dir = path.join(root, slug + '-' + i++);
  return dir;
}

/* an add-on zip sometimes has everything inside one top folder */
function flatten(dir) {
  const entries = fs.readdirSync(dir);
  if (fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
  const dirs = entries.filter((e) => fs.statSync(path.join(dir, e)).isDirectory());
  if (dirs.length === 1 && fs.existsSync(path.join(dir, dirs[0], 'manifest.json'))) {
    return path.join(dir, dirs[0]);
  }
  return dir;
}

async function unzipTo(buf, dir) {
  const zip = await JSZip.loadAsync(stripCrx(buf));
  const names = Object.keys(zip.files);
  if (!names.length) throw new Error('the archive is empty');
  for (const name of names) {
    const entry = zip.files[name];
    // never let an archive write outside its own folder
    const target = path.resolve(dir, name);
    if (!target.startsWith(path.resolve(dir) + path.sep) && target !== path.resolve(dir)) continue;
    if (entry.dir) { fs.mkdirSync(target, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(await entry.async('uint8array')));
  }
  return flatten(dir);
}

/* ------------------------------ loading ------------------------------ */
async function loadOne(entry) {
  if (loaded.has(entry.slug)) return loaded.get(entry.slug);
  const api = ses.extensions || ses;
  const ext = await api.loadExtension(entry.dir, { allowFileAccess: true });
  loaded.set(entry.slug, ext);
  entry.id = ext.id;
  return ext;
}

function unloadOne(entry) {
  const ext = loaded.get(entry.slug);
  if (!ext) return;
  try {
    const api = ses.extensions || ses;
    api.removeExtension(ext.id);
  } catch (e) { /* already gone */ }
  loaded.delete(entry.slug);
}

async function init(session_, settings) {
  ses = session_;
  read();
  if (settings && settings.extensionsEnabled === false) return;
  for (const entry of registry) {
    if (!entry.enabled) continue;
    if (!fs.existsSync(entry.dir)) { entry.missing = true; continue; }
    try { await loadOne(entry); }
    catch (e) {
      entry.error = e.message;
      console.error('[addons] could not load', entry.name, '-', e.message);
    }
  }
  write();
}

/* ------------------------------ public API ---------------------------- */
function list() {
  return registry.map((e) => ({
    slug: e.slug, id: e.id || null, name: e.name, version: e.version, mv: e.mv,
    description: e.description || '', enabled: !!e.enabled, source: e.source,
    popup: e.popup || null, options: e.options || null, icon: e.icon || null,
    permissions: e.permissions || [], addedAt: e.addedAt,
    running: loaded.has(e.slug),
    missing: !fs.existsSync(e.dir),
    error: e.error || null
  }));
}

function record(dir, source) {
  const info = readManifest(dir);
  const slug = path.basename(dir);
  const entry = {
    slug, name: info.name, version: info.version, mv: info.mv,
    description: info.description, dir, enabled: true, source,
    popup: info.popup, options: info.options, permissions: info.permissions.slice(0, 20),
    icon: iconData(dir, info.icon), addedAt: Date.now()
  };
  registry.push(entry);
  write();
  return entry;
}

async function finishInstall(dir, source) {
  let entry;
  try {
    entry = record(dir, source);
  } catch (e) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e2) {}
    return { ok: false, error: e.message };
  }
  try {
    await loadOne(entry);
  } catch (e) {
    entry.enabled = false;
    entry.error = e.message;
    write();
    return { ok: true, warning: 'Installed, but Curvy could not start it: ' + e.message, addon: list().find((a) => a.slug === entry.slug) };
  }
  write();
  return { ok: true, addon: list().find((a) => a.slug === entry.slug) };
}

async function installFromFile(win) {
  const res = await dialog.showOpenDialog(win, {
    title: 'Install add-on',
    properties: ['openFile'],
    filters: [{ name: 'Add-ons', extensions: ['zip', 'crx'] }]
  });
  if (res.canceled || !res.filePaths.length) return { ok: false, cancelled: true };
  const file = res.filePaths[0];
  try {
    const buf = fs.readFileSync(file);
    const dir = uniqueDir(slugify(path.basename(file, path.extname(file))));
    fs.mkdirSync(dir, { recursive: true });
    const real = await unzipTo(buf, dir);
    return await finishInstall(real, 'file');
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function installFromFolder(win) {
  const res = await dialog.showOpenDialog(win, {
    title: 'Load an unpacked add-on',
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths.length) return { ok: false, cancelled: true };
  const src = res.filePaths[0];
  try {
    if (!fs.existsSync(path.join(src, 'manifest.json'))) throw new Error('that folder has no manifest.json');
    const info = readManifest(src);
    const dir = uniqueDir(slugify(info.name));
    fs.cpSync(src, dir, { recursive: true });
    return await finishInstall(dir, 'folder');
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function installFromUrl(url, name) {
  if (!/^https:\/\//i.test(url)) return { ok: false, error: 'Add-ons can only be downloaded over https' };
  let dir = null;
  try {
    const res = await net.fetch(url);
    if (!res.ok) throw new Error('download failed (HTTP ' + res.status + ')');
    const buf = Buffer.from(await res.arrayBuffer());
    dir = uniqueDir(slugify(name || new URL(url).pathname.split('/').pop() || 'addon'));
    fs.mkdirSync(dir, { recursive: true });
    const real = await unzipTo(buf, dir);
    return await finishInstall(real, 'catalogue');
  } catch (e) {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e2) {} }
    return { ok: false, error: e.message };
  }
}

async function setEnabled(slug, on) {
  const entry = registry.find((e) => e.slug === slug);
  if (!entry) return { ok: false, error: 'not found' };
  entry.enabled = !!on;
  entry.error = null;
  if (on) {
    try { await loadOne(entry); }
    catch (e) { entry.enabled = false; entry.error = e.message; write(); return { ok: false, error: e.message }; }
  } else unloadOne(entry);
  write();
  return { ok: true, addons: list() };
}

function remove(slug) {
  const i = registry.findIndex((e) => e.slug === slug);
  if (i === -1) return { ok: false, error: 'not found' };
  const entry = registry[i];
  unloadOne(entry);
  try {
    const root = path.resolve(DIRS.root());
    if (path.resolve(entry.dir).startsWith(root)) fs.rmSync(entry.dir, { recursive: true, force: true });
  } catch (e) { /* locked file - the folder is orphaned, not fatal */ }
  registry.splice(i, 1);
  write();
  return { ok: true, addons: list() };
}

/* URL of an add-on's popup or options page, for the toolbar */
function pageUrl(slug, which) {
  const entry = registry.find((e) => e.slug === slug);
  if (!entry || !entry.id) return null;
  const rel = which === 'options' ? entry.options : entry.popup;
  if (!rel) return null;
  return 'chrome-extension://' + entry.id + '/' + String(rel).replace(/^\//, '');
}

/* add-ons that want a toolbar button */
function withButtons() {
  return list().filter((a) => a.enabled && a.running && a.popup);
}

async function disableAll() {
  for (const entry of registry) unloadOne(entry);
}

async function enableAll() {
  for (const entry of registry) {
    if (!entry.enabled) continue;
    try { await loadOne(entry); } catch (e) { entry.error = e.message; }
  }
  write();
}

module.exports = {
  init, list, catalogue, refreshCatalogue, installFromCatalogue,
  installFromFile, installFromFolder, installFromUrl,
  setEnabled, remove, pageUrl, withButtons, disableAll, enableAll,
  dir: () => DIRS.root()
};
