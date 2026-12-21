'use strict';
/* Curvy publisher tools. The private signing key lives in memory for
   the life of this tab and is never written anywhere by this page. */

const api = window.curvyPage;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let PRIV = null;
let members = [];

const toast = (m) => {
  const t = $('#toast');
  t.textContent = m; t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 3000);
};

function unlocked() {
  $('#locked').hidden = true;
  $('#tools').hidden = false;
}

/* --------------------------- signing key --------------------------- */
$('#newkey').onclick = async () => {
  if (PRIV && !confirm('A key is already loaded. Creating a new one makes every key you issued with the old one useless. Continue?')) return;
  const kp = await api.adminKeypair();
  PRIV = kp.privateKey;
  $('#privout').value = kp.privateKey;
  $('#pubout').value = kp.publicKey;
  $('#setup').hidden = false;
  unlocked();
  toast('Key created. Save the private half before you close this tab.');
};

$('#loadkey').onclick = async () => {
  const r = await api.adminLoadText();
  if (r.cancelled) return;
  if (!r.ok) { toast(r.error || 'Could not read that file'); return; }
  const priv = r.text.trim().replace(/\s+/g, '');
  const check = await api.adminPublicFromPrivate(priv);
  if (!check.ok) { toast(check.error); return; }
  PRIV = priv;
  $('#pubout').value = check.publicKey;
  unlocked();
  toast('Signing key loaded.');
};

$('#saveprivate').onclick = async () => {
  const r = await api.adminSaveText('curvy-signing-key.txt', $('#privout').value);
  if (r.ok) toast('Saved to ' + r.path);
};
$('#copypub').onclick = () => { navigator.clipboard.writeText($('#pubout').value); toast('Public key copied'); };
$('#copykey').onclick = () => {
  if (!$('#keyout').value) return;
  navigator.clipboard.writeText($('#keyout').value);
  toast('Licence key copied');
};

/* ---------------------------- issuing ------------------------------ */
function claimsFromForm() {
  const name = $('#m-name').value.trim();
  const id = $('#m-id').value.trim() || ('m-' + String(members.length + 1).padStart(4, '0'));
  if (!name) { toast('Enter the member name'); return null; }
  const claims = { n: name, id };
  const exp = $('#m-exp').value;
  if (exp) claims.exp = Math.floor(new Date(exp + 'T23:59:59').getTime() / 1000);
  const note = $('#m-note').value.trim();
  if (note) claims.note = note;
  const policy = $('#m-policy').value.trim();
  if (policy) {
    if (!/^https:\/\//i.test(policy)) { toast('The policy URL must start with https://'); return null; }
    claims.p = policy;
  }
  return claims;
}

async function issue() {
  if (!PRIV) { toast('Load your signing key first'); return null; }
  const claims = claimsFromForm();
  if (!claims) return null;
  const r = await api.adminIssue(PRIV, claims);
  if (!r.ok) { toast(r.error || 'Could not sign that'); return null; }
  $('#keyout').value = r.key;
  return { claims, key: r.key };
}

$('#issue').onclick = issue;

$('#addmember').onclick = async () => {
  const made = await issue();
  if (!made) return;
  members.push({
    id: made.claims.id, name: made.claims.n, note: made.claims.note || '',
    exp: made.claims.exp || null, issued: Date.now(), key: made.key
  });
  renderMembers();
  $('#m-name').value = ''; $('#m-id').value = ''; $('#m-note').value = '';
  toast('Added to the list');
};

function renderMembers() {
  const box = $('#memberlist');
  if (!members.length) { box.innerHTML = '<div class="empty">No members yet.</div>'; return; }
  box.innerHTML = members.map((m, i) => `
    <div class="mem">
      <div class="grow">
        <div><b>${esc(m.name)}</b> &nbsp;<span class="muted tiny">${esc(m.id)}</span></div>
        <div class="sub2">${m.exp ? 'expires ' + new Date(m.exp * 1000).toDateString() : 'no expiry'}${m.note ? ' &middot; ' + esc(m.note) : ''}</div>
      </div>
      <button class="btn ghost" data-copy="${i}">Copy key</button>
      <button class="btn ghost" data-revoke="${i}">Withdraw</button>
      <button class="btn danger" data-del="${i}">Remove</button>
    </div>`).join('');
  box.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = () => { navigator.clipboard.writeText(members[b.dataset.copy].key); toast('Key copied'); };
  });
  box.querySelectorAll('[data-revoke]').forEach((b) => {
    b.onclick = () => {
      const id = members[b.dataset.revoke].id;
      const box2 = $('#p-revoked');
      const lines = box2.value.split('\n').map((x) => x.trim()).filter(Boolean);
      if (!lines.includes(id)) lines.push(id);
      box2.value = lines.join('\n');
      toast(id + ' added to the withdraw list — sign and upload the policy to apply it');
    };
  });
  box.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = () => {
      if (!confirm('Remove this member from your list? It does not withdraw their access.')) return;
      members.splice(Number(b.dataset.del), 1);
      renderMembers();
    };
  });
}

