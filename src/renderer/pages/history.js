'use strict';
const api = window.curvyPage;
const list = document.getElementById('list');

function groupLabel(ts) {
  const d = new Date(ts);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const y = new Date(today.getTime() - 86400000);
  if (ts >= today.getTime()) return 'Today';
  if (ts >= y.getTime()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
}

function render(items) {
  list.innerHTML = '';
  document.getElementById('count').textContent = items.length + ' pages';
  if (!items.length) {
    list.innerHTML = '<div class="empty"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg><div>Nothing here yet</div></div>';
    return;
  }
  let lastGroup = '';
  for (const h of items) {
    const g = groupLabel(h.time);
    if (g !== lastGroup) {
      lastGroup = g;
      const t = document.createElement('div');
      t.className = 'section-title';
      t.textContent = g;
      list.appendChild(t);
    }
    let host = h.url;
    try { host = new URL(h.url).hostname.replace(/^www\./, ''); } catch (e) {}
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = '<div class="ico"></div><div class="grow"><div class="t"></div><div class="u"></div></div>' +
      '<div class="meta"></div><div class="act"><button title="Remove"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
    row.querySelector('.ico').textContent = host.charAt(0);
    row.querySelector('.t').textContent = h.title || h.url;
    row.querySelector('.u').textContent = h.url;
    row.querySelector('.meta').textContent = new Date(h.time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    row.querySelector('.act button').onclick = async (e) => {
      e.stopPropagation();
      await api.removeHistory(h.time);
      load(document.getElementById('q').value);
    };
    row.onclick = () => api.go(h.url);
    list.appendChild(row);
  }
}

async function load(q) { render(await api.history(q)); }
document.getElementById('q').addEventListener('input', (e) => load(e.target.value));
document.getElementById('clear').onclick = async () => { await api.clearHistory(); load(''); };
load('');
