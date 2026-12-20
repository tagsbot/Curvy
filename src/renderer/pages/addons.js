'use strict';
/* Curvy add-ons manager. */

const api = window.curvyPage;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const toast = (m) => {
  const t = $('#toast');
  t.textContent = m; t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3200);
};

/* Curvy's own modules, shown alongside extensions because that is what
   they are from the user's side. Each maps to a setting. */
const BUILT_IN = [
  { key: 'blockAds', name: 'Ad blocker', desc: 'Blocks ads and trackers on every page, with its own filter lists.' },
  { key: 'blockThirdPartyCookies', name: 'Cookie shield', desc: 'Throws away cookies that other companies try to set on the sites you visit.' },
  { key: 'videoDownloader', name: 'Video downloader', desc: 'Finds videos playing on a page and downloads them, YouTube included.' },
  { key: 'pdfViewer', name: 'PDF viewer and editor', desc: 'Opens PDFs in Curvy, with highlighting, text editing and page tools.' },
  { key: 'docEditor', name: 'Word and Excel editor', desc: 'Opens .docx, .xlsx and .csv files in Curvy and saves your changes back.' },
  { key: 'tabSleep', name: 'Tab sleeper', desc: 'Puts tabs you have not touched to sleep to free memory.' }
];

let settings = {};

async function render() {
  const data = await api.addonsList();
  const cfg = await api.settings();
  settings = (cfg && cfg.settings) || {};

  $('#masteroff').hidden = data.enabled !== false;

  $('#builtin').innerHTML = BUILT_IN.map((m) => `
    <div class="addon">
      <div class="ic">${esc(m.name.slice(0, 1))}</div>
      <div class="grow">
        <div class="nm">${esc(m.name)} <span class="pill ${settings[m.key] ? 'on' : ''}">${settings[m.key] ? 'On' : 'Off'}</span></div>
        <div class="ds">${esc(m.desc)}</div>
      </div>
      <div class="acts"><input type="checkbox" class="sw-sm" data-builtin="${esc(m.key)}" ${settings[m.key] ? 'checked' : ''}></div>
    </div>`).join('');

  const list = data.addons || [];
  $('#installed').innerHTML = list.length ? list.map((a) => `
    <div class="addon">
      <div class="ic">${a.icon ? `<img src="${esc(a.icon)}" alt="">` : esc(a.name.slice(0, 1))}</div>
      <div class="grow">
        <div class="nm">${esc(a.name)}
          <span class="pill">v${esc(a.version)}</span>
          <span class="pill">MV${esc(a.mv)}</span>
          ${a.running ? '<span class="pill on">Running</span>' : ''}
          ${a.missing ? '<span class="pill warn">Files missing</span>' : ''}
          ${a.error ? '<span class="pill warn">Error</span>' : ''}
        </div>
        <div class="ds">${esc(a.description || 'No description')}${a.error ? '<br><b>' + esc(a.error) + '</b>' : ''}
          ${a.permissions && a.permissions.length ? '<br>Can access: ' + esc(a.permissions.slice(0, 6).join(', ')) + (a.permissions.length > 6 ? ' and more' : '') : ''}
        </div>
      </div>
      <div class="acts">
        ${a.options ? `<button class="btn ghost" data-options="${esc(a.slug)}">Options</button>` : ''}
        <button class="btn danger" data-remove="${esc(a.slug)}">Remove</button>
        <input type="checkbox" class="sw-sm" data-toggle="${esc(a.slug)}" ${a.enabled ? 'checked' : ''}>
      </div>
    </div>`).join('')
    : '<div class="empty">No extensions installed yet. Add one from a file, a folder, or the catalogue below.</div>';

  const cat = data.catalogue || {};
  $('#catnote').textContent = cat.note || '';
  const have = new Set(list.map((a) => a.name.toLowerCase()));
  $('#catalogue').innerHTML = (cat.items || []).length ? (cat.items || []).map((c) => `
    <div class="addon">
      <div class="ic">${esc(c.name.slice(0, 1))}</div>
      <div class="grow">
        <div class="nm">${esc(c.name)} <span class="pill">${esc(c.author || 'open source')}</span></div>
        <div class="ds">${esc(c.summary || '')}</div>
      </div>
      <div class="acts">
        ${c.homepage ? `<button class="btn ghost" data-home="${esc(c.homepage)}">Website</button>` : ''}
        ${have.has(c.name.toLowerCase())
          ? '<span class="pill on">Installed</span>'
          : `<button class="btn" data-get="${esc(c.id)}">Install</button>`}
      </div>
    </div>`).join('')
    : '<div class="empty">The catalogue is empty right now.</div>';

  wireRows();
}

function wireRows() {
  document.querySelectorAll('[data-builtin]').forEach((sw) => {
    sw.onchange = async () => {
      const patch = {}; patch[sw.dataset.builtin] = sw.checked;
      await api.setSettings(patch);
      render();
    };
  });
  document.querySelectorAll('[data-toggle]').forEach((sw) => {
    sw.onchange = async () => {
      const res = await api.addonsToggle(sw.dataset.toggle, sw.checked);
      if (!res.ok) toast(res.error || 'Could not change that add-on');
      render();
    };
  });
  document.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Remove this add-on and delete its files?')) return;
      const res = await api.addonsRemove(b.dataset.remove);
      if (!res.ok) toast(res.error || 'Could not remove it');
      render();
    };
  });
  document.querySelectorAll('[data-options]').forEach((b) => {
    b.onclick = () => api.addonsOpenPage(b.dataset.options, 'options');
  });
  document.querySelectorAll('[data-home]').forEach((b) => {
    b.onclick = () => api.openExternal(b.dataset.home);
  });
  document.querySelectorAll('[data-get]').forEach((b) => {
    b.onclick = async () => {
      const label = b.textContent;
      b.textContent = 'Installing…'; b.disabled = true;
      const res = await api.addonsInstallCatalogue(b.dataset.get);
      b.textContent = label; b.disabled = false;
      report(res);
    };
  });
}

function report(res) {
  if (res.cancelled) return;
  if (!res.ok) { toast(res.error || 'That add-on could not be installed'); render(); return; }
  toast(res.warning || ('Installed ' + (res.addon ? res.addon.name : 'add-on')));
  render();
}

$('#inst-file').onclick = async () => report(await api.addonsInstallFile());
$('#inst-folder').onclick = async () => report(await api.addonsInstallFolder());
$('#openfolder').onclick = () => api.addonsFolder();
$('#turnon').onclick = async () => { await api.setSettings({ extensionsEnabled: true }); render(); };
$('#refresh').onclick = async (e) => {
  e.target.textContent = 'Checking…';
  const res = await api.addonsRefreshCatalogue();
  e.target.textContent = 'Check for new add-ons';
  if (!res.ok) toast('Could not reach the catalogue: ' + res.error);
  render();
};

render();
