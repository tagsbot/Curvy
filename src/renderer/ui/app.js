'use strict';
/* ===================== Curvy chrome UI controller ===================== */

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
};

const S = {
  tabs: [],
  activeId: null,
  settings: {},
  vpn: { mode: 'off' },
  blocker: {},
  bookmarks: [],
  incognito: false,
  editingAddress: false,
  sugIndex: -1,
  sugItems: [],
  openPanel: null,
  zoom: 100
};

const ICONS = {
  history: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14 0 18-3-4-3-14.5 0-18z"/></svg>'
};

/* --------------------------- helpers --------------------------- */
function hostOf(url) {
  try { const u = new URL(url); return u.protocol === 'curvy:' ? u.hostname : u.hostname.replace(/^www\./, ''); }
  catch (e) { return ''; }
}
function displayURL(url) {
  if (!url) return '';
  if (url.startsWith('curvy://')) return url;
  return url;
}
function isInternal(url) { return String(url || '').startsWith('curvy://'); }
function letterOf(url) {
  if (isInternal(url)) return 'C';
  const h = hostOf(url);
  return (h || '?').charAt(0);
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------------------------- theme ---------------------------- */
const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme(theme) {
  const dark = theme === 'dark' || (theme === 'system' && darkMedia.matches);
  document.body.classList.toggle('dark', dark);
  document.body.classList.toggle('light', !dark);
}
darkMedia.addEventListener('change', () => applyTheme(S.settings.theme || 'light'));

/* ------------------------ chrome metrics ----------------------- */
function reportChrome() {
  requestAnimationFrame(() => {
    window.curvy.setChrome({
      top: $('#chrome').offsetHeight,
      sidebar: $('#sidebar').offsetWidth
    });
  });
}
window.addEventListener('resize', () => { reportChrome(); positionPanels(); });

/* ----------------------------- tabs ---------------------------- */
function renderTabs() {
  const host = $('#tabs');
  host.innerHTML = '';
  for (const t of S.tabs) {
    const tab = el('div', 'tab' + (t.id === S.activeId ? ' active' : '') + (t.sleeping ? ' sleeping' : ''));
    tab.dataset.id = t.id;
    tab.title = t.title || t.url;

    if (t.loading) {
      tab.appendChild(el('div', 'spinner'));
    } else if (t.favicon) {
      const img = el('img', 'fav');
      img.src = t.favicon;
      img.onerror = () => { img.replaceWith(el('div', 'fav-fallback', letterOf(t.url))); };
      tab.appendChild(img);
    } else {
      tab.appendChild(el('div', 'fav-fallback', letterOf(t.url)));
    }

    const label = el('div', 'label', '');
    label.textContent = t.sleeping ? (t.title || 'Sleeping') : (t.title || 'Loading…');
    tab.appendChild(label);

    if (t.audible) tab.appendChild(el('div', 'dot'));

    const x = el('div', 'x', '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>');
    x.onclick = (e) => { e.stopPropagation(); window.curvy.closeTab(t.id); };
    tab.appendChild(x);

    tab.onclick = () => window.curvy.activateTab(t.id);
    tab.onauxclick = (e) => { if (e.button === 1) window.curvy.closeTab(t.id); };
    tab.oncontextmenu = (e) => { e.preventDefault(); tabContextMenu(t, e); };
    host.appendChild(tab);
  }
}

function tabContextMenu(t, e) {
  // lightweight custom menu reusing the panel styles
  closePanels();
  const m = $('#menu');
  m.innerHTML = '';
  const add = (label, fn) => {
    const r = el('div', 'menu-row', '<span>' + label + '</span>');
    r.onclick = () => { closePanels(); fn(); };
    m.appendChild(r);
  };
  add('Reload', () => { window.curvy.activateTab(t.id); window.curvy.reload(); });
  add('Duplicate', () => window.curvy.duplicateTab(t.id));
  add(t.pinned ? 'Unpin tab' : 'Pin tab', () => window.curvy.pinTab(t.id));
  add(t.muted ? 'Unmute tab' : 'Mute tab', () => window.curvy.muteTab(t.id));
  if (!t.sleeping) add('Put tab to sleep', () => window.curvy.sleepTab(t.id));
  m.appendChild(el('div', 'menu-sep'));
  add('Close tab', () => window.curvy.closeTab(t.id));
  openPanel('#menu', { x: e.clientX, y: e.clientY }, true);
  m.dataset.custom = '1';
}

/* ---------------------------- toolbar -------------------------- */
function activeTab() { return S.tabs.find((t) => t.id === S.activeId) || null; }

function renderToolbar() {
  const t = activeTab();
  $('#back').disabled = !t || !t.canGoBack;
  $('#forward').disabled = !t || !t.canGoForward;

  if (!S.editingAddress) {
    const u = t ? String(t.url).replace(/\/$/, '') : '';
    $('#address').value = (u === 'curvy://newtab' || !t) ? '' : displayURL(t.url);
  }
  $('#address').placeholder = S.incognito ? 'Private search or address' : 'Search or enter address';

  const blocked = t ? (t.blocked || 0) : 0;
  $('#blockcount').textContent = blocked;
  $('#shield').classList.toggle('clean', blocked === 0);
  $('#shield').classList.toggle('on', blocked > 0);

  $('#star').classList.toggle('on', !!(t && t.bookmarked));
  $('#darkmode').classList.toggle('on', !!(t && t.darkMode));
  $('#reader').classList.toggle('on', !!(t && t.readerOn));

  $('#reload-icon').innerHTML = t && t.loading
    ? '<path d="M6 6l12 12M18 6L6 18"/>'
    : '<path d="M20 11a8 8 0 10-.6 4M20 5v6h-6"/>';

  const mediaCount = t ? (t.mediaCount || 0) : 0;
  $('#media-btn').classList.toggle('show', mediaCount > 0 && S.settings.videoDownloader !== false);
  $('#media-count').textContent = mediaCount;

  const vmode = S.vpn.mode;
  const on = vmode && vmode !== 'off';
  $('#vpn-btn').classList.toggle('on', !!on);
  $('#vpn-label').textContent = on ? (vmode === 'tor' ? 'Tor' : 'VPN on') : 'VPN';
  $('#side-vpn').classList.toggle('on', !!on);
}

function renderBookmarksBar() {
  document.body.classList.toggle('show-bm', !!S.settings.showBookmarksBar);
  const bar = $('#bookmarksbar');
  bar.innerHTML = '';
  for (const b of S.bookmarks.slice(0, 20)) {
    const n = el('div', 'bm');
    n.appendChild(el('div', 'fav-fallback', letterOf(b.url)));
    const s = el('span');
    s.textContent = b.title || hostOf(b.url);
    n.appendChild(s);
    n.title = b.url;
    n.onclick = () => window.curvy.go(b.url);
    n.onauxclick = (e) => { if (e.button === 1) window.curvy.newTab(b.url, true); };
    n.oncontextmenu = (e) => {
      e.preventDefault();
      window.curvy.removeBookmark(b.url).then(() => toast('Bookmark removed'));
    };
    bar.appendChild(n);
  }
  if (!S.bookmarks.length) {
    bar.appendChild(el('div', 'muted tiny', 'No bookmarks yet — press Ctrl+D on any page'));
  }
  reportChrome();
}

/* ---------------------------- panels --------------------------- */
function positionPanels() {
  const place = (sel, anchorSel, align) => {
    const p = $(sel);
    if (!p.classList.contains('open') || p.dataset.free === '1') return;
    const a = $(anchorSel);
    if (!a) return;
    const r = a.getBoundingClientRect();
    p.style.top = (r.bottom + 6) + 'px';
    if (align === 'right') {
      p.style.left = 'auto';
      p.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
    } else {
      p.style.right = 'auto';
      p.style.left = Math.max(8, r.left) + 'px';
    }
  };
  place('#menu', '#menu-btn', 'right');
  place('#shieldpanel', '#shield', 'left');
  place('#vpnpanel', '#vpn-btn', 'right');
  place('#suggestions', '#omnibox', 'left');
  place('#bmpanel', '#side-bookmarks', 'left');
  place('#mediapanel', '#media-btn', 'right');
  place('#addonspanel', '#addons-btn', 'right');
}

async function openAddonsPanel() {
  const box = $('#addonslist');
  box.innerHTML = '<div class="menu-row muted"><span>Loading…</span></div>';
  openPanel('#addonspanel');
  let items = [];
  try { items = await window.curvy.addonsButtons(); } catch (e) { items = []; }
  if (!items.length) {
    box.innerHTML = '<div class="menu-row muted"><span>No add-ons with a button yet</span></div>';
    return;
  }
  box.innerHTML = '';
  for (const a of items) {
    const row = document.createElement('div');
    row.className = 'menu-row';
    row.innerHTML = (a.icon ? '<img src="' + a.icon + '" style="width:16px;height:16px;object-fit:contain;margin-right:8px">' : '')
      + '<span>' + a.name.replace(/[&<>]/g, '') + '</span>';
    row.onclick = () => { closePanels(); window.curvy.addonsOpenPage(a.slug, 'popup'); };
    box.appendChild(row);
  }
}

function openPanel(sel, freePos, custom) {
  closePanels(true);
  const p = $(sel);
  p.classList.add('open');
  if (freePos) {
    p.dataset.free = '1';
    p.style.left = Math.min(freePos.x, window.innerWidth - 260) + 'px';
    p.style.top = freePos.y + 'px';
    p.style.right = 'auto';
  } else {
    delete p.dataset.free;
  }
  S.openPanel = sel;
  document.body.classList.add('overlay');
  window.curvy.setOverlay(true);
  positionPanels();
}

function closePanels(keepOverlay) {
  for (const p of document.querySelectorAll('.panel')) p.classList.remove('open');
  if ($('#menu').dataset.custom) { $('#menu').dataset.custom = ''; buildMainMenu(); }
  S.openPanel = null;
  S.sugIndex = -1;
  if (!keepOverlay) {
    document.body.classList.remove('overlay');
    window.curvy.setOverlay(false);
  }
}

$('#scrim').onclick = () => { closePanels(); $('#address').blur(); };

/* --------------------------- main menu ------------------------- */
const MAIN_MENU_HTML = $('#menu').innerHTML;
function buildMainMenu() {
  $('#menu').innerHTML = MAIN_MENU_HTML;
  wireMenu();
}
function wireMenu() {
  $('#menu').querySelectorAll('.menu-row').forEach((row) => {
    const act = row.dataset.act;
    if (!act) return;
    row.onclick = () => {
      if (act !== 'zoomin' && act !== 'zoomout') closePanels();
      handleAction(act);
    };
  });
  $('#menu').querySelectorAll('.zoom-ctl button').forEach((b) => {
    b.onclick = (e) => { e.stopPropagation(); handleAction(b.dataset.act); };
  });
}

async function handleAction(act) {
  const c = window.curvy;
  switch (act) {
    case 'newtab': c.newTab(); break;
    case 'newwindow': c.newWindow(false); break;
    case 'private': c.newWindow(true); break;
    case 'bookmarks': openBookmarksPanel(); break;
    case 'history': c.newTab('curvy://history'); break;
    case 'downloads': c.newTab('curvy://downloads'); break;
    case 'settings': c.newTab('curvy://settings'); break;
    case 'about': c.newTab('curvy://about'); break;
    case 'openfile': c.openFileDialog('any'); break;
    case 'newdoc': c.newTab('curvy://doc'); break;
    case 'addons': c.newTab('curvy://addons'); break;
    case 'find': openFind(); break;
    case 'reader': c.toggleReader(); break;
    case 'print': c.print(); break;
    case 'save': c.savePage(); break;
    case 'devtools': c.devtools(); break;
    case 'bmbar': {
      const next = !S.settings.showBookmarksBar;
      await c.setSettings({ showBookmarksBar: next });
      break;
    }
    case 'shot': {
      const r = await c.screenshot(true);
      toast(r && r.ok ? 'Screenshot saved to Pictures' : 'Screenshot failed');
      break;
    }
    case 'zoomin': S.zoom = await c.zoom(1); $('#zoomval').textContent = S.zoom + '%'; break;
    case 'zoomout': S.zoom = await c.zoom(-1); $('#zoomval').textContent = S.zoom + '%'; break;
    default: break;
  }
}

/* -------------------------- address bar ------------------------ */
const addr = $('#address');

addr.addEventListener('focus', () => {
  S.editingAddress = true;
  const t = activeTab();
  if (t && t.url && t.url !== 'curvy://newtab') addr.value = t.url;
  setTimeout(() => addr.select(), 0);
});

addr.addEventListener('blur', () => {
  S.editingAddress = false;
  setTimeout(() => { if (!S.openPanel) renderToolbar(); }, 60);
});

addr.addEventListener('input', async () => {
  const q = addr.value.trim();
  if (!q) { closePanels(); return; }
  const list = await window.curvy.suggest(q);
  renderSuggestions(q, list);
});

addr.addEventListener('keydown', (e) => {
  const open = $('#suggestions').classList.contains('open');
  if (e.key === 'ArrowDown' && open) {
    e.preventDefault();
    S.sugIndex = Math.min(S.sugIndex + 1, S.sugItems.length - 1);
    highlightSuggestion();
  } else if (e.key === 'ArrowUp' && open) {
    e.preventDefault();
    S.sugIndex = Math.max(S.sugIndex - 1, -1);
    highlightSuggestion();
  } else if (e.key === 'Enter') {
    const pick = S.sugIndex >= 0 ? S.sugItems[S.sugIndex] : null;
    closePanels();
    addr.blur();
    window.curvy.go(pick ? pick.url : addr.value);
  } else if (e.key === 'Escape') {
    closePanels();
    addr.blur();
    renderToolbar();
  }
});

function renderSuggestions(q, list) {
  const box = $('#suggestions');
  S.sugItems = [];
  box.innerHTML = '';

  const engine = (S.settings.searchEngine || 'google');
  const first = { type: 'search', url: q, title: q };
  S.sugItems.push(first);
  box.appendChild(sugRow(ICONS.search, q, 'Search with ' + engine, () => { closePanels(); addr.blur(); window.curvy.go(q); }));

  for (const s of list.slice(0, 8)) {
    S.sugItems.push(s);
    const icon = s.type === 'bookmark' ? ICONS.bookmark : ICONS.history;
    box.appendChild(sugRow(icon, s.title || s.url, hostOf(s.url), () => {
      closePanels(); addr.blur(); window.curvy.go(s.url);
    }));
  }
  S.sugIndex = -1;
  openPanel('#suggestions');
  highlightSuggestion();
}

function sugRow(icon, main, sub, onclick) {
  const r = el('div', 'sug');
  r.appendChild(el('div', 't', icon));
  const m = el('div', 'main');
  m.textContent = main;
  r.appendChild(m);
  const s = el('div', 'sub');
  s.textContent = sub;
  r.appendChild(s);
  r.onmousedown = (e) => { e.preventDefault(); onclick(); };
  return r;
}

function highlightSuggestion() {
  const rows = [...$('#suggestions').querySelectorAll('.sug')];
  rows.forEach((r, i) => r.classList.toggle('sel', i === S.sugIndex));
  if (S.sugIndex >= 0 && S.sugItems[S.sugIndex]) {
    const it = S.sugItems[S.sugIndex];
    addr.value = it.type === 'search' ? it.url : it.url;
  }
}

/* ----------------------------- shield -------------------------- */
function openShield() {
  const t = activeTab();
  const host = t ? hostOf(t.url) : '';
  $('#shield-host').textContent = host;
  $('#shield-count').textContent = t ? (t.blocked || 0) : 0;
  $('#sw-ads').checked = !!S.settings.blockAds;
  $('#sw-trackers').checked = !!S.settings.blockTrackers;
  $('#sw-cookies').checked = !!S.settings.blockThirdPartyCookies;
  const allow = (S.settings.adblockAllowlist || []).includes(host);
  $('#sw-allowsite').checked = allow;
  $('#sw-allowsite').disabled = !host;
  const st = S.blocker || {};
  $('#filter-info').textContent = (st.bundledRules || 0) + ' built-in' +
    (st.extraRules ? ' + ' + st.extraRules + ' downloaded' : '') + ' rules';
  openPanel('#shieldpanel');
}

$('#sw-ads').onchange = (e) => window.curvy.setSettings({ blockAds: e.target.checked });
$('#sw-trackers').onchange = (e) => window.curvy.setSettings({ blockTrackers: e.target.checked });
$('#sw-cookies').onchange = (e) => window.curvy.setSettings({ blockThirdPartyCookies: e.target.checked });
$('#sw-allowsite').onchange = (e) => {
  const t = activeTab();
  const host = t ? hostOf(t.url) : '';
  if (host) window.curvy.allowSite(host, e.target.checked);
};
$('#btn-updatefilters').onclick = async () => {
  $('#filter-info').textContent = 'Updating…';
  const r = await window.curvy.updateFilters();
  $('#filter-info').textContent = r.ok ? ('Updated · ' + r.rules + ' extra rules') : ('Failed: ' + r.error);
};

/* ------------------------------ VPN ---------------------------- */
function openVPN() {
  const mode = S.vpn.mode || 'off';
  document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  $('#vpn-free').classList.toggle('open', mode === 'free');
  $('#vpn-custom').classList.toggle('open', mode === 'custom');
  const active = S.vpn.active;
  $('#vpn-state').textContent = mode === 'off' ? 'Off' : (active ? active.label : mode);
  $('#vpn-state').className = 'badge ' + (mode === 'off' ? 'off' : 'on');
  $('#vpn-note').textContent = mode === 'tor'
    ? 'Tor is free and strongly private, but slower. Needs the Tor Browser installed.'
    : 'Free public proxies change your IP. They are run by strangers — great for unblocking, not for banking.';
  openPanel('#vpnpanel');
}

document.querySelectorAll('.seg-btn').forEach((b) => {
  b.onclick = async () => {
    const mode = b.dataset.mode;
    if (mode === 'free' || mode === 'custom') {
      S.vpn.mode = mode === S.vpn.mode ? mode : S.vpn.mode;
      document.querySelectorAll('.seg-btn').forEach((x) => x.classList.toggle('on', x.dataset.mode === mode));
      $('#vpn-free').classList.toggle('open', mode === 'free');
      $('#vpn-custom').classList.toggle('open', mode === 'custom');
      positionPanels();
      return;
    }
    const r = await window.curvy.vpnSet(mode);
    if (!r.ok) { toast(r.error || 'Could not switch'); }
    else toast(mode === 'off' ? 'VPN off' : 'Connected via ' + mode);
    S.vpn = await window.curvy.vpnStatus();
    openVPN();
    renderToolbar();
  };
});

$('#vpn-scan').onclick = async () => {
  $('#vpn-scan').disabled = true;
  $('#vpn-list').innerHTML = '';
  $('#vpn-progress').textContent = 'Fetching free server list…';
  const list = await window.curvy.vpnFind('socks5');
  $('#vpn-scan').disabled = false;
  $('#vpn-progress').textContent = list.length ? list.length + ' working servers found' : 'No working server found — try again';
  const box = $('#vpn-list');
  box.innerHTML = '';
  for (const srv of list) {
    const row = el('div', 'srv');
    row.innerHTML = '<b>' + srv.host + ':' + srv.port + '</b><span class="ms">' + srv.ms + ' ms</span>';
    row.onclick = async () => {
      const r = await window.curvy.vpnSet('free', srv);
      toast(r.ok ? 'Connected: ' + srv.host : (r.error || 'Failed'));
      S.vpn = await window.curvy.vpnStatus();
      openVPN();
      renderToolbar();
    };
    box.appendChild(row);
  }
  positionPanels();
};

$('#vpn-connect').onclick = async () => {
  const cfg = { type: $('#vpn-type').value, host: $('#vpn-host').value.trim(), port: $('#vpn-port').value.trim() };
  if (!cfg.host || !cfg.port) return toast('Enter host and port');
  const r = await window.curvy.vpnSet('custom', cfg);
  toast(r.ok ? 'Connected' : (r.error || 'Failed'));
  S.vpn = await window.curvy.vpnStatus();
  openVPN();
  renderToolbar();
};

$('#vpn-checkip').onclick = async () => {
  $('#vpn-ip').textContent = 'Checking…';
  const r = await window.curvy.vpnIP();
  $('#vpn-ip').textContent = r.ok ? 'Your IP: ' + r.ip : 'Could not check';
};

window.curvy.onVpnProgress((p) => {
  $('#vpn-progress').textContent = 'Testing ' + p.tested + '/' + p.total + ' · ' + p.found + ' working';
});

/* ------------------------- video downloader -------------------- */
const fmtSize = (b) => {
  if (!b) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0; let n = b;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toFixed(n < 10 && i > 0 ? 1 : 0) + ' ' + u[i];
};

async function openMedia() {
  const t = activeTab();
  $('#media-host').textContent = t ? hostOf(t.url) : '';
  const box = $('#media-list');
  box.innerHTML = '<div class="empty">Looking…</div>';
  openPanel('#mediapanel');

  const [items, helper] = await Promise.all([window.curvy.mediaList(), window.curvy.mediaHelper()]);
  box.innerHTML = '';

  if (!items.length) {
    box.appendChild(el('div', 'empty', 'No video found on this page yet.<br>Start playing the video, then try again.'));
  }

  for (const item of items) {
    const card = el('div', 'mi');
    const nm = el('div', 'nm');
    nm.textContent = item.label || item.name;
    nm.title = item.url;
    card.appendChild(nm);

    const meta = el('div', 'meta');
    const tag = el('span', 'tag');
    tag.textContent = item.engine === 'yt-dlp' ? 'site' : (item.kind === 'hls' || item.kind === 'dash' ? 'stream' : item.kind);
    meta.appendChild(tag);
    if (item.size) meta.appendChild(el('span', '', fmtSize(item.size)));
    if (item.engine === 'yt-dlp') meta.appendChild(el('span', '', 'best quality, video + audio merged'));
    card.appendChild(meta);

    const acts = el('div', 'acts');
    const start = async (quality, btn) => {
      const old = btn.textContent;
      btn.textContent = 'Starting…';
      btn.disabled = true;
      const r = await window.curvy.mediaDownload(item, quality);
      btn.disabled = false;
      btn.textContent = old;
      if (r && r.ok) {
        closePanels();
        toast('Download started — see Downloads (Ctrl+J)');
      } else {
        toast((r && r.error) || 'Download failed');
      }
    };

    if (item.engine === 'yt-dlp') {
      [['Best', 'best'], ['1080p', '1080'], ['720p', '720'], ['MP3', 'audio']].forEach(([label, q], i) => {
        const b = el('button', i ? 'alt' : '');
        b.textContent = label;
        b.onclick = () => start(q, b);
        acts.appendChild(b);
      });
    } else {
      const b = el('button');
      b.textContent = 'Download';
      b.onclick = () => start(null, b);
      acts.appendChild(b);
      const copy = el('button', 'alt');
      copy.textContent = 'Copy link';
      copy.onclick = () => { navigator.clipboard.writeText(item.url); toast('Link copied'); };
      acts.appendChild(copy);
    }
    card.appendChild(acts);
    box.appendChild(card);
  }

  $('#media-helper').textContent = helper.installed
    ? 'yt-dlp helper ready' + (helper.ffmpeg ? ' · ffmpeg ready' : ' · ffmpeg missing')
    : 'yt-dlp helper downloads automatically on first use';
  positionPanels();
}

$('#media-btn').onclick = openMedia;
$('#media-update').onclick = async () => {
  $('#media-helper').textContent = 'Updating helper…';
  const r = await window.curvy.mediaUpdateHelper();
  $('#media-helper').textContent = r.ok ? (r.note || 'Helper up to date') : ('Update failed: ' + r.error);
};
window.curvy.onMediaProgress((p) => {
  if (p && p.stage === 'downloading-helper') {
    $('#media-helper').textContent = 'Downloading yt-dlp helper… ' + (p.percent || 0) + '%';
  }
});

/* -------------------------- bookmarks panel -------------------- */
async function openBookmarksPanel() {
  const list = await window.curvy.bookmarks();
  S.bookmarks = list;
  const box = $('#bm-list');
  box.innerHTML = '';
  if (!list.length) box.appendChild(el('div', 'empty', 'No bookmarks yet.<br>Press Ctrl+D to save a page.'));
  for (const b of list) {
    const row = el('div', 'bm-item');
    row.appendChild(el('div', 'fav-fallback', letterOf(b.url)));
    const s = el('span');
    s.textContent = b.title || b.url;
    s.title = b.url;
    row.appendChild(s);
    const rm = el('div', 'rm', '<svg viewBox="0 0 24 24" style="width:14px;height:14px"><path d="M6 6l12 12M18 6L6 18"/></svg>');
    rm.onclick = async (e) => {
      e.stopPropagation();
      S.bookmarks = await window.curvy.removeBookmark(b.id || b.url);
      openBookmarksPanel();
    };
    row.appendChild(rm);
    row.onclick = () => { closePanels(); window.curvy.go(b.url); };
    box.appendChild(row);
  }
  openPanel('#bmpanel');
}
$('#bm-manage').onclick = () => { closePanels(); window.curvy.newTab('curvy://bookmarks'); };

/* ----------------------------- find ---------------------------- */
function openFind() {
  document.body.classList.add('find');
  window.curvy.findOpen(true);
  reportChrome();
  setTimeout(() => $('#find-input').focus(), 30);
}
function closeFind() {
  document.body.classList.remove('find');
  $('#find-input').value = '';
  window.curvy.findOpen(false);
  reportChrome();
}
$('#find-close').onclick = closeFind;
$('#find-input').addEventListener('input', (e) => {
  const v = e.target.value;
  window.curvy.find(v, { findNext: false });
});
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') window.curvy.find($('#find-input').value, { findNext: true, forward: !e.shiftKey });
  if (e.key === 'Escape') closeFind();
});
$('#find-next').onclick = () => window.curvy.find($('#find-input').value, { findNext: true, forward: true });
$('#find-prev').onclick = () => window.curvy.find($('#find-input').value, { findNext: true, forward: false });

