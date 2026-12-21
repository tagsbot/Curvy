'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel, fn) => {
  const handler = (event, ...args) => fn(...args);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('curvy', {
  /* tabs */
  newTab: (url, background) => invoke('tab:new', url, background),
  closeTab: (id) => invoke('tab:close', id),
  activateTab: (id) => invoke('tab:activate', id),
  moveTab: (id, index) => invoke('tab:move', id, index),
  reopenTab: () => invoke('tab:reopen'),
  cycleTab: (dir) => invoke('tab:cycle', dir),
  sleepTab: (id) => invoke('tab:sleep', id),
  muteTab: (id) => invoke('tab:mute', id),
  pinTab: (id) => invoke('tab:pin', id),
  duplicateTab: (id) => invoke('tab:duplicate', id),
  toggleDark: () => invoke('tab:dark'),
  toggleReader: () => invoke('tab:reader'),

  /* navigation */
  go: (input) => invoke('nav:go', input),
  licenceStatus: () => invoke('licence:status'),
  updateStatus: () => invoke('update:status'),
  updateCheck: () => invoke('update:check'),
  onUpdate: (fn) => on('curvy:update', fn),
  addonsList: () => invoke('addons:list'),
  addonsInstallFile: () => invoke('addons:install-file'),
  addonsInstallFolder: () => invoke('addons:install-folder'),
  addonsInstallUrl: (url, name) => invoke('addons:install-url', url, name),
  addonsInstallCatalogue: (id) => invoke('addons:install-catalogue', id),
  addonsRefreshCatalogue: () => invoke('addons:refresh-catalogue'),
  addonsToggle: (slug, on) => invoke('addons:toggle', slug, on),
  addonsRemove: (slug) => invoke('addons:remove', slug),
  addonsButtons: () => invoke('addons:buttons'),
  addonsOpenPage: (slug, which) => invoke('addons:open-page', slug, which),
  addonsClosePopup: () => invoke('addons:close-popup'),
  addonsFolder: () => invoke('addons:folder'),

  back: () => invoke('nav:back'),
  forward: () => invoke('nav:forward'),
  reload: (hard) => invoke('nav:reload', hard),
  stop: () => invoke('nav:stop'),
  home: () => invoke('nav:home'),
  zoom: (delta) => invoke('nav:zoom', delta),

  /* chrome */
  setChrome: (metrics) => invoke('ui:chrome', metrics),
  setOverlay: (on) => invoke('ui:overlay', on),
  find: (text, opts) => invoke('ui:find', text, opts),
  findOpen: (open) => invoke('ui:find-open', open),
  devtools: () => invoke('ui:devtools'),
  print: () => invoke('ui:print'),
  screenshot: (full) => invoke('ui:screenshot', full),
  savePage: () => invoke('ui:save-page'),

  /* window */
  minimize: () => invoke('win:minimize'),
  maximize: () => invoke('win:maximize'),
  close: () => invoke('win:close'),
  newWindow: (priv) => invoke('win:new', priv),

  /* data */
  toggleBookmark: () => invoke('bookmark:toggle'),
  bookmarks: () => invoke('bookmark:list'),
  removeBookmark: (key) => invoke('bookmark:remove', key),
  suggest: (q) => invoke('suggest', q),
  topSites: () => invoke('topsites'),
  settings: () => invoke('settings:get'),
  setSettings: (patch) => invoke('settings:set', patch),
  clearData: (what) => invoke('privacy:clear', what),
  downloads: () => invoke('downloads:list'),
  openDownload: (file) => invoke('download:open', file),
  controlDownload: (id, action) => invoke('download:control', id, action),
  showDownload: (file) => invoke('download:show', file),

  /* blocker + vpn */
  adblockStats: () => invoke('adblock:stats'),
  allowSite: (host, allow) => invoke('adblock:toggle-site', host, allow),
  updateFilters: () => invoke('adblock:update'),
  vpnStatus: () => invoke('vpn:status'),
  vpnSet: (mode, cfg) => invoke('vpn:set', mode, cfg),
  vpnIP: () => invoke('vpn:ip'),

  /* video downloader */
  mediaList: () => invoke('media:list'),
  mediaDownload: (item, quality) => invoke('media:download', item, quality),
  mediaHelper: () => invoke('media:helper'),
  mediaUpdateHelper: () => invoke('media:update-helper'),
  mediaCancel: (id) => invoke('media:cancel', id),

  openFileDialog: (kind) => invoke('file:open', kind),
  openPrint: () => invoke('print:open'),
  appInfo: () => invoke('app:info'),
  openExternal: (url) => invoke('app:open-external', url),

  /* events */
  onInit: (fn) => on('curvy:init', fn),
  onState: (fn) => on('curvy:state', fn),
  onToast: (fn) => on('curvy:toast', fn),
  onZoom: (fn) => on('curvy:zoom', fn),
  onFocusAddress: (fn) => on('curvy:focus-address', fn),
  onFindOpen: (fn) => on('curvy:find-open', fn),
  onBookmarkShortcut: (fn) => on('curvy:bookmark', fn),
  onToggleBookmarksBar: (fn) => on('curvy:toggle-bookmarks-bar', fn),
  onEscape: (fn) => on('curvy:escape', fn),
  onDownloads: (fn) => on('curvy:downloads', fn),
  onOpenFile: (fn) => on('curvy:open-file', fn),
  onPrint: (fn) => on('curvy:print', fn),
  onMediaProgress: (fn) => on('curvy:media-progress', fn)
});
