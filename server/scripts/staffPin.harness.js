// Staff PIN gate harness (2026-12-22). No DB needed: in-memory fake
// User/AdminLog/Notification models are injected into the require cache
// before the real middleware + routes load, then the real Express app
// is exercised over HTTP. Run:
//   JWT_SECRET=harness-only node server/scripts/staffPin.harness.js
// Covers: no-PIN behaviour (admin bootstrap vs moderator ask-admin),
// admin sets moderator PIN, wrong-PIN counting + 5-attempt/15-min lock,
// correct unlock, staff API blocked without unlock / allowed with it,
// permission-hidden preserved, moderator cannot set/reset others,
// self-change needs old PIN, admin reset invalidates old PIN + old
// unlock, unlock bound to the login token, lock/logout revocation,
// PIN hash never exposed, normal user unaffected.
'use strict';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only-secret';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

// ── In-memory fake models ────────────────────────────────────────────
const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
function getPath(obj, p) {
  return p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, p, v) {
  const parts = p.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {};
    o = o[parts[i]];
  }
  o[parts[parts.length - 1]] = v;
}
function matches(doc, filter) {
  for (const [k, cond] of Object.entries(filter || {})) {
    const val = getPath(doc, k);
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      if ('$in' in cond && !cond.$in.includes(val)) return false;
      if ('$exists' in cond && (val !== undefined) !== cond.$exists) return false;
      if ('$ne' in cond && val === cond.$ne) return false;
    } else if (val !== cond) return false;
  }
  return true;
}
function thenable(value) {
  const p = () => Promise.resolve(clone(value));
  return {
    lean: p,
    select: () => ({ lean: p, then: (r, j) => p().then(r, j) }),
    sort: () => ({ lean: p }),
    then: (r, j) => p().then(r, j),
    catch: (rej) => p().catch(rej),
  };
}
const users = [
  { id: 'admin1', username: 'admin', name: 'Admin', role: 'admin', tokenVersion: 0, modToolPermissions: [], permissions: [] },
  { id: 'mod1', username: 'modone', name: 'Mod One', role: 'moderator', tokenVersion: 0, modToolPermissions: ['mod-queue'], permissions: [] },
  { id: 'mod2', username: 'modtwo', name: 'Mod Two', role: 'moderator', tokenVersion: 0, modToolPermissions: [], permissions: [] },
  { id: 'user1', username: 'member', name: 'Member', role: 'user', tokenVersion: 0, modToolPermissions: [], permissions: [] },
];
const FakeUser = {
  findOne(filter) {
    return thenable(users.find((d) => matches(d, filter)) || null);
  },
  find(filter) {
    return thenable(users.filter((d) => matches(d, filter)));
  },
  findOneAndUpdate(filter, update) {
    const doc = users.find((d) => matches(d, filter));
    if (!doc) return thenable(null);
    for (const [k, v] of Object.entries(update.$set || {})) setPath(doc, k, v);
    for (const [k, v] of Object.entries(update.$inc || {})) {
      setPath(doc, k, (Number(getPath(doc, k)) || 0) + v);
    }
    return thenable(doc);
  },
};
const FakeAdminLog = { create: async () => ({}) };
const FakeNotification = { findOneAndUpdate: async () => ({}) };
// Staff PIN notify (utils/staffPinNotify.js) writes a Chatgirl inbox
// message + conversation row on set/reset/change — faked here so this
// harness never touches a real DB; behaviour is covered by
// staffPinNotify.harness.js.
const FakeMessage = { findOneAndUpdate: async () => ({}) };
const FakeConversation = { findOneAndUpdate: async () => ({}) };

const modelPath = (name) => path.join(__dirname, '..', 'models', `${name}.js`);
for (const [name, fake] of [['User', FakeUser], ['AdminLog', FakeAdminLog], ['Notification', FakeNotification], ['Message', FakeMessage], ['Conversation', FakeConversation]]) {
  const m = new Module(modelPath(name));
  m.filename = modelPath(name);
  m.loaded = true;
  m.exports = fake;
  require.cache[modelPath(name)] = m;
}

