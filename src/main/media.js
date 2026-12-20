'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { app, net, shell } = require('electron');
const store = require('./store');

/* ------------------------------------------------------------------
   Video downloader module.

   Three engines, picked automatically:
     direct  — a plain .mp4/.webm file: downloaded by the browser itself
     ffmpeg  — .m3u8 (HLS) / .mpd (DASH) streams: segments merged to mp4
     yt-dlp  — YouTube and ~1800 other sites, fetched on first use
------------------------------------------------------------------- */

const MEDIA_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv|m3u8|mpd|mp3|m4a|aac|opus|flac|wav)(\?|#|$)/i;
const MEDIA_MIME = /^(video\/|audio\/|application\/(vnd\.apple\.mpegurl|x-mpegurl|dash\+xml))/i;
const SKIP_HOST = /(doubleclick|googlesyndication|googlevideo\.com\/videoplayback\?.*(ctier=L)|adservice)/i;

/* yt-dlp handles these far better than raw stream capture */
const YTDLP_SITES = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|dailymotion\.com|tiktok\.com|instagram\.com|facebook\.com|twitter\.com|x\.com|reddit\.com|twitch\.tv|soundcloud\.com|bilibili\.com|rumble\.com|odysee\.com|nicovideo\.jp)$/i;

const state = {
  perTab: new Map(),      // webContentsId -> Map(url -> item)
  jobs: new Map(),        // jobId -> { proc, record }
  ytdlpReady: null
};