/* --------------------------- wiring ---------------------------- */
$('#newtab').onclick = () => window.curvy.newTab();
$('#back').onclick = () => window.curvy.back();
$('#forward').onclick = () => window.curvy.forward();
$('#reload').onclick = () => { const t = activeTab(); t && t.loading ? window.curvy.stop() : window.curvy.reload(); };
$('#home').onclick = () => window.curvy.home();
$('#star').onclick = async () => { const on = await window.curvy.toggleBookmark(); toast(on ? 'Bookmarked' : 'Bookmark removed'); };
$('#reader').onclick = () => window.curvy.toggleReader();
$('#darkmode').onclick = () => window.curvy.toggleDark();
$('#shield').onclick = openShield;
$('#vpn-btn').onclick = openVPN;
$('#menu-btn').onclick = () => { buildMainMenu(); openPanel('#menu'); };
$('#addons-btn').onclick = () => openAddonsPanel();
$('#addonspanel').querySelectorAll('[data-act]').forEach((r) => {
  r.onclick = () => { closePanels(); window.curvy.newTab('curvy://addons'); };
});
$('#min').onclick = () => window.curvy.minimize();
$('#max').onclick = () => window.curvy.maximize();
$('#closewin').onclick = () => window.curvy.close();
$('#side-vpn').onclick = openVPN;
$('#side-bookmarks').onclick = openBookmarksPanel;
$('#side-private').onclick = () => window.curvy.newWindow(true);
document.querySelectorAll('.side-btn[data-page]').forEach((b) => {
  b.onclick = () => window.curvy.newTab('curvy://' + b.dataset.page);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closePanels(); if (document.body.classList.contains('find')) closeFind(); }
});

