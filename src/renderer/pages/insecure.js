'use strict';
const api = window.curvyPage;
const params = new URLSearchParams(location.search);
const target = params.get('url') || '';

let host = target;
try { host = new URL(target).host; } catch (e) { /* show it raw */ }
document.getElementById('host').textContent = host;

document.getElementById('back').onclick = () => history.length > 1 ? history.back() : api.go('curvy://newtab');
document.getElementById('go').onclick = async () => {
  if (!target) return;
  await api.allowHttp(target);
  api.go(target);
};
