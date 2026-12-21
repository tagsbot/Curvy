'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { app, net } = require('electron');
const { PUBLISHER } = require('./config');

/* ------------------------------------------------------------------
   Licensing for members-only distribution.

   How it works, and what it honestly does and does not do:

   Curvy is built with a publisher PUBLIC key inside it. You keep the
   matching private key on your own PC and never ship it. A licence key
   is a short signed token: the member's details plus a signature only
   your private key could have produced. Curvy checks the signature
   with the public key, so activation works with no server, offline,
   and nobody can forge a key without your private key.

   What this does NOT do: stop a determined, technical person from
   patching the check out of their own copy. No client-side licence can
   do that - the whole program is on their machine. Treat this as
   control over who you hand Curvy to and who keeps getting updates,
   not as unbreakable protection.

   If PUBLISHER.key is empty, licensing is switched off entirely and
   Curvy behaves exactly as it did before.
------------------------------------------------------------------- */

const FILE = () => path.join(app.getPath('userData'), 'licence.json');
const POLICY_FILE = () => path.join(app.getPath('userData'), 'policy.json');

let state = {
  key: null,          // the raw licence string
  claims: null,       // { n, id, exp, p, note }
  activatedAt: null,
  machine: null,
  status: 'none',     // none | ok | expired | revoked | invalid | mismatch
  message: ''
};
let policy = null;    // last verified policy, or null

/* ----------------------------- helpers ------------------------------ */
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s), 'base64url');

function publicKeyObject() {
  if (!PUBLISHER.key) return null;
  try {
    return crypto.createPublicKey({
      key: Buffer.from(PUBLISHER.key, 'base64'), format: 'der', type: 'spki'
    });
  } catch (e) {
    console.error('[licence] the publisher key in config.js is not valid:', e.message);
    return null;
  }
}

/* A stable-ish id for this computer. Hashed, so the raw details never
   leave the machine, and never sent anywhere unless a policy URL is
   configured. */
function machineId() {
  const bits = [os.hostname(), os.platform(), os.arch(), os.userInfo().username];
  try {
    const nics = os.networkInterfaces();
    const macs = Object.values(nics).flat()
      .filter((n) => n && !n.internal && n.mac && n.mac !== '00:00:00:00:00:00')
      .map((n) => n.mac).sort();
    if (macs.length) bits.push(macs[0]);
  } catch (e) { /* hostname and user are enough */ }
  return crypto.createHash('sha256').update(bits.join('|')).digest('hex').slice(0, 32);
}

/* ------------------------- verifying a key -------------------------- */
/* Format: CURVY1.<payload base64url>.<signature base64url> */
function parse(keyString) {
  const raw = String(keyString || '').trim().replace(/\s+/g, '');
  const parts = raw.split('.');
  if (parts.length !== 3 || parts[0] !== 'CURVY1') {
    return { ok: false, error: 'That does not look like a Curvy licence key.' };
  }
  const pub = publicKeyObject();
  if (!pub) return { ok: false, error: 'This build has no publisher key, so it cannot check licences.' };

  let payload, sig;
  try { payload = unb64u(parts[1]); sig = unb64u(parts[2]); }
  catch (e) { return { ok: false, error: 'This licence key is damaged.' }; }

  let valid = false;
  try { valid = crypto.verify(null, payload, pub, sig); } catch (e) { valid = false; }
  if (!valid) return { ok: false, error: 'This licence key is not genuine, or it was typed incorrectly.' };

  let claims;
  try { claims = JSON.parse(payload.toString('utf8')); }
  catch (e) { return { ok: false, error: 'This licence key is damaged.' }; }
  return { ok: true, claims, raw };
}

function expiryStatus(claims) {
  if (!claims.exp) return null;                 // no expiry
  if (Date.now() / 1000 > claims.exp) return 'expired';
  return null;
}

/* ------------------------------ storage ----------------------------- */
function load() {
  try {
    const data = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    state = Object.assign(state, data);
  } catch (e) { /* not activated yet */ }
  try { policy = JSON.parse(fs.readFileSync(POLICY_FILE(), 'utf8')); } catch (e) { policy = null; }
}

function save() {
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true });
    fs.writeFileSync(FILE(), JSON.stringify({
      key: state.key, claims: state.claims, activatedAt: state.activatedAt, machine: state.machine
    }, null, 2));
  } catch (e) { console.error('[licence] could not save:', e.message); }
}

/* --------------------------- public API ----------------------------- */
function required() { return !!PUBLISHER.key; }

function evaluate() {
  if (!required()) { state.status = 'ok'; state.message = 'Licensing is not enabled in this build.'; return state; }
  if (!state.key) { state.status = 'none'; state.message = 'Curvy has not been activated on this computer.'; return state; }

  const parsed = parse(state.key);
  if (!parsed.ok) { state.status = 'invalid'; state.message = parsed.error; return state; }
  state.claims = parsed.claims;

  if (state.machine && state.machine !== machineId()) {
    state.status = 'mismatch';
    state.message = 'This licence was activated on a different computer. Ask for a key for this one.';
    return state;
  }
  if (expiryStatus(parsed.claims) === 'expired') {
    state.status = 'expired';
    state.message = 'This licence expired on ' + new Date(parsed.claims.exp * 1000).toDateString() + '.';
    return state;
  }
  if (policy && Array.isArray(policy.revoked) && policy.revoked.includes(parsed.claims.id)) {
    state.status = 'revoked';
    state.message = 'This licence was withdrawn by the publisher.';
    return state;
  }
  state.status = 'ok';
  state.message = 'Activated for ' + (parsed.claims.n || 'a member') + '.';
  return state;
}

