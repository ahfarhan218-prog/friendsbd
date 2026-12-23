// Requests + BB Editor harness. No DB needed: in-memory fake
// User/Notification/BlogPost models are injected into the require
// cache before the real routes load, then the real Express app is
// exercised over HTTP. Run: node server/scripts/requestsBb.harness.js
// Covers: Requests list requires auth and returns real pending
// requests; accept creates the mutual follow server-side and marks
// the request handled; reject dismisses without a follow-back;
// another member (admin included) cannot respond to someone else's
// request; handled requests answer 409. BB Editor: a normal member
// publish is saved and live; a non-admin announcement is saved as
// pending (author sees the pending status, other members cannot see
// it, the author cannot self-approve); an admin with Staff PIN
// unlock can approve (publishes) or reject (kept, marked rejected);
// a member cannot review. Frontend static checks pin the auth header
// and the no-silent-loss messages.
'use strict';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-secret';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
function matches(doc, filter) {
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k === '$or') { if (!cond.some((f) => matches(doc, f))) return false; continue; }
    const val = doc[k];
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
  const chain = {
    lean: p,
    sort: () => chain,
    limit: () => chain,
    then: (r, j) => p().then(r, j),
    catch: (rej) => p().catch(rej),
  };
  return chain;
}
function makeStore(seed = []) {
  const docs = seed.map(clone);
  return {
    _docs: docs,
    findOne(filter) { return thenable(docs.find((d) => matches(d, filter)) || null); },
    find(filter) { return thenable(docs.filter((d) => matches(d, filter))); },
    findOneAndUpdate(filter, update, options = {}) {
      let doc = docs.find((d) => matches(d, filter));
      if (!doc) {
        if (!options.upsert) return thenable(null);
        doc = {};
        for (const [k, v] of Object.entries(filter || {})) {
          if (v === null || typeof v !== 'object') doc[k] = v;
        }
        docs.push(doc);
      }
      for (const [k, v] of Object.entries(update.$set || {})) doc[k] = clone(v);
      for (const [k, v] of Object.entries(update.$inc || {})) doc[k] = (Number(doc[k]) || 0) + v;
      for (const [k, v] of Object.entries(update.$addToSet || {})) {
        if (!Array.isArray(doc[k])) doc[k] = [];
        if (!doc[k].includes(v)) doc[k].push(v);
      }
      for (const [k, v] of Object.entries(update.$pull || {})) {
        if (Array.isArray(doc[k])) doc[k] = doc[k].filter((x) => x !== v);
      }
      return thenable(doc);
    },
    findOneAndDelete(filter) {
      const i = docs.findIndex((d) => matches(d, filter));
      return thenable(i >= 0 ? docs.splice(i, 1)[0] : null);
    },
  };
}

const users = makeStore([
  { id: 'member1', username: 'member1', name: 'Member One', role: 'user', tokenVersion: 0, following: [], followers: ['sender1'] },
  { id: 'sender1', username: 'sender1', name: 'Sender One', role: 'user', tokenVersion: 0, following: ['member1'], followers: [] },
  { id: 'sender2', username: 'sender2', name: 'Sender Two', role: 'user', tokenVersion: 0, following: ['member1'], followers: [] },
  { id: 'other1', username: 'other1', name: 'Other One', role: 'user', tokenVersion: 0, following: [], followers: [] },
  { id: 'admin1', username: 'admin1', name: 'Admin One', role: 'admin', tokenVersion: 0, following: [], followers: [], staffPin: { hash: 'set', version: 1 } },
]);
const notifications = makeStore([
  { id: 'req1', userId: 'member1', senderId: 'sender1', senderName: 'Sender One', type: 'FRIEND_REQ', message: 'started following you.', timestamp: 3, isRead: false },
  { id: 'req2', userId: 'member1', senderId: 'sender2', senderName: 'Sender Two', type: 'FRIEND_REQ', message: 'started following you.', timestamp: 2, isRead: false },
  { id: 'like1', userId: 'member1', senderId: 'sender1', senderName: 'Sender One', type: 'LIKE', message: 'liked your shout.', timestamp: 1, isRead: false },
]);
const blogPosts = makeStore([]);
const fakes = { User: users, Notification: notifications, BlogPost: blogPosts };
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
const { issueUnlockToken } = require('../utils/staffPin');
const app = express();
app.use(express.json());
app.use('/api/notifications', require('../routes/notifications'));
app.use('/api/blog', require('../routes/blog'));

