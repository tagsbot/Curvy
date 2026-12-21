'use strict';
const { session } = require('electron');
const store = require('./store');
const { Socket: netSocket } = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

/* ------------------------------------------------------------------
   Proxy layer.

   Curvy used to ship a "free VPN" that picked a public SOCKS5 server
   from open proxy lists. That was removed in 1.5.0 on purpose: those
   servers are run by strangers, they see every connection you make,
   and they can tamper with anything that is not HTTPS. No amount of
   convenience is worth handing a stranger your traffic.

   What is left is only what you control yourself:

     off     : direct connection (the default)
     custom  : a proxy you entered yourself, e.g. your own paid VPN
     tor     : a Tor instance that you installed on this machine

   Nothing here fetches a server list from the internet.
------------------------------------------------------------------- */

const state = {
  mode: 'off',
  active: null         // { type, host, port, label }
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

/* Is something already listening on Tor's SOCKS port on this machine?
   A plain local TCP connect - no traffic leaves the computer. */
function torRunning() {
  return new Promise((resolve) => {
    const sock = new netSocket();
    const done = (ok) => { try { sock.destroy(); } catch (e) {} resolve({ ok }); };
    sock.setTimeout(1500);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
    sock.connect(TOR_SOCKS_PORT, '127.0.0.1');
  });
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
    if (mode !== 'custom') return { ok: false, error: 'Unknown proxy mode' };
    state.mode = 'custom';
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
    torAvailable: !!findTor()
  };
}

module.exports = { track, applyAll, setMode, status, currentIP, stopTor };
