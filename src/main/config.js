'use strict';
const path = require('path');

/* ------------------------------------------------------------------
   Curvy brand + app-wide configuration.
   Change the values in BRAND to re-skin the whole browser.
------------------------------------------------------------------- */
const BRAND = {
  name: 'Curvy',
  tagline: 'Fast. Private. Yours.',
  // Convezy brand palette
  accent: '#4F46E5',
  accentHover: '#4338CA',
  accentSoft: '#818CF8',
  rail: '#1E1B4B',
  railIcon: '#C7D2FE',
  website: 'https://nisar.me'
};

const PATHS = {
  root: path.join(__dirname, '..', '..'),
  ui: path.join(__dirname, '..', 'renderer', 'ui'),
  pages: path.join(__dirname, '..', 'renderer', 'pages'),
  preload: path.join(__dirname, '..', 'preload'),
  assets: path.join(__dirname, '..', 'assets')
};

const SEARCH_ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search?q=%s' }
};

const DEFAULT_SETTINGS = {
  searchEngine: 'google',
  homepage: 'curvy://newtab',
  startup: 'restore',            // 'newtab' | 'restore' | 'homepage'
  theme: 'light',                // 'light' | 'dark' | 'system'
  showBookmarksBar: true,
  blockAds: true,
  blockTrackers: true,
  blockThirdPartyCookies: true,
  doNotTrack: true,
  clearOnExit: false,
  httpsOnly: true,
  tabSleep: true,
  tabSleepMinutes: 20,
  askBeforeDownload: false,
  videoDownloader: true,
  pdfViewer: true,
  docEditor: true,
  extensionsEnabled: true,
  ytdlpEnabled: true,
  adblockAllowlist: [],
  customFilterUrl: 'https://easylist.to/easylist/easylist.txt'
};

/* ------------------------------------------------------------------
   Publisher identity for members-only builds.

   Leave `key` empty and Curvy behaves exactly as a normal browser:
   no activation screen, no licence checks, no policy fetching.

   To switch licensing on: open curvy://admin, generate a publisher
   keypair, keep the private key file on your own PC, and paste the
   PUBLIC key below. Then rebuild. Only keys signed with your private
   key will activate that build.
------------------------------------------------------------------- */
const PUBLISHER = {
  name: '',
  key: ''          // base64 Ed25519 public key (SPKI DER)
};

const INTERNAL_PAGES = ['newtab', 'history', 'bookmarks', 'downloads', 'settings', 'about', 'pdf', 'sheet', 'doc', 'print', 'addons', 'insecure', 'activate', 'admin'];

module.exports = { BRAND, PATHS, SEARCH_ENGINES, DEFAULT_SETTINGS, INTERNAL_PAGES, PUBLISHER };