/* --------------------------- IPC events ------------------------ */
window.curvy.onInit((data) => {
  S.incognito = data.incognito;
  S.settings = data.settings || {};
  applyTheme(S.settings.theme || 'light');
  S.vpn = data.vpn || { mode: 'off' };
  document.body.classList.toggle('private', !!data.incognito);
  renderBookmarksBar();
  reportChrome();
  wireMenu();
});

window.curvy.onState((st) => {
  S.tabs = st.tabs;
  S.activeId = st.activeId;
  S.settings = st.settings || S.settings;
  applyTheme(S.settings.theme || 'light');
  S.vpn = st.vpn || S.vpn;
  S.blocker = st.blockerStats || {};
  S.bookmarks = st.bookmarks || [];
  S.incognito = st.incognito;
  document.body.classList.toggle('private', !!st.incognito);
  $('#max').title = st.maximized ? 'Restore' : 'Maximize';
  renderTabs();
  renderToolbar();
  renderBookmarksBar();
  if (S.openPanel === '#shieldpanel') {
    const t = activeTab();
    $('#shield-count').textContent = t ? (t.blocked || 0) : 0;
  }
});

window.curvy.onToast((msg) => toast(msg));
window.curvy.onZoom((z) => { if (z) { S.zoom = z; toast('Zoom ' + z + '%'); } });
window.curvy.onFocusAddress(() => { addr.focus(); addr.select(); });
window.curvy.onFindOpen(() => openFind());
window.curvy.onBookmarkShortcut(async () => {
  const on = await window.curvy.toggleBookmark();
  toast(on ? 'Bookmarked' : 'Bookmark removed');
});
window.curvy.onToggleBookmarksBar(() => handleAction('bmbar'));
window.curvy.onEscape(() => { closePanels(); });
window.curvy.onOpenFile(() => window.curvy.openFileDialog('any'));
window.curvy.onPrint(() => window.curvy.print());

reportChrome();
wireMenu();
