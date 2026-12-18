'use strict';
const api = window.curvyPage;
let all = [];
const list = document.getElementById('list');

function render(items) {
  list.innerHTML = '';
  document.getElementById('count').textContent = items.length + ' saved';
  if (!items.length) {
    list.innerHTML = '<div class="empty"><svg viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4z"/></svg><div>No bookmarks yet — press Ctrl+D on any page</div></div>';
    return;
  }
  for (const b of items) {
    let host = b.url;
    try { host = new URL(b.url).hostname.replace(/^www\./, ''); } catch (e) {}
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = '<div class="ico"></div><div class="grow"><div class="t"></div><div class="u"></div></div>' +
      '<div class="act"><button title="Remove"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
    row.querySelector('.ico').textContent = host.charAt(0);
    row.querySelector('.t').textContent = b.title || b.url;
    row.querySelector('.u').textContent = b.url;
    row.querySelector('.act button').onclick = async (e) => {
      e.stopPropagation();
      all = await api.removeBookmark(b.id || b.url);
      render(all);
    };
    row.onclick = () => api.go(b.url);
    list.appendChild(row);
  }
}
document.getElementById('q').addEventListener('input', (e) => {
  const q = e.target.value.toLowerCase();
  render(all.filter((b) => (b.title || '').toLowerCase().includes(q) || b.url.toLowerCase().includes(q)));
});
(async () => { all = await api.bookmarks(); render(all); api.onBookmarks((l) => { all = l; render(all); }); })();
