'use strict';
const api = window.curvyPage;
const $ = (s) => document.querySelector(s);

function show(kind, text) {
  const m = $('#msg');
  m.className = 'msg show ' + kind;
  m.textContent = text;
}

async function paint() {
  const st = await api.licenceStatus();
  $('#mid').textContent = st.machine || '—';

  if (!st.required) {
    $('#title').textContent = 'No activation needed';
    $('#lead').textContent = 'This build of Curvy has no publisher key, so it is not locked to anyone. You can close this tab and browse normally.';
    $('#key').style.display = 'none';
    $('#go').style.display = 'none';
    $('#paste').style.display = 'none';
    return;
  }

  if (st.status === 'ok') {
    $('#title').textContent = 'Curvy is activated';
    $('#lead').textContent = st.message;
    $('#go').textContent = 'Replace key';
    const bits = [];
    if (st.member && st.member.name) bits.push('Licensed to <b>' + st.member.name.replace(/[&<>]/g, '') + '</b>');
    if (st.expires) bits.push('valid until <b>' + new Date(st.expires * 1000).toDateString() + '</b>');
    if (st.policy) bits.push('publisher settings version <b>' + st.policy.version + '</b> applied');
    $('#current').innerHTML = bits.join(' &middot; ');
    return;
  }

  if (st.status !== 'none') show('bad', st.message);
}

$('#go').onclick = async () => {
  const key = $('#key').value.trim();
  if (!key) { show('bad', 'Paste your licence key first.'); return; }
  $('#busy').textContent = 'Checking…';
  const r = await api.licenceActivate(key);
  $('#busy').textContent = '';
  if (!r.ok) { show('bad', r.error || 'That key could not be used.'); return; }
  show('good', 'Activated. Opening Curvy…');
  setTimeout(() => api.go('curvy://newtab'), 900);
};

$('#paste').onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) $('#key').value = text.trim();
  } catch (e) { show('bad', 'Curvy could not read the clipboard. Paste with Ctrl+V instead.'); }
};

$('#key').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('#go').click();
});

paint();