/* ----------------------------- helpers ----------------------------- */
function kindOf(url, mime) {
  const u = url.toLowerCase();
  if (u.includes('.m3u8')) return 'hls';
  if (u.includes('.mpd')) return 'dash';
  if (/^audio\//i.test(mime || '') || /\.(mp3|m4a|aac|opus|flac|wav)(\?|#|$)/i.test(u)) return 'audio';
  return 'file';
}

function nameFromURL(url, fallback) {
  try {
    const u = new URL(url);
    const base = decodeURIComponent(path.basename(u.pathname)) || '';
    if (base && base.includes('.')) return base.slice(0, 120);
  } catch (e) { /* ignore */ }
  return (fallback || 'video') + '.mp4';
}

function safeName(name) {
  return String(name || 'video').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function downloadsDir() {
  try { return app.getPath('downloads'); } catch (e) { return os.tmpdir(); }
}

function ffmpegPath() {
  let p;
  try { p = require('ffmpeg-static'); } catch (e) { return null; }
  if (!p) return null;
  // inside a packaged app the binary lives in app.asar.unpacked
  p = String(p).replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep).replace('app.asar/', 'app.asar.unpacked/');
  return fs.existsSync(p) ? p : null;
}

/* --------------------------- detection ----------------------------- */
function remember(wcId, item) {
  if (!store.getSettings().videoDownloader) return false;
  let m = state.perTab.get(wcId);
  if (!m) { m = new Map(); state.perTab.set(wcId, m); }
  const key = item.url.split('#')[0];
  if (m.has(key)) {
    const prev = m.get(key);
    if (item.size && !prev.size) prev.size = item.size;
    return false;
  }
  if (m.size > 40) {
    const first = m.keys().next().value;
    m.delete(first);
  }
  m.set(key, item);
  return true;
}

function attach(session, onFound) {
  session.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
    try {
      const url = details.url || '';
      if (!/^https?:/i.test(url) || SKIP_HOST.test(url)) return callback({});
      const headers = details.responseHeaders || {};
      const getH = (name) => {
        const k = Object.keys(headers).find((x) => x.toLowerCase() === name);
        return k ? [].concat(headers[k])[0] : '';
      };
      const mime = String(getH('content-type') || '').split(';')[0];
      const looksMedia = details.resourceType === 'media' || MEDIA_MIME.test(mime) || MEDIA_EXT.test(url);
      if (!looksMedia) return callback({});
      // ignore tiny HLS segments: only keep the playlist itself
      if (/\.(ts|m4s)(\?|#|$)/i.test(url)) return callback({});
      const size = Number(getH('content-length') || 0);
      if (kindOf(url, mime) === 'file' && size && size < 150000) return callback({});
      const added = remember(details.webContentsId, {
        url,
        kind: kindOf(url, mime),
        mime: mime || '',
        size,
        name: nameFromURL(url),
        time: Date.now()
      });
      if (added && onFound) onFound(details.webContentsId);
    } catch (e) { /* never break a request */ }
    callback({});
  });
}

function listFor(wcId, pageUrl, pageTitle) {
  const out = [];
  let host = '';
  try { host = new URL(pageUrl || '').hostname.replace(/^www\./, ''); } catch (e) {}
  if (host && YTDLP_SITES.test(host)) {
    out.push({
      url: pageUrl,
      kind: 'site',
      engine: 'yt-dlp',
      name: safeName(pageTitle || host) + '.mp4',
      label: 'This page (' + host + ')',
      site: host
    });
  }
  const m = state.perTab.get(wcId);
  if (m) {
    for (const item of [...m.values()].reverse()) {
      out.push(Object.assign({}, item, {
        engine: item.kind === 'hls' || item.kind === 'dash' ? 'ffmpeg' : 'direct',
        label: item.name
      }));
    }
  }
  return out;
}

function countFor(wcId, pageUrl) {
  let n = (state.perTab.get(wcId) || new Map()).size;
  try {
    const host = new URL(pageUrl || '').hostname.replace(/^www\./, '');
    if (host && YTDLP_SITES.test(host)) n += 1;
  } catch (e) {}
  return n;
}

function clearTab(wcId) { state.perTab.delete(wcId); }

/* ---------------------------- yt-dlp ------------------------------- */
function ytdlpPath() {
  const dir = path.join(app.getPath('userData'), 'bin');
  const name = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  return { dir, file: path.join(dir, name) };
}

function ytdlpURL() {
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
  if (process.platform === 'win32') return base + 'yt-dlp.exe';
  if (process.platform === 'darwin') return base + 'yt-dlp_macos';
  return base + 'yt-dlp_linux';
}

async function ensureYtdlp(onProgress) {
  const { dir, file } = ytdlpPath();
  if (fs.existsSync(file)) return { ok: true, file };
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (onProgress) onProgress({ stage: 'downloading-helper', percent: 0 });
    const res = await net.fetch(ytdlpURL());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length') || 0);
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      got += value.length;
      if (onProgress && total) onProgress({ stage: 'downloading-helper', percent: Math.round((got / total) * 100) });
    }
    fs.writeFileSync(file, Buffer.concat(chunks));
    if (process.platform !== 'win32') fs.chmodSync(file, 0o755);
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: 'Could not fetch the yt-dlp helper: ' + e.message };
  }
}

/* --------------------------- job plumbing -------------------------- */
function newRecord(filename, url) {
  return {
    id: 'v' + Date.now() + '-' + Math.round(Math.random() * 1e4),
    filename,
    url,
    path: '',
    total: 0,
    received: 0,
    percent: 0,
    state: 'progressing',
    via: 'video',
    started: Date.now()
  };
}

function publish(record, broadcast) {
  store.upsertDownload(record);
  if (broadcast) broadcast('curvy:downloads', store.getDownloads());
}