// ── Real app wiring (same guards the tool routes use) ────────────────
const express = require('express');
const jwt = require('jsonwebtoken');
const { generateToken, authenticateToken, JWT_SECRET } = require('../middleware/auth');
const { requireAdmin, requireModTool } = require('../middleware/admin');
const staffPinRouter = require('../routes/staffPin');
const { revokeStaffPinUnlock } = require('../utils/staffPin');

const app = express();
app.use(express.json());
app.use('/api/staff-pin', staffPinRouter);
app.get('/api/tool/admin-only', authenticateToken, requireAdmin, (req, res) => res.json({ ok: true }));
app.get('/api/tool/mod-queue', authenticateToken, requireModTool('mod-queue'), (req, res) => res.json({ ok: true }));
app.get('/api/normal', authenticateToken, (req, res) => res.json({ ok: true }));

let passed = 0;
function check(name, cond, extra) {
  assert(cond, `${name}${extra ? ` — ${JSON.stringify(extra)}` : ''}`);
  passed += 1;
  console.log(`  ok ${passed}. ${name}`);
}

async function main() {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const tokenFor = (id) => generateToken(users.find((u) => u.id === id));
  const adminTok = tokenFor('admin1');
  const modTok = tokenFor('mod1');
  const mod2Tok = tokenFor('mod2');
  const userTok = tokenFor('user1');

  async function call(method, p, { token, unlock, body } = {}) {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(unlock ? { 'X-Staff-Pin-Unlock': unlock } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch { /* keep {} */ }
    return { status: res.status, json, text };
  }

  try {
    console.log('— normal user unaffected / no staff access');
    let r = await call('GET', '/normal', { token: userTok });
    check('normal user API works without PIN', r.status === 200, r);
    r = await call('GET', '/staff-pin/status', { token: userTok });
    check('normal user PIN status 403', r.status === 403, r);
    r = await call('POST', '/staff-pin/verify', { token: userTok, body: { pin: '1234' } });
    check('normal user verify 403', r.status === 403, r);
    r = await call('GET', '/tool/admin-only', { token: userTok });
    check('normal user admin tool 403 (role, not PIN)', r.status === 403 && !r.json.code, r);

    console.log('— no PIN set yet');
    r = await call('GET', '/staff-pin/status', { token: adminTok });
    check('admin status: no PIN, can bootstrap, locked out of tools',
      r.status === 200 && r.json.hasPin === false && r.json.canBootstrap === true && r.json.unlocked === false, r);
    r = await call('GET', '/tool/admin-only', { token: adminTok });
    check('admin tool without PIN set 403 STAFF_PIN_NOT_SET',
      r.status === 403 && r.json.code === 'STAFF_PIN_NOT_SET', r);
    r = await call('GET', '/staff-pin/status', { token: modTok });
    check('moderator status: no PIN, cannot bootstrap',
      r.status === 200 && r.json.hasPin === false && r.json.canBootstrap === false, r);
    r = await call('POST', '/staff-pin/bootstrap', { token: modTok, body: { pin: '1357' } });
    check('moderator cannot bootstrap own PIN', r.status === 403, r);
    r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '1357' } });
    check('moderator verify with no PIN set 403 NOT_SET',
      r.status === 403 && r.json.code === 'STAFF_PIN_NOT_SET', r);
    r = await call('GET', '/tool/mod-queue', { token: mod2Tok });
    check('permission-hidden: mod without tool gets tool 403, no PIN state leaked',
      r.status === 403 && r.json.error === 'This tool has not been assigned to you.' && !r.json.code, r);

    console.log('— admin bootstrap');
    r = await call('POST', '/staff-pin/bootstrap', { token: adminTok, body: { pin: '12' } });
    check('bootstrap rejects short PIN', r.status === 400, r);
    r = await call('POST', '/staff-pin/bootstrap', { token: adminTok, body: { pin: 'abcd' } });
    check('bootstrap rejects non-digit PIN', r.status === 400, r);
    r = await call('POST', '/staff-pin/bootstrap', { token: adminTok, body: { pin: '246810' } });
    check('admin bootstrap sets first PIN + unlocks', r.status === 200 && !!r.json.unlockToken, r);
    const adminUnlock = r.json.unlockToken;
    check('bootstrap response exposes no hash/PIN material',
      !r.text.includes('staffPin') && !r.text.includes('$2') && !r.text.includes('246810'), r.text);
    r = await call('GET', '/tool/admin-only', { token: adminTok });
    check('admin tool without unlock header 403 STAFF_PIN_REQUIRED',
      r.status === 403 && r.json.code === 'STAFF_PIN_REQUIRED', r);
    r = await call('GET', '/tool/admin-only', { token: adminTok, unlock: adminUnlock });
    check('admin tool with unlock 200', r.status === 200, r);
    r = await call('POST', '/staff-pin/bootstrap', { token: adminTok, body: { pin: '9999' } });
    check('bootstrap refused once PIN exists (409)', r.status === 409, r);
    const storedAdmin = users.find((u) => u.id === 'admin1');
    check('stored PIN is a bcrypt hash, never the raw PIN',
      /^\$2[aby]\$/.test(storedAdmin.staffPin.hash) && storedAdmin.staffPin.hash !== '246810');

    console.log('— admin sets moderator PIN (needs admin unlock)');
    r = await call('POST', '/staff-pin/staff/mod1', { token: adminTok, body: { pin: '1357' } });
    check('admin set mod PIN without own unlock 403', r.status === 403 && r.json.code === 'STAFF_PIN_REQUIRED', r);
    r = await call('POST', '/staff-pin/staff/user1', { token: adminTok, unlock: adminUnlock, body: { pin: '1357' } });
    check('admin cannot set PIN for a normal user', r.status === 400, r);
    r = await call('POST', '/staff-pin/staff/nope', { token: adminTok, unlock: adminUnlock, body: { pin: '1357' } });
    check('admin set PIN for missing user 404', r.status === 404, r);
    r = await call('POST', '/staff-pin/staff/mod1', { token: adminTok, unlock: adminUnlock, body: { pin: '1357' } });
    check('admin sets moderator initial PIN', r.status === 200 && r.json.reset === false, r);
    r = await call('GET', '/staff-pin/staff', { token: adminTok, unlock: adminUnlock });
    check('staff list shows hasPin state, no hash',
      r.status === 200 && r.json.staff.find((s) => s.id === 'mod1').hasPin === true
      && !r.text.includes('staffPin') && !r.text.includes('$2') && !r.text.includes('1357'), r.text);
    r = await call('GET', '/staff-pin/staff', { token: modTok });
    check('moderator cannot list staff PINs', r.status === 403, r);

    console.log('— moderator unlock: wrong counting, then correct');
    r = await call('GET', '/tool/mod-queue', { token: modTok });
    check('mod tool without unlock 403', r.status === 403 && r.json.code === 'STAFF_PIN_REQUIRED', r);
    for (let i = 1; i <= 4; i++) {
      r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '0000' } });
      check(`wrong PIN ${i} → 401, attemptsLeft ${5 - i}`,
        r.status === 401 && r.json.attemptsLeft === 5 - i, r);
    }
    r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '1357' } });
    check('correct PIN unlocks (counter reset)', r.status === 200 && !!r.json.unlockToken, r);
    let modUnlock = r.json.unlockToken;
    r = await call('GET', '/tool/mod-queue', { token: modTok, unlock: modUnlock });
    check('mod tool with unlock 200', r.status === 200, r);
    r = await call('POST', '/staff-pin/staff/mod2', { token: modTok, unlock: modUnlock, body: { pin: '7777' } });
    check('moderator cannot set/reset another staff PIN', r.status === 403, r);

    console.log('— explicit lock revokes unlock server-side');
    r = await call('POST', '/staff-pin/lock', { token: modTok, unlock: modUnlock, body: {} });
    check('lock endpoint ok', r.status === 200, r);
    r = await call('GET', '/tool/mod-queue', { token: modTok, unlock: modUnlock });
    check('old unlock token dead after lock', r.status === 403 && r.json.code === 'STAFF_PIN_REQUIRED', r);

    console.log('— 5 wrong attempts lock for 15 minutes');
    for (let i = 1; i <= 4; i++) {
      r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '0000' } });
      check(`lockout wrong PIN ${i} → 401`, r.status === 401, r);
    }
    r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '0000' } });
    check('5th wrong PIN locks', r.status === 403 && r.json.code === 'STAFF_PIN_LOCKED' && r.json.lockUntil > Date.now(), r);
    r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '1357' } });
    check('correct PIN refused while locked', r.status === 403 && r.json.code === 'STAFF_PIN_LOCKED', r);
    r = await call('GET', '/staff-pin/status', { token: modTok });
    check('status reports locked', r.json.locked === true && r.json.lockUntil > Date.now(), r);

    console.log('— admin reset clears lock + invalidates old PIN');
    r = await call('POST', '/staff-pin/staff/mod1', { token: adminTok, unlock: adminUnlock, body: { pin: '8642' } });
    check('admin resets forgotten PIN', r.status === 200 && r.json.reset === true, r);
    r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '1357' } });
    check('old PIN no longer works after reset', r.status === 401, r);
    r = await call('POST', '/staff-pin/verify', { token: modTok, body: { pin: '8642' } });
    check('new PIN works, lock cleared', r.status === 200 && !!r.json.unlockToken, r);
    modUnlock = r.json.unlockToken;

    console.log('— self change requires old PIN');
    r = await call('POST', '/staff-pin/change', { token: modTok, body: { oldPin: '8642', newPin: '8642' } });
    check('change to same PIN rejected', r.status === 400, r);
    r = await call('POST', '/staff-pin/change', { token: modTok, body: { oldPin: '1111', newPin: '9753' } });
    check('change with wrong old PIN 401 (counts toward lockout)', r.status === 401 && r.json.attemptsLeft === 4, r);
    r = await call('POST', '/staff-pin/change', { token: modTok, body: { oldPin: '8642', newPin: '9753' } });
    check('change with correct old PIN ok + fresh unlock', r.status === 200 && !!r.json.unlockToken, r);
    const modUnlock2 = r.json.unlockToken;
    r = await call('GET', '/tool/mod-queue', { token: modTok, unlock: modUnlock });
    check('pre-change unlock token invalidated', r.status === 403, r);
    r = await call('GET', '/tool/mod-queue', { token: modTok, unlock: modUnlock2 });
    check('post-change unlock token works', r.status === 200, r);
    modUnlock = modUnlock2;

    console.log('— unlock binding: login token, expiry, logout revocation');
    const reloginTok = jwt.sign(
      { id: 'mod1', role: 'moderator', user_role: 'moderator', tv: 0, jti: 'fresh-login' },
      JWT_SECRET, { expiresIn: '1h' }
    );
    r = await call('GET', '/tool/mod-queue', { token: reloginTok, unlock: modUnlock });
    check('unlock minted under old login rejected after re-login', r.status === 403, r);
    const expiredUnlock = jwt.sign(
      { id: 'mod1', purpose: 'staff-pin-unlock', pv: 999, tv: 0, ah: 'x' },
      JWT_SECRET, { expiresIn: -10 }
    );
    r = await call('GET', '/tool/mod-queue', { token: modTok, unlock: expiredUnlock });
    check('expired unlock rejected', r.status === 403 && r.json.code === 'STAFF_PIN_REQUIRED', r);
    await revokeStaffPinUnlock('mod1'); // what POST /auth/logout does
    r = await call('GET', '/tool/mod-queue', { token: modTok, unlock: modUnlock });
    check('logout revocation kills unlock token', r.status === 403, r);
    r = await call('GET', '/normal', { token: modTok });
    check('normal API still works for staff without PIN unlock', r.status === 200, r);

    console.log('— serializer strip lists include staffPin');
    for (const f of ['routes/auth.js', 'routes/users.js', 'routes/missions.js', 'routes/twoFactor.js']) {
      const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
      check(`${f} strips staffPin from user payloads`, src.includes("'staffPin'"));
    }

    console.log(`\nSTAFF PIN HARNESS: ${passed}/${passed} passed`);
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error('HARNESS FAILED:', err.message);
  process.exit(1);
});
