'use strict';

/* ------------------------------------------------------------------
   Electron keeps only ONE listener per webRequest event per session,
   so every module registers through this hub instead of calling
   session.webRequest.* directly.
------------------------------------------------------------------- */

const hubs = new WeakMap();

function hub(ses) {
  let h = hubs.get(ses);
  if (h) return h;

  h = { before: [], headers: [], send: [] };
  hubs.set(ses, h);

  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    for (const fn of h.before) {
      let res;
      try { res = fn(details); } catch (e) { res = null; }
      if (res && (res.cancel || res.redirectURL)) return callback(res);
    }
    callback({});
  });

  ses.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, callback) => {
    let headers = details.requestHeaders;
    for (const fn of h.send) {
      try {
        const res = fn(details, headers);
        if (res && res.requestHeaders) headers = res.requestHeaders;
      } catch (e) { /* keep going */ }
    }
    callback({ requestHeaders: headers });
  });

  ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
    let headers = details.responseHeaders;
    let changed = false;
    for (const fn of h.headers) {
      try {
        const res = fn(details, headers);
        if (res && res.responseHeaders) { headers = res.responseHeaders; changed = true; }
      } catch (e) { /* keep going */ }
    }
    callback(changed ? { responseHeaders: headers } : {});
  });

  return h;
}

const onBeforeRequest = (ses, fn) => hub(ses).before.push(fn);
const onBeforeSendHeaders = (ses, fn) => hub(ses).send.push(fn);
const onHeadersReceived = (ses, fn) => hub(ses).headers.push(fn);

module.exports = { onBeforeRequest, onBeforeSendHeaders, onHeadersReceived };