$('#savemembers').onclick = async () => {
  const r = await api.adminSaveText('curvy-members.json', JSON.stringify(members, null, 2));
  if (r.ok) toast('Saved to ' + r.path);
};
$('#loadmembers').onclick = async () => {
  const r = await api.adminLoadText();
  if (r.cancelled) return;
  if (!r.ok) { toast(r.error || 'Could not read that file'); return; }
  try {
    const list = JSON.parse(r.text);
    if (!Array.isArray(list)) throw new Error('not a list');
    members = list;
    renderMembers();
    toast(members.length + ' members loaded');
  } catch (e) { toast('That file is not a Curvy member list'); }
};

/* --------------------------- batches ------------------------------- */
let batchFile = null;

$('#batch').onclick = async () => {
  if (!PRIV) { toast('Load your signing key first'); return; }
  const count = Math.min(Math.max(Number($('#b-count').value) || 0, 1), 2000);
  const prefix = ($('#b-prefix').value || 'm-').trim();
  const start = Math.max(Number($('#b-start').value) || 1, 1);
  const expVal = $('#b-exp').value;
  const exp = expVal ? Math.floor(new Date(expVal + 'T23:59:59').getTime() / 1000) : null;
  const policy = $('#m-policy').value.trim();
  if (policy && !/^https:\/\//i.test(policy)) { toast('The policy URL must start with https://'); return; }

  const width = String(start + count - 1).length < 4 ? 4 : String(start + count - 1).length;
  const keys = [];
  $('#batchinfo').textContent = 'Signing\u2026';
  for (let i = 0; i < count; i++) {
    const id = prefix + String(start + i).padStart(width, '0');
    const claims = { n: 'Curvy member', id };
    if (exp) claims.exp = exp;
    if (policy) claims.p = policy;
    const r = await api.adminIssue(PRIV, claims);
    if (!r.ok) { toast(r.error || 'Signing failed'); $('#batchinfo').textContent = ''; return; }
    keys.push(exp ? { id, key: r.key, exp } : { id, key: r.key });
  }
  batchFile = JSON.stringify({
    batch: new Date().toISOString().slice(0, 10),
    issued: Math.floor(Date.now() / 1000),
    count: keys.length,
    keys
  }, null, 2);
  $('#batchinfo').textContent = keys.length + ' keys ready \u2014 save the file and upload it to the portal';
  toast(keys.length + ' keys generated');
};

$('#savebatch').onclick = async () => {
  if (!batchFile) { toast('Generate a batch first'); return; }
  const r = await api.adminSaveText('curvy-keys-' + new Date().toISOString().slice(0, 10) + '.json', batchFile);
  if (r.ok) toast('Saved to ' + r.path);
};

/* ----------------------------- policy ------------------------------ */
$('#buildpolicy').onclick = async () => {
  if (!PRIV) { toast('Load your signing key first'); return; }
  const settings = {};
  const locked = [];
  const add = (onId, valId, key, cast) => {
    if (!$(onId).checked) return;
    const raw = $(valId).value;
    settings[key] = cast ? cast(raw) : raw;
    locked.push(key);
  };
  const bool = (v) => v === 'true';
  add('#p-theme-on', '#p-theme', 'theme');
  add('#p-ads-on', '#p-ads', 'blockAds', bool);
  add('#p-ext-on', '#p-ext', 'extensionsEnabled', bool);
  add('#p-https-on', '#p-https', 'httpsOnly', bool);

  const revoked = $('#p-revoked').value.split('\n').map((x) => x.trim()).filter(Boolean);
  const policy = {
    version: Number($('#p-version').value) || 1,
    issued: Math.floor(Date.now() / 1000)
  };
  if (Object.keys(settings).length) { policy.settings = settings; policy.locked = locked; }
  if (revoked.length) policy.revoked = revoked;
  const minver = $('#p-minver').value.trim();
  if (minver) policy.minVersion = minver;

  const r = await api.adminSignPolicy(PRIV, policy);
  if (!r.ok) { toast(r.error || 'Could not sign the policy'); return; }
  $('#policyout').value = r.json;
  toast('Policy signed');
};

$('#savepolicy').onclick = async () => {
  if (!$('#policyout').value) { toast('Sign the policy first'); return; }
  const r = await api.adminSaveText('policy.json', $('#policyout').value);
  if (r.ok) toast('Saved to ' + r.path);
};

renderMembers();
