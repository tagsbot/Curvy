'use strict';
const api = window.curvyPage;
document.getElementById('f').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('q').value.trim();
  if (q) api.go(q);
});

function tile(name, url, letter) {
  const d = document.createElement('div');
  d.className = 'tile';
  d.innerHTML = '<div class="av">' + letter + '</div><div class="nm"></div>';
  d.querySelector('.nm').textContent = name;
  d.title = url;
  d.onclick = () => api.go(url);
  return d;
}

const openBtn = document.getElementById('openfile');
if (openBtn) openBtn.onclick = () => api.openFileDialog('any');

(async () => {
  const [sites, marks, stats] = await Promise.all([api.topSites(), api.bookmarks(), api.adblockStats()]);
  const box = document.getElementById('tiles');
  const seen = new Set();
  const add = (title, url) => {
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return; }
    if (seen.has(host)) return;
    seen.add(host);
    box.appendChild(tile(title || host, url, host.charAt(0)));
  };
  sites.forEach((s) => add(s.host || s.title, s.url));
  marks.forEach((b) => add(b.title, b.url));
  if (!seen.size) {
    ['google.com', 'youtube.com', 'github.com', 'wikipedia.org', 'nisar.me'].forEach((h) => add(h, 'https://' + h));
  }
  const st = document.getElementById('stats');
  const pill = (label, value) => {
    const p = document.createElement('div');
    p.className = 'pillstat';
    p.innerHTML = '<b></b><span></span>';
    p.querySelector('b').textContent = value;
    p.querySelector('span').textContent = label;
    return p;
  };
  st.appendChild(pill('ads & trackers blocked', stats.totalBlocked || 0));
  st.appendChild(pill('filter rules active', (stats.bundledRules || 0) + (stats.extraRules || 0)));
})();
