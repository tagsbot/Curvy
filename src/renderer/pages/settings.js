'use strict';
const api = window.curvyPage;
let S = {};

const bind = (id, key, type) => {
  const n = document.getElementById(id);
  if (!n) return;
  if (type === 'check') {
    n.checked = !!S.settings[key];
    n.onchange = () => api.setSettings({ [key]: n.checked });
  } else if (type === 'number') {
    n.value = S.settings[key];
    n.onchange = () => api.setSettings({ [key]: Math.max(2, Number(n.value) || 20) });
  } else {
    n.value = S.settings[key] || '';
    n.onchange = () => api.setSettings({ [key]: n.value.trim() });
  }
};

function paintVPN(v) {
  const info = document.getElementById('vpninfo');
  if (!v || v.mode === 'off') info.textContent = 'Direct connection (no proxy)';
  else info.textContent = 'Connected: ' + (v.active ? v.active.label : v.mode) + ' · ' + v.mode;
}

(async () => {
  S = await api.settings();
  document.getElementById('ver').textContent =
    S.brand.name + ' ' + S.version + '  ·  Chromium ' + S.chrome + '  ·  data in ' + S.userData;

  const eng = document.getElementById('engine');
  for (const [key, e] of Object.entries(S.engines)) {
    const o = document.createElement('option');
    o.value = key; o.textContent = e.name;
    eng.appendChild(o);
  }

  bind('startup', 'startup');
  bind('homepage', 'homepage');
  bind('engine', 'searchEngine');
  bind('blockAds', 'blockAds', 'check');
  bind('blockTrackers', 'blockTrackers', 'check');
  bind('blockThirdPartyCookies', 'blockThirdPartyCookies', 'check');
  bind('doNotTrack', 'doNotTrack', 'check');
  bind('clearOnExit', 'clearOnExit', 'check');
  bind('tabSleep', 'tabSleep', 'check');
  bind('tabSleepMinutes', 'tabSleepMinutes', 'number');
  bind('theme', 'theme');
  bind('showBookmarksBar', 'showBookmarksBar', 'check');
  bind('videoDownloader', 'videoDownloader', 'check');
  bind('ytdlpEnabled', 'ytdlpEnabled', 'check');
  bind('httpsOnly', 'httpsOnly', 'check');
  bind('pdfViewer', 'pdfViewer', 'check');
  bind('docEditor', 'docEditor', 'check');
  bind('extensionsEnabled', 'extensionsEnabled', 'check');
  api.securityReport().then((r) => {
    document.getElementById('secinfo').textContent =
      'Every page runs in a sandboxed process with no access to your files or to Windows. '
      + 'Curvy blocks web pages from reaching its own internal pages, refuses invalid certificates, '
      + 'and asks before keeping a downloaded file that can run programs.';
    const n = (r.blockedCalls || []).length;
    if (n) {
      document.getElementById('secblocked').textContent =
        n + ' attempt' + (n === 1 ? '' : 's') + ' blocked, most recently from ' + r.blockedCalls[n - 1].url;
    }
  }).catch(() => {});
  document.getElementById('newdoc').onclick = () => api.go('curvy://doc');
  document.getElementById('openaddons').onclick = () => api.go('curvy://addons');

  const helper = await api.mediaHelper();
  document.getElementById('helperinfo').textContent = helper.installed
    ? 'Installed' + (helper.ffmpeg ? ' · ffmpeg bundled' : ' · ffmpeg missing')
    : 'Not installed yet — downloads automatically the first time you use it';
  document.getElementById('updatehelper').onclick = async (e) => {
    e.target.textContent = 'Updating…';
    const r = await api.mediaUpdateHelper();
    e.target.textContent = 'Update helper';
    document.getElementById('helperinfo').textContent = r.ok ? (r.note || 'Up to date') : ('Failed: ' + r.error);
  };

  const st = S.blocker || {};
  document.getElementById('rulecount').textContent =
    (st.bundledRules || 0) + ' built-in rules · ' + (st.totalBlocked || 0) + ' blocked so far';
  document.getElementById('filterinfo').textContent = st.extraRules
    ? st.extraRules + ' downloaded rules · updated ' + new Date(st.listUpdated).toLocaleDateString()
    : 'Only built-in rules so far';
  paintVPN(S.vpn);

  document.getElementById('updatefilters').onclick = async (e) => {
    e.target.textContent = 'Updating…';
    const r = await api.updateFilters();
    e.target.textContent = 'Update now';
    document.getElementById('filterinfo').textContent = r.ok
      ? r.rules + ' downloaded rules · updated just now'
      : 'Update failed: ' + r.error;
  };

  document.getElementById('checkip').onclick = async (e) => {
    e.target.textContent = 'Checking…';
    const r = await api.vpnIP();
    e.target.textContent = 'Check my IP';
    document.getElementById('vpninfo').textContent = r.ok ? 'Your current IP: ' + r.ip : 'Could not check IP';
  };

  document.getElementById('vpnoff').onclick = async () => {
    await api.vpnSet('off');
    paintVPN(await api.vpnStatus());
  };

  document.getElementById('cleardata').onclick = async (e) => {
    e.target.textContent = 'Clearing…';
    await api.clearData({ history: true, cookies: true, cache: true, downloads: false });
    e.target.textContent = 'Cleared';
    setTimeout(() => { e.target.textContent = 'Clear data'; }, 1600);
  };
})();
