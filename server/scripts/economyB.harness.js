// Economy B harness — lotto gift + missions + challenges, no DB.
// In-memory fakes stand in for the Mongoose models (require-cache
// stubs installed BEFORE the routers load) and auth is a header.
// Run: node server/scripts/economyB.harness.js
const assert = require('assert');
const path = require('path');
const Module = require('module');

const clone = (o) => JSON.parse(JSON.stringify(o));
function getPath(obj, p) { return p.split('.').reduce((a, k) => (a == null ? a : a[k]), obj); }
function setPath(obj, p, v) {
  const parts = p.split('.'); let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) { cur[parts[i]] = cur[parts[i]] || {}; cur = cur[parts[i]]; }
  cur[parts[parts.length - 1]] = v;
}
function matches(doc, filter) {
  for (const [k, cond] of Object.entries(filter || {})) {
    const val = getPath(doc, k);
    if (cond && typeof cond === 'object' && !(cond instanceof RegExp)) {
      if ('$gte' in cond && !(val >= cond.$gte)) return false;
      if ('$ne' in cond) {
        if (Array.isArray(val) ? val.includes(cond.$ne) : val === cond.$ne) return false;
      }
      if ('$exists' in cond && ((val !== undefined) !== cond.$exists)) return false;
      if ('$not' in cond && cond.$not.$elemMatch) {
        const em = cond.$not.$elemMatch;
        if (Array.isArray(val) && val.some(el => Object.entries(em).every(([ek, ev]) => el[ek] === ev))) return false;
      }
    } else if (cond instanceof RegExp) {
      if (!cond.test(String(val || ''))) return false;
    } else if (val !== cond) return false;
  }
  return true;
}
function evalPipelineExpr(expr, doc) {
  if (Array.isArray(expr)) return expr.map(e => evalPipelineExpr(e, doc));
  if (expr && typeof expr === 'object') {
    if ('$add' in expr) return expr.$add.reduce((a, e) => a + evalPipelineExpr(e, doc), 0);
    if ('$max' in expr) return Math.max(...expr.$max.map(e => evalPipelineExpr(e, doc)));
    if ('$ifNull' in expr) { const v = evalPipelineExpr(expr.$ifNull[0], doc); return v == null ? evalPipelineExpr(expr.$ifNull[1], doc) : v; }
    if ('$concatArrays' in expr) return expr.$concatArrays.flatMap(e => evalPipelineExpr(e, doc) || []);
    if ('$slice' in expr) { const arr = evalPipelineExpr(expr.$slice[0], doc); return arr.slice(expr.$slice[1]); }
    const out = {};
    for (const [k, v] of Object.entries(expr)) out[k] = evalPipelineExpr(v, doc);
    return out;
  }
  if (typeof expr === 'string' && expr.startsWith('$')) return getPath(doc, expr.slice(1));
  return expr;
}
function applyUpdate(doc, update) {
  if (Array.isArray(update)) { // aggregation pipeline
    for (const stage of update) {
      if (stage.$set) for (const [k, v] of Object.entries(stage.$set)) setPath(doc, k, evalPipelineExpr(v, clone(doc)));
    }
    return;
  }
  for (const [op, fields] of Object.entries(update)) {
    for (const [k, v] of Object.entries(fields)) {
      if (op === '$set' || op === '$setOnInsert') { if (op === '$set') setPath(doc, k, clone(v)); }
      else if (op === '$inc') setPath(doc, k, (getPath(doc, k) || 0) + v);
      else if (op === '$addToSet') { const a = getPath(doc, k) || []; if (!a.includes(v)) a.push(v); setPath(doc, k, a); }
      else if (op === '$pull') setPath(doc, k, (getPath(doc, k) || []).filter(x => x !== v));
      else if (op === '$push') {
        const a = getPath(doc, k) || [];
        if (v && v.$each) { a.push(...clone(v.$each)); setPath(doc, k, v.$slice ? a.slice(v.$slice) : a); }
        else { a.push(clone(v)); setPath(doc, k, a); }
      }
    }
  }
}
function query(result) {
  const q = {
    lean: async () => clone(result),
    select: () => q, sort: () => q, limit: () => q,
    then: (res, rej) => Promise.resolve(clone(result)).then(res, rej),
    catch: (rej) => Promise.resolve(clone(result)).catch(rej),
  };
  return q;
}
function makeModel(rows) {
  return {
    _rows: rows,
    findOne: (filter) => query(rows.find(r => matches(r, filter)) || null),
    find: (filter) => {
      let out = rows.filter(r => matches(r, filter));
      const q = {
        select: () => q,
        sort: (spec) => { const k = Object.keys(spec)[0]; out = [...out].sort((a, b) => (b[k] - a[k]) * (spec[k] < 0 ? 1 : -1)); return q; },
        limit: (n) => { out = out.slice(0, n); return q; },
        lean: async () => clone(out),
      };
      return q;
    },
    findOneAndUpdate: (filter, update, opts = {}) => {
      let doc = rows.find(r => matches(r, filter));
      if (!doc && opts.upsert) {
        doc = {};
        for (const [k, v] of Object.entries(filter)) if (typeof v !== 'object') setPath(doc, k, v);
        const setDoc = (update.$set || update.$setOnInsert || {});
        for (const [k, v] of Object.entries(setDoc)) setPath(doc, k, clone(v));
        rows.push(doc);
      } else if (doc) applyUpdate(doc, update);
      return query(doc || null);
    },
    countDocuments: async (filter) => rows.filter(r => matches(r, filter)).length,
    aggregate: async (pipeline) => {
      const uid = pipeline[0].$match['receivedGifts.fromUserId'];
      const n = rows.reduce((a, u) => a + (u.receivedGifts || []).filter(g => g.fromUserId === uid).length, 0);
      return n ? [{ n }] : [];
    },
  };
}

