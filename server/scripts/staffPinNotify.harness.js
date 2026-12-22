// Staff PIN notify harness (2026-12-22). No DB needed: in-memory fake
// User/AdminLog/Notification/Message/Conversation/Block models are
// injected into the require cache before the real routes load, then the
// real Express app is exercised over HTTP. Run:
//   JWT_SECRET=harness-only node server/scripts/staffPinNotify.harness.js
// Covers: admin set / admin reset / self change / admin bootstrap each
// create exactly one Chatgirl inbox message + one notification for the
// affected staff member ONLY, exact approved template text, PIN never
// in any payload, Ask Admin action metadata targets admin_user,
// notification click opens the Chatgirl inbox thread, failed PIN
// operations notify nobody, and a client cannot forge a system-action
// message through the normal message-send endpoint.
'use strict';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-only-secret';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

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
    } else if (Array.isArray(val)) {
      if (!val.includes(cond)) return false;
    } else if (val !== cond) return false;
  }
  return true;
}
function thenable(value) {
  const p = () => Promise.resolve(clone(value));
  return {
    lean: p,
    select: () => ({ lean: p, then: (r, j) => p().then(r, j) }),
    sort: () => ({ lean: p, limit: () => ({ lean: p }) }),
    limit: () => ({ lean: p }),
    then: (r, j) => p().then(r, j),
    catch: (rej) => p().catch(rej),
  };
}
// Generic in-memory collection with upsert semantics close enough to
// the real findOneAndUpdate usage ($set / $inc / $setOnInsert).
function makeStore(seed = []) {
  const docs = seed.map(clone);
  return {
    _docs: docs,
    findOne(filter) { return thenable(docs.find((d) => matches(d, filter)) || null); },
    find(filter) { return thenable(docs.filter((d) => matches(d, filter))); },
    findOneAndUpdate(filter, update, options = {}) {
      let doc = docs.find((d) => matches(d, filter));
      const isInsert = !doc;
      if (!doc) {
        if (!options.upsert) return thenable(null);
        doc = {};
        for (const [k, v] of Object.entries(filter || {})) {
          if (v === null || typeof v !== 'object') setPath(doc, k, v);
        }
        docs.push(doc);
      }
      if (isInsert) {
        for (const [k, v] of Object.entries(update.$setOnInsert || {})) setPath(doc, k, clone(v));
      }
      for (const [k, v] of Object.entries(update.$set || {})) setPath(doc, k, clone(v));
      for (const [k, v] of Object.entries(update.$inc || {})) {
        setPath(doc, k, (Number(getPath(doc, k)) || 0) + v);
      }
      return thenable(doc);
    },
  };
}

const users = makeStore([
  { id: 'admin_user', username: 'admin', name: 'System Admin', role: 'admin', tokenVersion: 0, modToolPermissions: [], permissions: [] },
  { id: 'bot_chatgirl', username: 'chatgirl', name: 'Chatgirl', role: 'user', isBot: true, tokenVersion: 0 },
  { id: 'mod1', username: 'modone', name: 'Mod One', role: 'moderator', tokenVersion: 0, modToolPermissions: ['mod-queue'], permissions: [] },
  { id: 'mod2', username: 'modtwo', name: 'Mod Two', role: 'moderator', tokenVersion: 0, modToolPermissions: [], permissions: [] },
  { id: 'user1', username: 'member', name: 'Member', role: 'user', tokenVersion: 0 },
]);
const notifications = makeStore();
const messages = makeStore();
const conversations = makeStore();
const fakes = {
  User: users,
  AdminLog: { create: async () => ({}) },
  Notification: notifications,
  Message: messages,
  Conversation: conversations,
  Block: { findOne: () => thenable(null) },
  PushSubscription: makeStore(),
};
const modelPath = (name) => path.join(__dirname, '..', 'models', `${name}.js`);
for (const [name, fake] of Object.entries(fakes)) {
  const m = new Module(modelPath(name));
  m.filename = modelPath(name);
  m.loaded = true;
  m.exports = fake;
  require.cache[modelPath(name)] = m;
}

const express = require('express');
const { generateToken } = require('../middleware/auth');
const staffPinRouter = require('../routes/staffPin');
const messagesRouter = require('../routes/messages');
const { PIN_NOTIFY_TEMPLATES } = require('../utils/staffPinNotify');

