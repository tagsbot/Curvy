'use strict';
const { session, net } = require('electron');
const store = require('./store');

/* ------------------------------------------------------------------
   "Free VPN" layer.

   Honest design note: a real VPN needs servers, which cost money. So
   Curvy instead ships a proxy engine that gives you the practical part
   of a VPN -- changing/hiding your IP -- for free:

     off     : direct connection
     free    : pick a free public SOCKS5/HTTP proxy from public lists
     custom  : your own proxy / paid VPN SOCKS5 endpoint
     tor     : route through a local Tor instance if Tor is installed

   Public proxies are free but operated by strangers: good for changing
   your IP / unblocking a site, not for banking or logging in.
------------------------------------------------------------------- */

const SOURCES = {
  socks5: [
    'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt',
    'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt',
    'https://api.proxyscrape.com/v2/?request=getproxies&protocol=socks5&timeout=5000&country=all'
  ],
  http: [
    'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
    'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt'
  ]
};

const TEST_URL = 'https://www.gstatic.com/generate_204';

const state = {
  mode: 'off',
  active: null,        // { type, host, port, label }
  candidates: [],
  testing: false
};

function rulesFor(cfg) {
  if (!cfg) return null;
  if (cfg.type === 'socks5') return 'socks5://' + cfg.host + ':' + cfg.port;
  if (cfg.type === 'socks4') return 'socks4://' + cfg.host + ':' + cfg.port;
  return 'http://' + cfg.host + ':' + cfg.port;
}

/* Apply the current proxy to every session Curvy uses. */
const tracked = new Set();
function track(ses) { tracked.add(ses); return applyTo(ses); }

async function applyTo(ses) {
  const cfg = state.active;
  if (!cfg || state.mode === 'off') {
    await ses.setProxy({ mode: 'direct' });
    return;
  }
  await ses.setProxy({
    proxyRules: rulesFor(cfg),
    proxyBypassRules: '<local>;localhost;127.0.0.1'
  });
}

async function applyAll() {
  for (const ses of tracked) {
    try { await applyTo(ses); } catch (e) { /* session gone */ }
  }
}

/* ------------------------- fetching free proxies ------------------- */
function parseList(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(?:socks5:\/\/|http:\/\/)?((?:\d{1,3}\.){3}\d{1,3}):(\d{2,5})$/);
    if (m) out.push({ host: m[1], port: Number(m[2]) });
  }
  return out;
}

async function fetchCandidates(type = 'socks5', max = 60) {
  const urls = SOURCES[type] || SOURCES.socks5;
  const found = [];
  for (const url of urls) {
    try {
      const res = await net.fetch(url);
      if (!res.ok) continue;
      const list = parseList(await res.text());
      for (const p of list) {
        if (!found.some((f) => f.host === p.host && f.port === p.port)) found.push(Object.assign({ type }, p));
      }
      if (found.length >= max * 4) break;
    } catch (e) { /* try next source */ }
  }
  // shuffle so everyone doesn't hammer the same first entries
  for (let i = found.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [found[i], found[j]] = [found[j], found[i]];
  }
  state.candidates = found.slice(0, max * 4);
  return state.candidates;
}

/* Test one proxy by routing a tiny request through a scratch session. */
let testSeq = 0;
async function testProxy(cfg, timeoutMs = 6000) {
  const ses = session.fromPartition('curvy-proxytest-' + (++testSeq), { cache: false });
  const started = Date.now();
  try {
    await ses.setProxy({ proxyRules: rulesFor(cfg) });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await ses.fetch(TEST_URL, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (res.status >= 200 && res.status < 400) {
      return { ok: true, ms: Date.now() - started };
    }
    return { ok: false };
  } catch (e) {
    return { ok: false };
  } finally {
    try { await ses.clearStorageData(); } catch (e) {}
  }
}

/* Try candidates a few at a time, return the working ones (fastest first). */
async function findWorking(type = 'socks5', want = 5, onProgress) {
  state.testing = true;
  try {
    if (!state.candidates.length || state.candidates[0].type !== type) await fetchCandidates(type);
    const working = [];
    const batch = 10;
    for (let i = 0; i < state.candidates.length && working.length < want; i += batch) {
      const slice = state.candidates.slice(i, i + batch);
      const results = await Promise.all(slice.map((c) => testProxy(c)));
      results.forEach((r, k) => {
        if (r.ok) working.push(Object.assign({}, slice[k], { ms: r.ms }));
      });
      if (onProgress) onProgress({ tested: Math.min(i + batch, state.candidates.length), total: state.candidates.length, found: working.length });
    }
    working.sort((a, b) => a.ms - b.ms);
    return working;
  } finally {
    state.testing = false;
  }
}

/* ------------------------------- Tor -------------------------------- */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

let torProc = null;
const TOR_SOCKS_PORT = 9150;   // Tor Browser's default SOCKS port

function torPaths() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return [
      path.join(home, 'Desktop', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
      path.join(process.env.PROGRAMFILES || '', 'Tor Browser', 'Browser', 'TorBrowser', 'Tor', 'tor.exe'),
      path.join(home, 'tor', 'tor.exe')
    ];
  }
  return ['/usr/bin/tor', '/usr/local/bin/tor', path.join(home, 'tor', 'tor')];
}