function activate(keyString) {
  if (!required()) return { ok: true, note: 'Licensing is not enabled in this build.' };
  const parsed = parse(keyString);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (expiryStatus(parsed.claims) === 'expired') {
    return { ok: false, error: 'This licence expired on ' + new Date(parsed.claims.exp * 1000).toDateString() + '.' };
  }
  state.key = parsed.raw;
  state.claims = parsed.claims;
  state.activatedAt = Date.now();
  state.machine = machineId();
  save();
  evaluate();
  return { ok: state.status === 'ok', status: state.status, error: state.status === 'ok' ? null : state.message, claims: parsed.claims };
}

function deactivate() {
  state = { key: null, claims: null, activatedAt: null, machine: null, status: 'none', message: '' };
  try { fs.unlinkSync(FILE()); } catch (e) {}
  return { ok: true };
}

function status() {
  evaluate();
  return {
    required: required(),
    status: state.status,
    message: state.message,
    member: state.claims ? { name: state.claims.n, id: state.claims.id, note: state.claims.note || '' } : null,
    expires: state.claims && state.claims.exp ? state.claims.exp : null,
    activatedAt: state.activatedAt,
    machine: machineId().slice(0, 8),
    policy: policy ? { version: policy.version, issued: policy.issued, locked: policy.locked || [] } : null
  };
}

/* ------------------------------ policy ------------------------------ */
/* A signed file the publisher hosts. It can force settings, withdraw a
   licence, and name a minimum version. Only fetched when the licence
   itself carries a policy URL, so a build with no policy never phones
   anywhere. */
async function refreshPolicy() {
  if (!required() || !state.claims || !state.claims.p) return { ok: false, error: 'no policy url' };
  const url = String(state.claims.p);
  if (!/^https:\/\//i.test(url)) return { ok: false, error: 'policy url must be https' };
  try {
    const res = await net.fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const body = await res.text();
    const checked = verifyPolicy(body);
    if (!checked.ok) throw new Error(checked.error);
    policy = checked.policy;
    fs.writeFileSync(POLICY_FILE(), JSON.stringify(policy, null, 2));
    return { ok: true, policy };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/* A policy file is { "policy": {...}, "sig": "base64url" } */
function verifyPolicy(text) {
  const pub = publicKeyObject();
  if (!pub) return { ok: false, error: 'no publisher key in this build' };
  let outer;
  try { outer = JSON.parse(text); } catch (e) { return { ok: false, error: 'policy is not valid JSON' }; }
  if (!outer || !outer.policy || !outer.sig) return { ok: false, error: 'policy is missing its signature' };
  const canonical = JSON.stringify(outer.policy);
  let valid = false;
  try { valid = crypto.verify(null, Buffer.from(canonical, 'utf8'), pub, unb64u(outer.sig)); }
  catch (e) { valid = false; }
  if (!valid) return { ok: false, error: 'the policy signature does not match this build' };
  if (policy && outer.policy.version && policy.version && outer.policy.version < policy.version) {
    return { ok: false, error: 'that policy is older than the one already installed' };
  }
  return { ok: true, policy: outer.policy };
}

/* Settings the publisher has fixed. The UI shows these as locked. */
function forcedSettings() {
  if (!policy || !policy.settings) return {};
  const locked = Array.isArray(policy.locked) ? policy.locked : Object.keys(policy.settings);
  const out = {};
  for (const k of locked) if (k in policy.settings) out[k] = policy.settings[k];
  return out;
}

function currentPolicy() { return policy; }

/* ------------------------- publisher tooling ------------------------ */
/* Used only by curvy://admin, on the publisher's own machine. */
function generateKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  };
}

function privateKeyObject(b64) {
  return crypto.createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' });
}

function issueKey(privB64, claims) {
  const priv = privateKeyObject(privB64);
  const payload = Buffer.from(JSON.stringify(claims), 'utf8');
  const sig = crypto.sign(null, payload, priv);
  return 'CURVY1.' + b64u(payload) + '.' + b64u(sig);
}

function signPolicy(privB64, policyObj) {
  const priv = privateKeyObject(privB64);
  const canonical = JSON.stringify(policyObj);
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf8'), priv);
  return JSON.stringify({ policy: policyObj, sig: b64u(sig) }, null, 2);
}

function publicFromPrivate(privB64) {
  const priv = privateKeyObject(privB64);
  return crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }).toString('base64');
}

module.exports = {
  load, required, status, activate, deactivate, evaluate,
  refreshPolicy, verifyPolicy, forcedSettings, currentPolicy, machineId,
  generateKeypair, issueKey, signPolicy, publicFromPrivate, parse
};