const now = Date.now();
const users = [
  { id: 'sender1', username: 'sender', name: 'Sender', goldenCoins: 40, points: 0, silverPoints: 0, lottoGiftKeys: [], lotto_active_until: 0, receivedGifts: [], challengeClaims: [], dailyMissions: {}, weeklyMissions: {}, avatar: 'a.png', bio: 'hi' },
  { id: 'recv1', username: 'friend', name: 'Friend', goldenCoins: 0, points: 0, lottoGiftKeys: [], lotto_active_until: now + 2 * 86400000, receivedGifts: [{ giftId: 'flower', fromUserId: 'sender1', at: now }, { giftId: 'cake', fromUserId: 'sender1', at: now }, { giftId: 'crown', fromUserId: 'sender1', at: now }], challengeClaims: [] },
  { id: 'poor1', username: 'poor', name: 'Poor', goldenCoins: 5, lottoGiftKeys: [], lotto_active_until: 0 },
];
const walletTxs = [];
const notifications = [];
const shouts = [
  ...Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, userId: 'sender1', timestamp: now - i * 1000, status: 'live', userReactions: {} })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, userId: 'other', timestamp: now, status: 'live', userReactions: { sender1: { reaction: 'like', at: now - i * 1000 } } })),
];
const stubs = {
  '../models/User': makeModel(users),
  '../models/WalletTransaction': makeModel(walletTxs),
  '../models/Notification': makeModel(notifications),
  '../models/LottoWinner': makeModel([]),
  '../models/Message': makeModel([{ id: 'm1', senderId: 'sender1', timestamp: now }]),
  '../models/QuizSubmission': makeModel([
    { id: 'q1', userId: 'sender1', timestamp: now },
    { id: 'q2', userId: 'sender1', timestamp: now },
    { id: 'q3', userId: 'sender1', timestamp: now },
  ]),
  '../models/Referral': makeModel([]),
  '../models/Shout': makeModel(shouts),
  '../models/Forum': {
    ForumThread: makeModel(Array.from({ length: 3 }, (_, i) => ({ id: `t${i}`, authorId: 'sender1', createdAt: now, status: 'live' }))),
    ForumPost: makeModel(Array.from({ length: 2 }, (_, i) => ({ id: `p${i}`, authorId: 'sender1', timestamp: now, is_deleted: false, isHidden: false }))),
  },
  '../middleware/auth': {
    authenticateToken: (req, res, next) => {
      const id = req.headers['x-user'];
      if (!id) return res.status(401).json({ error: 'no auth' });
      req.user = { id }; next();
    },
  },
  '../utils/rpHistory': { recordRpHistory: async () => {} },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && /server[\/\\]routes[\/\\]/.test(parent.filename) && stubs[request]) return stubs[request];
  return origLoad.apply(this, arguments);
};

const express = require('express');
const app = express();
app.use(express.json());
app.use('/lotto', require(path.join(__dirname, '..', 'routes', 'lotto')));
app.use('/missions', require(path.join(__dirname, '..', 'routes', 'missions')));
app.use('/challenges', require(path.join(__dirname, '..', 'routes', 'challenges')));

let passed = 0;
function ok(name, cond) { assert.ok(cond, name); passed++; console.log(`ok - ${name}`); }