function runProcess(bin, args, record, broadcast, parse) {
  return new Promise((resolve) => {
    let proc;
    const spec = { bin, args, parse, broadcast };
    try {
      proc = spawn(bin, args, { windowsHide: true });
    } catch (e) {
      record.state = 'interrupted';
      record.error = e.message;
      publish(record, broadcast);
      return resolve({ ok: false, error: e.message });
    }
    state.jobs.set(record.id, { proc, record, spec });
    let lastPublish = 0;
    const onData = (buf) => {
      const text = String(buf);
      const info = parse(text);
      if (info && typeof info.percent === 'number') record.percent = info.percent;
      if (info && info.path) record.path = info.path;
      if (info && info.total) record.total = info.total;
      if (Date.now() - lastPublish > 500) {
        lastPublish = Date.now();
        publish(record, broadcast);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('error', (e) => {
      record.state = 'interrupted';
      record.error = e.message;
      publish(record, broadcast);
      state.jobs.delete(record.id);
      resolve({ ok: false, error: e.message });
    });
    proc.on('close', (code) => {
      const job = state.jobs.get(record.id);
      if (job) job.proc = null;
      if (record.state === 'paused') {
        publish(record, broadcast);
        return resolve({ ok: false, paused: true });
      }
      state.jobs.delete(record.id);
      if (record.state === 'cancelled') { publish(record, broadcast); return resolve({ ok: false, error: 'Cancelled' }); }
      record.state = code === 0 ? 'completed' : 'interrupted';
      record.percent = code === 0 ? 100 : record.percent;
      record.finished = Date.now();
      if (code === 0 && record.path) {
        try { record.received = fs.statSync(record.path).size; record.total = record.received; } catch (e) {}
      }
      publish(record, broadcast);
      resolve({ ok: code === 0, file: record.path, error: code === 0 ? null : 'Exit code ' + code });
    });
  });
}

function killProc(job) {
  if (!job || !job.proc) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(job.proc.pid), '/f', '/t'], { windowsHide: true });
    } else {
      job.proc.kill('SIGTERM');
    }
  } catch (e) { /* already gone */ }
}

function pause(id) {
  const job = state.jobs.get(id);
  if (!job || !job.proc || job.record.state !== 'progressing') return false;
  job.record.state = 'paused';
  killProc(job);
  return true;
}

function resume(id) {
  const job = state.jobs.get(id);
  if (!job || job.proc || job.record.state !== 'paused') return false;
  const { bin, args, parse, broadcast } = job.spec;
  job.record.state = 'progressing';
  publish(job.record, broadcast);
  runProcess(bin, args, job.record, broadcast, parse);
  return true;
}

function cancel(id) {
  const job = state.jobs.get(id);
  if (!job) return false;
  const wasPaused = job.record.state === 'paused';
  job.record.state = 'cancelled';
  job.record.finished = Date.now();
  killProc(job);
  if (wasPaused) {
    state.jobs.delete(id);
    publish(job.record, job.spec.broadcast);
  }
  // clean up partial output
  setTimeout(() => {
    const f = job.record.path;
    [f, f ? f + '.part' : null].forEach((x) => {
      try { if (x && fs.existsSync(x)) fs.unlinkSync(x); } catch (e) {}
    });
  }, 1500);
  return true;
}

function jobState(id) {
  const job = state.jobs.get(id);
  return job ? { active: !!job.proc, state: job.record.state } : null;
}

/* ------------------------- stream download ------------------------- */
async function downloadStream(item, pageUrl, broadcast) {
  const ff = ffmpegPath();
  if (!ff) return { ok: false, error: 'ffmpeg is missing from this build' };
  const name = safeName((item.title || item.name || 'video').replace(/\.(m3u8|mpd)$/i, '')) + '.mp4';
  const out = path.join(downloadsDir(), name);
  const record = newRecord(name, item.url);
  record.path = out;
  publish(record, broadcast);

  let durationSec = 0;
  const args = [
    '-hide_banner', '-y',
    '-user_agent', 'Mozilla/5.0',
    ...(pageUrl ? ['-headers', 'Referer: ' + pageUrl + '\r\n'] : []),
    '-i', item.url,
    '-c', 'copy', '-bsf:a', 'aac_adtstoasc',
    out
  ];

  return runProcess(ff, args, record, broadcast, (text) => {
    const d = text.match(/Duration:\s*(\d+):(\d+):(\d+)/);
    if (d) durationSec = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
    const t = text.match(/time=(\d+):(\d+):(\d+)/);
    if (t && durationSec) {
      const cur = Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3]);
      return { percent: Math.min(99, Math.round((cur / durationSec) * 100)), path: out };
    }
    return null;
  });
}

