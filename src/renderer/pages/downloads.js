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

const pctOf = (d) => {
  if (typeof d.percent === 'number' && d.percent > 0) return Math.min(100, d.percent);
  if (d.total) return Math.min(100, Math.round((d.received / d.total) * 100));
  return 0;
};

function statusLine(d, pct) {
  switch (d.state) {
    case 'completed': return fmt(d.received) + '  ·  done';
    case 'paused': return (d.total ? fmt(d.received) + ' / ' + fmt(d.total) + '  ·  ' : '') + pct + '%  ·  paused';
    case 'cancelled': return 'cancelled';
    case 'interrupted': return 'failed' + (d.error ? ' — ' + d.error : '');
    default:
      return (d.total ? fmt(d.received) + ' / ' + fmt(d.total) + '  ·  ' : '') + pct + '%';
  }
}

function button(label, cls, onClick) {
  const b = document.createElement('button');
  b.className = 'btn ' + (cls || 'ghost');
  b.textContent = label;
  b.onclick = (e) => { e.stopPropagation(); onClick(b); };
  return b;
}

function render(items) {
  list.innerHTML = '';
  document.getElementById('count').textContent = items.length + ' files';
  if (!items.length) {
    list.innerHTML = '<div class="empty"><svg viewBox="0 0 24 24"><path d="M12 4v10M8 11l4 4 4-4M5 19h14"/></svg><div>No downloads yet</div></div>';
    return;
  }

  for (const d of items) {
    const pct = pctOf(d);
    const active = d.state === 'progressing' || d.state === 'paused';
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = '<div class="ico"></div><div class="grow"><div class="t"></div><div class="u"></div>' +
      (active ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : '') +
      '</div><div class="act"></div>';

    row.querySelector('.ico').textContent = (d.filename || '?').split('.').pop().slice(0, 3);
    row.querySelector('.t').textContent = d.filename;
    row.querySelector('.u').textContent = statusLine(d, pct);

    const act = row.querySelector('.act');
    act.style.opacity = 1;

    const control = async (action, btn) => {
      btn.disabled = true;
      await api.controlDownload(d.id, action);
      setTimeout(refresh, 300);
    };

    if (d.state === 'progressing') {
      act.appendChild(button('Pause', 'ghost', (b) => control('pause', b)));
      act.appendChild(button('Cancel', 'danger', (b) => control('cancel', b)));
    } else if (d.state === 'paused') {
      act.appendChild(button('Resume', '', (b) => control('resume', b)));
      act.appendChild(button('Cancel', 'danger', (b) => control('cancel', b)));
    } else if (d.state === 'completed' && d.path) {
      if (/\.(pdf|xlsx|xlsm|xls|csv|tsv)$/i.test(d.filename || '')) {
        act.appendChild(button('Open in Curvy', '', () => api.openInCurvy(d.path)));
      }
      act.appendChild(button('Open', 'ghost', () => api.openDownload(d.path)));
      act.appendChild(button('Folder', 'ghost', () => api.showDownload(d.path)));
    }
    list.appendChild(row);
  }
}

async function refresh() { render(await api.downloads()); }

document.getElementById('clear').onclick = async () => render(await api.clearDownloads());
api.onDownloads(render);
refresh();
