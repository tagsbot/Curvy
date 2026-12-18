'use strict';
const api = window.curvyPage;
const list = document.getElementById('list');
const fmt = (b) => {
  if (!b) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0; let n = b;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toFixed(n < 10 && i > 0 ? 1 : 0) + ' ' + u[i];
};

function render(items) {
  list.innerHTML = '';
  document.getElementById('count').textContent = items.length + ' files';
  if (!items.length) {
    list.innerHTML = '<div class="empty"><svg viewBox="0 0 24 24"><path d="M12 4v10M8 11l4 4 4-4M5 19h14"/></svg><div>No downloads yet</div></div>';
    return;
  }
  for (const d of items) {
    const row = document.createElement('div');
    row.className = 'row';
    const pct = d.total ? Math.min(100, Math.round((d.received / d.total) * 100)) : 0;
    const statusText = d.state === 'completed' ? fmt(d.received)
      : d.state === 'progressing' ? fmt(d.received) + ' / ' + fmt(d.total) + '  ·  ' + pct + '%'
      : d.state;
    row.innerHTML = '<div class="ico"></div><div class="grow"><div class="t"></div><div class="u"></div>' +
      (d.state === 'progressing' ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : '') +
      '</div><div class="act"></div>';
    row.querySelector('.ico').textContent = (d.filename || '?').split('.').pop().slice(0, 3);
    row.querySelector('.t').textContent = d.filename;
    row.querySelector('.u').textContent = statusText;
    const act = row.querySelector('.act');
    if (d.state === 'completed' && d.path) {
      const open = document.createElement('button');
      open.className = 'btn ghost';
      open.textContent = 'Open';
      open.onclick = (e) => { e.stopPropagation(); api.openDownload(d.path); };
      const show = document.createElement('button');
      show.className = 'btn ghost';
      show.textContent = 'Folder';
      show.onclick = (e) => { e.stopPropagation(); api.showDownload(d.path); };
      act.appendChild(open); act.appendChild(show);
      act.style.opacity = 1;
    }
    list.appendChild(row);
  }
}
document.getElementById('clear').onclick = async () => render(await api.clearDownloads());
(async () => { render(await api.downloads()); api.onDownloads(render); })();