let passed = 0;
function check(name, cond, extra) {
  assert(cond, `${name}${extra ? ` — ${JSON.stringify(extra)}` : ''}`);
  passed += 1;
  console.log(`  ok ${passed}. ${name}`);
}

async function main() {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const tok = (id) => generateToken(users._docs.find((u) => u.id === id));
  const call = async (method, url, token, body, extraHeaders = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const memberTok = tok('member1');
  const otherTok = tok('other1');
  const adminTok = tok('admin1');
  const adminDoc = users._docs.find((u) => u.id === 'admin1');
  const pinHeader = {
    'X-Staff-Pin-Unlock': issueUnlockToken(
      { headers: { authorization: `Bearer ${adminTok}` } }, adminDoc
    ).unlockToken,
  };

  try {
    // ── Requests ──────────────────────────────────────────────────
    let r = await call('GET', '/notifications/member1', null);
    check('requests list without auth is 401 (why the header matters)', r.status === 401, r);
    r = await call('GET', '/notifications/member1', memberTok);
    check('requests list with auth returns real pending requests',
      r.status === 200 && r.data.filter((n) => n.type === 'FRIEND_REQ' && !n.isRead).length === 2, r);
    r = await call('POST', '/notifications/member1/req1/respond', otherTok, { action: 'accept' });
    check('another member cannot accept someone else\'s request (403)', r.status === 403, r);
    r = await call('POST', '/notifications/member1/req1/respond', adminTok, { action: 'accept' });
    check('admin cannot respond to another member\'s request (403)', r.status === 403, r);
    r = await call('POST', '/notifications/member1/req1/respond', memberTok, { action: 'maybe' });
    check('invalid action is 400', r.status === 400, r);
    r = await call('POST', '/notifications/member1/like1/respond', memberTok, { action: 'accept' });
    check('non-request notification cannot be responded to (400)', r.status === 400, r);
    r = await call('POST', '/notifications/member1/req1/respond', memberTok, { action: 'accept' });
    const member1 = users._docs.find((u) => u.id === 'member1');
    const sender1 = users._docs.find((u) => u.id === 'sender1');
    check('accept succeeds with a clear message', r.status === 200 && /following each other/.test(r.data.message), r);
    check('accept follows the sender back server-side',
      member1.following.includes('sender1') && sender1.followers.includes('member1'), { member1, sender1 });
    check('accept marks the request handled',
      notifications._docs.find((n) => n.id === 'req1').isRead === true);
    r = await call('POST', '/notifications/member1/req1/respond', memberTok, { action: 'accept' });
    check('re-accepting a handled request is 409, not silent success', r.status === 409, r);
    r = await call('POST', '/notifications/member1/req2/respond', memberTok, { action: 'reject' });
    const sender2 = users._docs.find((u) => u.id === 'sender2');
    check('reject succeeds and dismisses the request',
      r.status === 200 && notifications._docs.find((n) => n.id === 'req2').isRead === true, r);
    check('reject creates no follow-back',
      !member1.following.includes('sender2') && !sender2.followers.includes('member1'));

    // ── BB Editor / blog ──────────────────────────────────────────
    r = await call('POST', '/blog', memberTok, { title: 'Hello', content: '[b]hi[/b]', tags: ['shout'] });
    check('normal member BB publish is saved and published',
      r.status === 200 && r.data.post.status === 'published' && /live/.test(r.data.message), r);
    const shoutId = r.data.post.id;
    r = await call('GET', `/blog/${shoutId}`, otherTok);
    check('published member post is visible to other members', r.status === 200, r);

    r = await call('POST', '/blog', memberTok, { title: 'Big news', content: 'announcement body', tags: ['announcement'] });
    check('member announcement is saved as pending, not lost and not public',
      r.status === 200 && r.data.post.status === 'pending' && /waiting for admin approval/.test(r.data.message), r);
    const pendingId = r.data.post.id;
    r = await call('GET', `/blog/${pendingId}`, otherTok);
    check('pending post is 404 to other members', r.status === 404, r);
    r = await call('GET', '/blog', memberTok);
    check('author sees own pending post in the list (pending status)',
      r.data.some((p) => p.id === pendingId && p.status === 'pending'), r.data.map((p) => p.status));
    r = await call('GET', '/blog', otherTok);
    check('other members do not see the pending post in the list',
      !r.data.some((p) => p.id === pendingId));
    r = await call('PATCH', `/blog/${pendingId}`, memberTok, { status: 'published' });
    check('author cannot self-approve a pending announcement',
      r.status === 200 && r.data.post.status === 'pending', r);
    r = await call('POST', `/blog/${pendingId}/review`, memberTok, { action: 'approve' });
    check('member cannot review a pending post (403)', r.status === 403, r);
    r = await call('POST', `/blog/${pendingId}/review`, adminTok, { action: 'approve' });
    check('admin review of another member\'s post needs Staff PIN unlock (403)', r.status === 403, r);
    r = await call('POST', `/blog/${pendingId}/review`, adminTok, { action: 'approve' }, pinHeader);
    check('admin approve publishes the pending post',
      r.status === 200 && r.data.post.status === 'published' && !!r.data.post.publishedAt, r);
    r = await call('GET', `/blog/${pendingId}`, otherTok);
    check('approved post is now public', r.status === 200, r);
    r = await call('POST', `/blog/${pendingId}/review`, adminTok, { action: 'reject' }, pinHeader);
    check('reviewing a non-pending post is 409', r.status === 409, r);

    r = await call('POST', '/blog', memberTok, { title: 'Second news', content: 'body', tags: ['announcement'] });
    const pending2 = r.data.post.id;
    r = await call('POST', `/blog/${pending2}/review`, adminTok, { action: 'reject' }, pinHeader);
    check('admin reject keeps the post saved as rejected',
      r.status === 200 && r.data.post.status === 'rejected' &&
      blogPosts._docs.some((p) => p.id === pending2 && p.status === 'rejected'), r);
    r = await call('GET', `/blog/${pending2}`, otherTok);
    check('rejected post is not public', r.status === 404, r);
    r = await call('GET', '/blog', memberTok);
    check('author sees the rejected status', r.data.some((p) => p.id === pending2 && p.status === 'rejected'));

    r = await call('POST', '/blog', adminTok, { title: 'Official', content: 'body', tags: ['announcement'] });
    check('admin announcement publishes immediately', r.status === 200 && r.data.post.status === 'published', r);
    r = await call('POST', '/blog', null, { title: 'Nope', content: 'body', tags: ['shout'] });
    check('logged-out publish is 401, not silently saved', r.status === 401, r);

    // ── Frontend wiring (static) ──────────────────────────────────
    const root = path.join(__dirname, '..', '..');
    const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
    const requests = read('pages/Requests.tsx');
    check('Requests page sends the auth header on load',
      requests.includes('fetch(`${API_BASE}/notifications/${session.id}`, { headers: getAuthHeaders() })'));
    check('Requests page uses the server respond endpoint and checks res.ok',
      requests.includes('/respond') && requests.includes('if (!res.ok) throw'));
    check('Requests page shows loading/error instead of a false empty state',
      requests.includes('Loading requests...') && requests.includes('loadError') && requests.includes('No pending requests'));
    const editor = read('pages/BBCodeEditor.tsx');
    check('BB editor verifies the saved post and shows pending status',
      editor.includes('!data.post') && editor.includes("data.post.status === 'pending'") &&
      editor.includes('waiting for admin approval'));
    const dash = read('pages/BBCodeDashboard.tsx');
    check('BB dashboard feed is published-only with author pending + admin queue',
      dash.includes("p.status === 'published'") && dash.includes('Your posts awaiting approval') &&
      dash.includes('Pending approval (') && dash.includes('/review'));

    console.log(`requestsBb harness: ${passed}/${passed} pass`);
  } finally {
    server.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