/* --------------------------- yt-dlp download ----------------------- */
async function downloadWithYtdlp(pageUrl, quality, broadcast, onHelper, extra) {
  const helper = await ensureYtdlp(onHelper);
  if (!helper.ok) return helper;

  const ff = ffmpegPath();
  const outTpl = path.join(downloadsDir(), '%(title).100s.%(ext)s');
  const record = newRecord('Preparing download…', pageUrl);
  publish(record, broadcast);

  let fmt;
  switch (quality) {
    case 'audio': fmt = 'bestaudio'; break;
    case '720': fmt = 'bv*[height<=720]+ba/b[height<=720]'; break;
    case '1080': fmt = 'bv*[height<=1080]+ba/b[height<=1080]'; break;
    default: fmt = 'bv*+ba/b';
  }

  const args = [
    '--no-playlist', '--newline', '--no-warnings', '--continue',
    '--retries', '5', '--fragment-retries', '10',
    ...(extra && extra.referer ? ['--referer', extra.referer] : []),
    '-f', fmt,
    '-o', extra && extra.title ? path.join(downloadsDir(), safeName(String(extra.title).replace(/\.(m3u8|mpd)$/i, '')) + '.%(ext)s') : outTpl,
    ...(quality === 'audio' ? ['-x', '--audio-format', 'mp3'] : ['--merge-output-format', 'mp4']),
    ...(ff ? ['--ffmpeg-location', ff] : []),
    pageUrl
  ];

  return runProcess(helper.file, args, record, broadcast, (text) => {
    const dest = text.match(/\[download\] Destination:\s*(.+)/) || text.match(/\[Merger\] Merging formats into "(.+)"/) ||
      text.match(/\[ExtractAudio\] Destination:\s*(.+)/);
    const pct = text.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
    const size = text.match(/of\s+~?\s*(\d+(?:\.\d+)?)(KiB|MiB|GiB)/);
    const info = {};
    if (dest) {
      info.path = dest[1].trim();
      record.filename = path.basename(info.path);
    }
    if (pct) info.percent = Math.min(99, Math.round(Number(pct[1])));
    if (size) {
      const mult = size[2] === 'GiB' ? 1073741824 : size[2] === 'MiB' ? 1048576 : 1024;
      info.total = Math.round(Number(size[1]) * mult);
      record.received = Math.round((info.total * (info.percent || 0)) / 100);
    }
    return info;
  });
}

async function updateYtdlp() {
  const { file } = ytdlpPath();
  if (!fs.existsSync(file)) {
    const r = await ensureYtdlp();
    return r.ok ? { ok: true, note: 'Helper installed' } : r;
  }
  return new Promise((resolve) => {
    const proc = spawn(file, ['-U'], { windowsHide: true });
    let out = '';
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('error', (e) => resolve({ ok: false, error: e.message }));
    proc.on('close', () => resolve({ ok: true, note: out.trim().split('\n').pop() || 'Up to date' }));
  });
}

function helperStatus() {
  const { file } = ytdlpPath();
  return { installed: fs.existsSync(file), path: file, ffmpeg: !!ffmpegPath() };
}

/* ---------------------- stream: best available engine -------------- */
async function downloadStreamAuto(item, pageUrl, broadcast, onHelper) {
  const settings = store.getSettings();
  // yt-dlp handles playlists, headers, cookies and retries better than raw ffmpeg,
  // so prefer it for HLS/DASH when the helper is allowed; ffmpeg stays as fallback.
  if (settings.ytdlpEnabled) {
    const helper = helperStatus();
    const ready = helper.installed ? { ok: true, file: helper.path } : await ensureYtdlp(onHelper);
    if (ready.ok) {
      const r = await downloadWithYtdlp(item.url, 'best', broadcast, onHelper, {
        referer: pageUrl,
        title: item.title || item.name
      });
      if (r.ok) return r;
      // fall through to ffmpeg if yt-dlp could not handle it
    }
  }
  return downloadStream(item, pageUrl, broadcast);
}

module.exports = {
  attach, listFor, countFor, clearTab,
  downloadStream, downloadStreamAuto, downloadWithYtdlp, ensureYtdlp, updateYtdlp, helperStatus,
  cancel, pause, resume, jobState, safeName, ffmpegPath
};
