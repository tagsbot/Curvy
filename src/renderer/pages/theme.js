'use strict';
/* Applies the browser theme to an internal page and keeps it in sync. */
(function () {
  const root = document.documentElement;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  function apply(theme) {
    const dark = theme === 'dark' || (theme === 'system' && media.matches);
    root.classList.toggle('light', !dark);
    root.classList.toggle('dark', dark);
  }
  apply('light');
  if (window.curvyPage) {
    window.curvyPage.settings().then((s) => apply((s.settings && s.settings.theme) || 'light')).catch(() => {});
    if (window.curvyPage.onSettings) window.curvyPage.onSettings((s) => apply(s.theme || 'light'));
  }
  media.addEventListener('change', () => {
    if (window.curvyPage) window.curvyPage.settings().then((s) => apply((s.settings && s.settings.theme) || 'light')).catch(() => {});
  });
})();