(async () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, user, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(user ? { 'x-user': user } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const sender = () => users.find(u => u.id === 'sender1');
  const recv = () => users.find(u => u.id === 'recv1');

  // ── Lotto gift ──
  let r = await call('POST', '/lotto/gift', 'sender1', { receiverUsername: 'friend' });
  ok('gift without idempotencyKey rejected', r.status === 400);
  const before = recv().lotto_active_until;
  r = await call('POST', '/lotto/gift', 'sender1', { receiverUsername: 'friend', idempotencyKey: 'key-12345678' });
  ok('gift succeeds, sender 40->25', r.status === 200 && r.data.newCoins === 25 && sender().goldenCoins === 25);
  ok('receiver expiry stacked +7d on remaining time', recv().lotto_active_until === before + 7 * 86400000 && r.data.lottoExpiry === recv().lotto_active_until);
  r = await call('POST', '/lotto/gift', 'sender1', { receiverUsername: 'friend', idempotencyKey: 'key-12345678' });
  ok('retry same key: no double charge/extend', sender().goldenCoins === 25 && recv().lotto_active_until === before + 7 * 86400000 && r.data.alreadyPaid === true);
  ok('wallet tx both sides, once each', walletTxs.filter(t => t.reference && t.reference.startsWith('lotto_gift_')).length === 2
    && walletTxs.some(t => t.userId === 'sender1' && t.amount === -15)
    && walletTxs.some(t => t.userId === 'recv1' && t.amount === 0 && /7-day/.test(t.note)));
  ok('receiver notified once', notifications.length === 1 && notifications[0].userId === 'recv1');
  r = await call('GET', '/lotto/gift-history', 'recv1');
  ok('gift history receiver sees it', r.data.length === 1 && r.data[0].sender_username === 'sender');
  r = await call('POST', '/lotto/gift', 'poor1', { receiverUsername: 'friend', idempotencyKey: 'key-poor-123' });
  ok('insufficient coins: no charge, no extension', r.status === 400 && users.find(u => u.id === 'poor1').goldenCoins === 5 && recv().lotto_active_until === before + 7 * 86400000);
  r = await call('POST', '/lotto/gift', 'sender1', { receiverUsername: 'sender', idempotencyKey: 'key-self-123' });
  ok('self gift rejected', r.status === 400);

  // ── Missions ──
  r = await call('GET', '/missions', 'sender1');
  const daily = Object.fromEntries(r.data.daily.map(m => [m.id, m]));
  const weekly = Object.fromEntries(r.data.weekly.map(m => [m.id, m]));
  ok('daily progress real (login/game/message)', daily.daily_login.progress === 1 && daily.play_game.progress === 1 && daily.send_message.progress === 1);
  ok('weekly progress real (5 forum, 3 quiz, profile, 0 invite)', weekly.w_post_5.progress === 5 && weekly.w_quiz.progress === 3 && weekly.w_profile.progress === 1 && weekly.w_invite.progress === 0 && !weekly.w_invite.claimable);
  ok('no fake missions in catalog', !('w_game_win' in weekly) && !('visit_forum' in daily));
  const silverBefore = sender().silverPoints;
  r = await call('POST', '/missions/weekly/w_quiz/complete', 'sender1', {});
  ok('weekly quiz claim pays 50 silver', r.data.completed && !r.data.alreadyCompleted && sender().silverPoints === silverBefore + 50);
  r = await call('POST', '/missions/weekly/w_quiz/complete', 'sender1', {});
  ok('weekly re-claim no double pay', r.data.alreadyCompleted && sender().silverPoints === silverBefore + 50);
  r = await call('POST', '/missions/weekly/w_invite/complete', 'sender1', {});
  ok('unmet weekly claim credits nothing', r.data.completed === false && r.data.verified === false);
  const pointsBefore = sender().points;
  r = await call('POST', '/missions/daily_login/complete', 'sender1', {});
  ok('daily login claim pays 50 points + wallet tx', r.data.completed && sender().points === pointsBefore + 50
    && walletTxs.some(t => t.reference === 'daily_login' && t.amount === 50));

  // ── Challenges ──
  r = await call('GET', '/challenges', 'sender1');
  const ch = Object.fromEntries(r.data.map(c => [c.id, c]));
  ok('challenge progress real (5 shouts/10 reactions/3 gifts), no tournament', ch[1].progress === 5 && ch[2].progress === 10 && ch[4].progress === 3 && !ch[3]);
  const pBefore = sender().points;
  r = await call('POST', '/challenges/1/claim', 'sender1', {});
  ok('challenge claim credits 50 points', r.data.granted === true && sender().points === pBefore + 50);
  r = await call('POST', '/challenges/1/claim', 'sender1', {});
  ok('challenge re-claim no double credit', r.data.granted === false && r.data.alreadyClaimed && sender().points === pBefore + 50);
  r = await call('POST', '/challenges/3/claim', 'sender1', {});
  ok('removed tournament challenge 404', r.status === 404);
  r = await call('POST', '/challenges/4/claim', 'poor1', {});
  ok('unmet challenge claim zero-credit honest', r.data.granted === false && r.data.reward === 0);

  server.close();
  console.log(`\n${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
