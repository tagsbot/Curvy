'use strict';
(async () => {
  const i = await window.curvyPage.appInfo();
  document.getElementById('tag').textContent = i.tagline;
  document.getElementById('ver').textContent =
    'Version ' + i.version + '  ·  Chromium ' + i.chrome + '  ·  Electron ' + i.electron + '  ·  Node ' + i.node;
})();