function findTor() {
  for (const p of torPaths()) {
    try { if (p && fs.existsSync(p)) return p; } catch (e) {}
  }
  return null;
}

function torRunning() {
  return testProxy({ type: 'socks5', host: '127.0.0.1', port: TOR_SOCKS_PORT }, 4000);
}

async function startTor() {
  const already = await torRunning();
  if (already.ok) return { ok: true, note: 'Connected to an already running Tor service' };

  const bin = findTor();
  if (!bin) {
    return {
      ok: false,
      needsInstall: true,
      error: 'Tor not found. Install the Tor Browser (free) from torproject.org, then switch this on again.'
    };
  }
  return new Promise((resolve) => {
    try {
      torProc = spawn(bin, ['--SocksPort', String(TOR_SOCKS_PORT), '--DataDirectory', path.join(os.tmpdir(), 'curvy-tor')], { stdio: 'pipe' });
      let settled = false;
      const done = (r) => { if (!settled) { settled = true; resolve(r); } };
      torProc.stdout.on('data', (d) => {
        if (String(d).includes('Bootstrapped 100%')) done({ ok: true });
      });
      torProc.on('error', (e) => done({ ok: false, error: e.message }));
      torProc.on('exit', () => { torProc = null; done({ ok: false, error: 'Tor exited' }); });
      setTimeout(async () => {
        const r = await torRunning();
        done(r.ok ? { ok: true } : { ok: false, error: 'Tor did not start in time' });
      }, 45000);
    } catch (e) {
      resolve({ ok: false, error: e.message });
    }
  });
}

function stopTor() {
  if (torProc) { try { torProc.kill(); } catch (e) {} torProc = null; }
}

/* ----------------------------- public API --------------------------- */
async function setMode(mode, cfg) {
  if (mode === 'tor') {
    const r = await startTor();
    if (!r.ok) return Object.assign({ ok: false, mode: state.mode }, r);
    state.mode = 'tor';
    state.active = { type: 'socks5', host: '127.0.0.1', port: TOR_SOCKS_PORT, label: 'Tor network' };
  } else if (mode === 'off') {
    stopTor();
    state.mode = 'off';
    state.active = null;
  } else {
    if (!cfg || !cfg.host || !cfg.port) return { ok: false, error: 'Proxy host and port required' };
    stopTor();
    state.mode = mode;                       // 'free' | 'custom'
    state.active = {
      type: cfg.type || 'socks5',
      host: cfg.host,
      port: Number(cfg.port),
      label: cfg.label || (cfg.host + ':' + cfg.port)
    };
  }
  await applyAll();
  return { ok: true, mode: state.mode, active: state.active };
}

async function currentIP() {
  try {
    const ses = session.fromPartition('curvy-proxytest-ip', { cache: false });
    await applyTo(ses);
    const res = await ses.fetch('https://api.ipify.org?format=json', { cache: 'no-store' });
    const data = await res.json();
    return { ok: true, ip: data.ip };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function status() {
  return {
    mode: state.mode,
    active: state.active,
    testing: state.testing,
    torAvailable: !!findTor()
  };
}

module.exports = { track, applyAll, setMode, status, findWorking, fetchCandidates, testProxy, currentIP, stopTor };