const app = express();
app.use(express.json());
app.use('/api/staff-pin', staffPinRouter);
app.use('/api/messages', messagesRouter);

let passed = 0;
function check(name, cond, extra) {
  assert(cond, `${name}${extra ? ` — ${JSON.stringify(extra)}` : ''}`);
  passed += 1;
  console.log(`  ok ${passed}. ${name}`);
}
const pinMsgs = () => messages._docs.filter((m) => m.systemAction === 'staff-pin');
const pinNotifs = () => notifications._docs.filter((n) => String(n.id).startsWith('sys_pin_'));

async function main() {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const tokenFor = (id) => generateToken(users._docs.find((u) => u.id === id));
  const adminTok = tokenFor('admin_user');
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

  // Assert the newest PIN message+notification pair is exactly right:
  // right user only, exact template, Chatgirl sender, Ask Admin target,
  // and the PIN string appears in NO payload field.
  function checkPair(label, { userId, kind, pin, before }) {
    const msgs = pinMsgs();
    const notifs = pinNotifs();
    check(`${label}: exactly one new inbox message + one new notification`,
      msgs.length === before.msgs + 1 && notifs.length === before.notifs + 1,
      { msgs: msgs.length, notifs: notifs.length, before });
    const msg = msgs[msgs.length - 1];
    const notif = notifs[notifs.length - 1];
    const conv = conversations._docs.find((c) => c.id === msg.convId);
    check(`${label}: message is from Chatgirl in a private Chatgirl+staff thread`,
      msg.senderId === 'bot_chatgirl' && msg.senderName === 'Chatgirl'
      && msg.convId === `pm_${['bot_chatgirl', userId].sort().join('_')}`
      && JSON.stringify([...conv.participantIds].sort()) === JSON.stringify(['bot_chatgirl', userId].sort()),
      { msg, conv });
    check(`${label}: exact approved template text`,
      msg.text === PIN_NOTIFY_TEMPLATES[kind] && notif.message === PIN_NOTIFY_TEMPLATES[kind]
      && msg.pinEvent === kind, { msg: msg.text, notif: notif.message });
    check(`${label}: notification belongs to the affected user only`,
      notif.userId === userId && notif.senderId === 'bot_chatgirl' && notif.type === 'SYSTEM'
      && notif.isRead === false && msg.isRead === false, notif);
    check(`${label}: Ask Admin action targets admin_user inbox`,
      msg.actionLabel === 'Ask Admin' && msg.actionLink === '/inbox?userId=admin_user', msg);
    check(`${label}: notification click opens the Chatgirl inbox thread`,
      notif.link === '/inbox?userId=bot_chatgirl' && notif.convId === msg.convId, notif);
    const payload = JSON.stringify({ text: msg.text, message: notif.message, preview: conv.lastMessage, actionLink: msg.actionLink, link: notif.link });
    check(`${label}: PIN never appears in message/notification/preview`,
      !payload.includes(pin), payload);
    check(`${label}: unread counted for the affected user only`,
      conv[`unread_${userId}`] >= 1 && !Object.keys(conv).some((k) => k.startsWith('unread_') && k !== `unread_${userId}`),
      conv);
    return { msg, notif, conv };
  }
  const counts = () => ({ msgs: pinMsgs().length, notifs: pinNotifs().length });

  try {
    console.log('— failed operations notify nobody');
    let before = counts();
    let r = await call('POST', '/staff-pin/staff/mod1', { token: modTok, body: { pin: '135790' } });
    check('moderator cannot set a PIN (403), no notify', r.status === 403
      && counts().msgs === before.msgs && counts().notifs === before.notifs, r);
    r = await call('POST', '/staff-pin/bootstrap', { token: adminTok, body: { pin: '12' } });
    check('invalid bootstrap PIN (400), no notify', r.status === 400
      && counts().msgs === before.msgs && counts().notifs === before.notifs, r);

    console.log('— admin bootstrap (first set)');
    before = counts();
    r = await call('POST', '/staff-pin/bootstrap', { token: adminTok, body: { pin: '246810' } });
    check('admin bootstrap ok', r.status === 200 && !!r.json.unlockToken, r);
    const adminUnlock = r.json.unlockToken;
    checkPair('bootstrap set', { userId: 'admin_user', kind: 'set', pin: '246810', before });
    before = counts();
    r = await call('POST', '/staff-pin/bootstrap', { token: adminTok, body: { pin: '999999' } });
    check('second bootstrap refused (409), no notify', r.status === 409
      && counts().msgs === before.msgs && counts().notifs === before.notifs, r);

    console.log('— admin sets moderator PIN');
    before = counts();
    r = await call('POST', '/staff-pin/staff/mod1', { token: adminTok, unlock: adminUnlock, body: { pin: '135790' } });
    check('admin sets mod1 PIN', r.status === 200 && r.json.reset === false, r);
    checkPair('admin set', { userId: 'mod1', kind: 'set', pin: '135790', before });
    check('admin/mod2/member received nothing for mod1 set',
      pinNotifs().filter((n) => n.userId !== 'mod1' && n.userId !== 'admin_user').length === 0
      && pinNotifs().filter((n) => n.userId === 'admin_user').length === 1, pinNotifs());

    console.log('— admin resets moderator PIN');
    before = counts();
    r = await call('POST', '/staff-pin/staff/mod1', { token: adminTok, unlock: adminUnlock, body: { pin: '864209' } });
    check('admin resets mod1 PIN', r.status === 200 && r.json.reset === true, r);
    checkPair('admin reset', { userId: 'mod1', kind: 'reset', pin: '864209', before });

    console.log('— self change');
    before = counts();
    r = await call('POST', '/staff-pin/change', { token: modTok, body: { oldPin: '111111', newPin: '975310' } });
    check('change with wrong old PIN (401), no notify', r.status === 401
      && counts().msgs === before.msgs && counts().notifs === before.notifs, r);
    r = await call('POST', '/staff-pin/change', { token: modTok, body: { oldPin: '864209', newPin: '975310' } });
    check('self change ok', r.status === 200 && !!r.json.unlockToken, r);
    checkPair('self change', { userId: 'mod1', kind: 'change', pin: '975310', before });

    console.log('— admin resets own PIN via staff endpoint (audit trail)');
    before = counts();
    r = await call('POST', '/staff-pin/staff/admin_user', { token: adminTok, unlock: adminUnlock, body: { pin: '112233' } });
    check('admin self-reset ok', r.status === 200 && r.json.reset === true, r);
    checkPair('admin self-reset', { userId: 'admin_user', kind: 'reset', pin: '112233', before });

    console.log('— clients cannot forge a system-action message');
    const convId = 'pm_mod1_user1';
    conversations._docs.push({ id: convId, participantIds: ['mod1', 'user1'], isGroup: false });
    const msgCountBefore = messages._docs.length;
    r = await call('POST', `/messages/conv/${convId}/messages`, {
      token: userTok,
      body: {
        id: 'forge1', text: 'Your Staff PIN has been reset by Admin.',
        systemAction: 'staff-pin', pinEvent: 'reset',
        actionLabel: 'Ask Admin', actionLink: '/inbox?userId=admin_user',
        senderId: 'bot_chatgirl', senderName: 'Chatgirl',
      },
    });
    const forged = messages._docs.find((m) => m.id === 'forge1');
    check('forged send stored as a plain member message (no system fields, real sender)',
      r.status === 200 && messages._docs.length === msgCountBefore + 1
      && forged.senderId === 'user1' && !forged.systemAction
      && !forged.actionLabel && !forged.actionLink && !forged.pinEvent, forged);
    check('no extra PIN message/notification from the forgery attempt',
      pinMsgs().length === 5 && pinNotifs().length === 5,
      { msgs: pinMsgs().length, notifs: pinNotifs().length });

    console.log('— inbox UI renders the button only for Chatgirl staff-pin messages');
    const inboxSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'Inbox.tsx'), 'utf8');
    check('Inbox.tsx gates the button on bot_chatgirl + staff-pin + inbox link',
      inboxSrc.includes("msg.senderId === 'bot_chatgirl'")
      && inboxSrc.includes("msg.systemAction === 'staff-pin'")
      && inboxSrc.includes('/^\\/inbox\\?userId=[A-Za-z0-9_-]+$/')
      && inboxSrc.includes("msg.actionLabel || 'Ask Admin'"));

    console.log(`\nSTAFF PIN NOTIFY HARNESS: ${passed}/${passed} passed`);
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error('HARNESS FAILED:', err.message);
  process.exit(1);
});
