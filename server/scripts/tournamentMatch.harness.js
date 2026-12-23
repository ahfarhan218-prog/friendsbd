// Cricket Tournament harness — server-decided paid matches, no DB.
// In-memory fakes stand in for the Mongoose models (require-cache
// stubs installed BEFORE the router loads, same pattern as
// economyB.harness.js) and auth is a header.
// Run: node server/scripts/tournamentMatch.harness.js
const fs = require('fs');
const path = require('path');
const Module = require('module');

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
function getPath(obj, p) { return p.split('.').reduce((a, k) => (a == null ? a : a[k]), obj); }
function setPath(obj, p, v) {
  const parts = p.split('.'); let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) { cur[parts[i]] = cur[parts[i]] || {}; cur = cur[parts[i]]; }
  cur[parts[parts.length - 1]] = v;
}
function evalExpr(expr, doc) {
  if (Array.isArray(expr)) return expr.map((e) => evalExpr(e, doc));
  if (expr && typeof expr === 'object') {
    if ('$add' in expr) return expr.$add.reduce((a, e) => a + evalExpr(e, doc), 0);
    if ('$max' in expr) return Math.max(...expr.$max.map((e) => evalExpr(e, doc)));
    if ('$ifNull' in expr) { const v = evalExpr(expr.$ifNull[0], doc); return v == null ? evalExpr(expr.$ifNull[1], doc) : v; }
    if ('$cond' in expr) return evalExpr(expr.$cond[0], doc) ? evalExpr(expr.$cond[1], doc) : evalExpr(expr.$cond[2], doc);
    if ('$eq' in expr) return evalExpr(expr.$eq[0], doc) === evalExpr(expr.$eq[1], doc);
    if ('$ne' in expr) return evalExpr(expr.$ne[0], doc) !== evalExpr(expr.$ne[1], doc);
    if ('$lt' in expr) return evalExpr(expr.$lt[0], doc) < evalExpr(expr.$lt[1], doc);
    if ('$or' in expr) return expr.$or.some((e) => evalExpr(e, doc));
    if ('$and' in expr) return expr.$and.every((e) => evalExpr(e, doc));
    const out = {};
    for (const [k, v] of Object.entries(expr)) out[k] = evalExpr(v, doc);
    return out;
  }
  if (typeof expr === 'string' && expr.startsWith('$')) return getPath(doc, expr.slice(1));
  return expr;
}
function matches(doc, filter) {
  for (const [k, cond] of Object.entries(filter || {})) {
    if (k === '$or') { if (!cond.some((f) => matches(doc, f))) return false; continue; }
    if (k === '$expr') { if (!evalExpr(cond, doc)) return false; continue; }
    const val = getPath(doc, k);
    if (cond && typeof cond === 'object') {
      if ('$gte' in cond && !(val >= cond.$gte)) return false;
      if ('$ne' in cond && val === cond.$ne) return false;
      if ('$exists' in cond && ((val !== undefined) !== cond.$exists)) return false;
    } else if (val !== cond) return false;
  }
  return true;
}
function applyUpdate(doc, update, isInsert) {
  if (Array.isArray(update)) {
    for (const stage of update) {
      if (stage.$set) for (const [k, v] of Object.entries(stage.$set)) setPath(doc, k, evalExpr(v, clone(doc)));
    }
    return;
  }
  for (const [op, fields] of Object.entries(update)) {
    for (const [k, v] of Object.entries(fields)) {
      if (op === '$set') setPath(doc, k, clone(v));
      else if (op === '$setOnInsert') { if (isInsert) setPath(doc, k, clone(v)); }
      else if (op === '$inc') setPath(doc, k, (getPath(doc, k) || 0) + v);
      else if (op === '$push') { const a = getPath(doc, k) || []; a.push(clone(v)); setPath(doc, k, a); }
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
    findOne: (filter) => query(rows.find((r) => matches(r, filter)) || null),
    find: (filter) => {
      let out = rows.filter((r) => matches(r, filter));
      const q = {
        select: () => q,
        sort: (spec) => { const k = Object.keys(spec)[0]; out = [...out].sort((a, b) => (b[k] - a[k]) * (spec[k] < 0 ? 1 : -1)); return q; },
        limit: (n) => { out = out.slice(0, n); return q; },
        lean: async () => clone(out),
      };
      return q;
    },
    findOneAndUpdate: (filter, update, opts = {}) => {
      let doc = rows.find((r) => matches(r, filter));
      if (!doc && opts.upsert) {
        doc = {};
        for (const [k, v] of Object.entries(filter)) if (typeof v !== 'object') setPath(doc, k, v);
        applyUpdate(doc, update, true);
        rows.push(doc);
      } else if (doc) applyUpdate(doc, update, false);
      return query(doc || null);
    },
  };
}

const users = [
  { id: 'alice', name: 'Alice', username: 'alice', avatar: '', goldenCoins: 100, role: 'user' },
  { id: 'bob', name: 'Bob', username: 'bob', avatar: '', goldenCoins: 100, role: 'user' },
  { id: 'poor', name: 'Poor', username: 'poor', avatar: '', goldenCoins: 5, role: 'user' },
  { id: 'broke', name: 'Broke', username: 'broke', avatar: '', goldenCoins: 3, role: 'user' },
  { id: 'admin1', name: 'Admin', username: 'admin', avatar: '', goldenCoins: 0, role: 'admin' },
  { id: 'carol', name: 'Carol', username: 'carol', avatar: '', goldenCoins: 90, role: 'user' },
  { id: 'dave', name: 'Dave', username: 'dave', avatar: '', goldenCoins: 90, role: 'user' },
];
const matchesRows = [];
const walletTxs = [];
const rewardRows = [];
const stubs = {
  '../models/User': makeModel(users),
  '../models/Match': makeModel(matchesRows),
  '../models/WalletTransaction': makeModel(walletTxs),
  '../middleware/auth': {
    authenticateToken: (req, res, next) => {
      const id = req.headers['x-user'];
      if (!id) return res.status(401).json({ error: 'no auth' });
      req.user = { id }; next();
    },
  },
  '../utils/staffPin': { checkStaffPinUnlock: () => ({ ok: true }) },
  '../utils/rewardHistory': {
    recordRewardHistory: async (e) => {
      if (rewardRows.some((r) => r.idempotencyKey === e.idempotencyKey)) return null;
      rewardRows.push(clone(e));
      return e;
    },
  },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && /server[\\/]routes[\\/]/.test(parent.filename) && stubs[request]) return stubs[request];
  return origLoad.apply(this, arguments);
};

const express = require('express');
const app = express();
app.use(express.json());
app.use('/api/matches', require('../routes/matches'));

let pass = 0; let fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };
const user = (id) => users.find((u) => u.id === id);
const matchRow = (id) => matchesRows.find((m) => m.id === id);

async function main() {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/matches`;
  const call = async (method, p, who, body) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(who ? { 'x-user': who } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };

  const t = require('../utils/tournamentMatch');
  ok('entry 10 prize 20 zero-sum', t.ENTRY_FEE_GOLDEN === 10 && t.PRIZE_GOLDEN === 20);
  ok('valid posts only 12346 x6', t.isValidPost('123466') && !t.isValidPost('12345') && !t.isValidPost('123450') && !t.isValidPost('123457'));
  const inn = t.resolveInnings('666666', '111111');
  ok('no match = 36 runs', inn.runs === 36 && inn.wickets === 0);
  const inn2 = t.resolveInnings('123466', '123411');
  ok('matching digits are wickets', inn2.runs === 12 && inn2.wickets === 4);
  ok('winner/draw decision', t.decideWinner(20, 10) === 'player1' && t.decideWinner(10, 20) === 'player2' && t.decideWinner(10, 10) === 'draw');
  const pub = t.publicMatch({
    id: 'x', kind: 'tournament', status: 'LIVE', innings: 1,
    player1: { id: 'alice' }, player2: { id: 'bob' },
    posts: { innings1: { batterId: 'alice', bowlerId: 'bob', batterPost: '666666' } },
    createKey: 'secret',
  }, 'bob');
  ok('opponent post hidden pre-resolve', !JSON.stringify(pub).includes('666666') && pub.posts.innings1.batterSubmitted === true);
  ok('idempotency key not exposed', !JSON.stringify(pub).includes('secret'));

  let r = await call('POST', '/tournament/create', 'poor', {});
  ok('poor create refused, no charge', r.status === 400 && user('poor').goldenCoins === 5 && r.data.charged === 0);
  r = await call('POST', '/tournament/create', 'alice', { idempotencyKey: 'k1' });
  ok('create ok, charged 0', r.status === 200 && r.data.charged === 0 && user('alice').goldenCoins === 100);
  const matchId = r.data.match.id;
  const again = await call('POST', '/tournament/create', 'alice', {});
  ok('repeat create same open match', again.data.match.id === matchId && again.data.alreadyCreated === true);
  r = await call('POST', `/tournament/${matchId}/join`, 'alice', {});
  ok('cannot join own match, no charge', r.status === 400 && user('alice').goldenCoins === 100);

  r = await call('POST', `/tournament/${matchId}/join`, 'bob', { winnerId: 'bob', prizeGolden: 9999 });
  ok('join starts match', r.status === 200 && r.data.match.status === 'LIVE' && r.data.paid === 10 && r.data.prizeGolden === 20);
  ok('both charged 10', user('alice').goldenCoins === 90 && user('bob').goldenCoins === 90);
  ok('client prize ignored', matchRow(matchId).prizeGolden === 20 && !matchRow(matchId).winnerId);
  r = await call('POST', `/tournament/${matchId}/join`, 'bob', {});
  ok('join retry no double charge', r.data.alreadyJoined === true && user('bob').goldenCoins === 90);
  r = await call('POST', `/tournament/${matchId}/cancel`, 'alice', {});
  ok('live match cannot cancel', r.status === 409);

  r = await call('POST', `/${matchId}/submit-move`, 'poor', { post: '666666' });
  ok('non-player move 403', r.status === 403);
  r = await call('POST', `/${matchId}/submit-move`, 'alice', { post: '555555' });
  ok('invalid digits 400', r.status === 400);
  r = await call('POST', `/${matchId}/submit-move`, 'alice', { post: '666666', role: 'bowler', winnerId: 'alice', runs: 999 });
  ok('alice bats innings1 (server role)', r.status === 200 && r.data.match.posts.innings1.batterSubmitted === true);
  const state = await call('GET', '/tournament/state', 'bob');
  const bobView = state.data.myMatches.find((m) => m.id === matchId);
  ok('bob cannot see alice post', bobView && !JSON.stringify(bobView.posts).includes('666666'));
  r = await call('POST', `/${matchId}/submit-move`, 'alice', { post: '111111' });
  ok('cannot change submitted post', r.status === 409);
  r = await call('POST', `/${matchId}/submit-move`, 'alice', { post: '666666' });
  ok('same post retry idempotent', r.status === 200 && user('alice').goldenCoins === 90);
  r = await call('POST', `/${matchId}/submit-move`, 'bob', { post: '111111' });
  ok('innings1 resolved by server 36/0', r.data.match.innings === 2 && r.data.match.scores.player1.runs === 36);
  ok('posts revealed after resolve', r.data.match.posts.innings1.batterPost === '666666');

  await call('POST', `/${matchId}/submit-move`, 'bob', { post: '111111' });
  r = await call('POST', `/${matchId}/submit-move`, 'alice', { post: '222222', winnerId: 'bob' });
  ok('server decides winner alice', r.data.match.status === 'COMPLETED' && r.data.match.winnerId === 'alice');
  ok('winner paid 20 once', user('alice').goldenCoins === 110 && user('bob').goldenCoins === 90);
  ok('payoutStatus paid', matchRow(matchId).payoutStatus === 'paid');
  ok('wallet entry+payout rows', walletTxs.some((w) => w.userId === 'alice' && w.amount === -10 && w.reference === matchId)
    && walletTxs.some((w) => w.userId === 'alice' && w.amount === 20 && w.reference === matchId));
  ok('reward history payout row', rewardRows.some((w) => w.userId === 'alice' && w.amount === 20 && w.sourceType === 'tournament_payout'));
  r = await call('POST', `/${matchId}/submit-move`, 'alice', { post: '666666' });
  ok('completed retry no double payout', r.data.alreadyCompleted === true && user('alice').goldenCoins === 110);
  r = await call('POST', `/tournament/${matchId}/claim-timeout`, 'bob', {});
  ok('claim retry no double payout', user('alice').goldenCoins === 110 && user('bob').goldenCoins === 90);

  r = await call('PATCH', `/${matchId}`, 'admin1', { status: 'COMPLETED', scores: { player2: { runs: 999 } } });
  ok('admin patch tournament refused', r.status === 409 && matchRow(matchId).scores.player2.runs === 6);

  const brokeMatch = {
    id: 'tournament_broke', kind: 'tournament', status: 'WAITING', innings: 1,
    player1: { id: 'broke', name: 'Broke' }, entryFeeGolden: 10, prizeGolden: 20,
    paidBy: [], posts: {}, scores: {}, payoutStatus: 'none', refunds: {},
    joinAttempt: 0, version: 0, createdAt: Date.now(), updatedAt: Date.now(),
  };
  matchesRows.push(brokeMatch);
  const bobBefore = user('bob').goldenCoins;
  r = await call('POST', '/tournament/tournament_broke/join', 'bob', {});
  ok('creator broke: join refused + refunded', r.status === 409 && r.data.refunded === 10 && user('bob').goldenCoins === bobBefore);
  ok('match back to waiting, no payer kept', brokeMatch.status === 'WAITING' && !brokeMatch.player2);
  ok('daily slot restored after refund', (user('bob').tournamentMatchesToday || 0) === 1);

  r = await call('POST', '/tournament/create', 'alice', {});
  const drawId = r.data.match.id;
  await call('POST', `/tournament/${drawId}/join`, 'bob', {});
  await call('POST', `/${drawId}/submit-move`, 'alice', { post: '111111' });
  await call('POST', `/${drawId}/submit-move`, 'bob', { post: '222222' });
  await call('POST', `/${drawId}/submit-move`, 'bob', { post: '111111' });
  r = await call('POST', `/${drawId}/submit-move`, 'alice', { post: '222222' });
  ok('draw decided', r.data.match.resultReason === 'draw' && !r.data.match.winnerId);
  ok('draw refunds both', user('alice').goldenCoins === 110 && user('bob').goldenCoins === 90
    && matchRow(drawId).payoutStatus === 'refunded');

  r = await call('POST', '/tournament/create', 'alice', {});
  const ffId = r.data.match.id;
  await call('POST', `/tournament/${ffId}/join`, 'bob', {});
  await call('POST', `/${ffId}/submit-move`, 'alice', { post: '333333' });
  matchRow(ffId).moveDeadlineAt = Date.now() - 1000;
  r = await call('POST', `/${ffId}/submit-move`, 'bob', { post: '111111' });
  ok('late move rejected, forfeit settled', r.status === 409 && matchRow(ffId).winnerId === 'alice');
  ok('forfeit winner paid', user('alice').goldenCoins === 120 && user('bob').goldenCoins === 80);

  r = await call('POST', '/tournament/create', 'alice', {});
  const nmId = r.data.match.id;
  await call('POST', `/tournament/${nmId}/join`, 'bob', {});
  matchRow(nmId).moveDeadlineAt = Date.now() - 1000;
  r = await call('POST', `/tournament/${nmId}/claim-timeout`, 'bob', {});
  ok('no-move refund both', r.data.match.status === 'REFUNDED' && user('alice').goldenCoins === 120 && user('bob').goldenCoins === 80);

  ok('playedToday counts paid matches', user('alice').tournamentMatchesToday === 4);
  r = await call('POST', '/tournament/create', 'alice', {});
  const capId = r.data.match.id;
  r = await call('POST', `/tournament/${capId}/join`, 'bob', {});
  ok('5th paid match allowed', r.status === 200 && user('alice').tournamentMatchesToday === 5);
  matchRow(capId).moveDeadlineAt = Date.now() - 1000;
  await call('POST', `/tournament/${capId}/claim-timeout`, 'alice', {});
  r = await call('POST', '/tournament/create', 'alice', {});
  ok('6th create blocked by daily cap, no charge', r.status === 429 && r.data.charged === 0);

  // ── Stuck STARTING recovery (server died mid-join) ──
  matchesRows.push({
    id: 'tournament_stuck_both', kind: 'tournament', status: 'STARTING', innings: 1,
    player1: { id: 'carol', name: 'Carol' }, player2: { id: 'dave', name: 'Dave' },
    entryFeeGolden: 10, prizeGolden: 20, paidBy: [], posts: {}, scores: {},
    payoutStatus: 'none', refunds: {}, joinAttempt: 1, version: 1,
    createdAt: Date.now() - 600000, updatedAt: Date.now() - 600000,
  });
  walletTxs.push(
    { id: 'tournament_tournament_stuck_both_entry1_carol', userId: 'carol', amount: -10 },
    { id: 'tournament_tournament_stuck_both_entry1_dave', userId: 'dave', amount: -10 },
  );
  let stuckState = await call('GET', '/tournament/state', 'carol');
  ok('stuck STARTING both charged -> LIVE, no re-charge',
    stuckState.data.myMatches.find((m) => m.id === 'tournament_stuck_both')?.status === 'LIVE'
    && user('carol').goldenCoins === 90 && user('dave').goldenCoins === 90);
  matchesRows.push({
    id: 'tournament_stuck_one', kind: 'tournament', status: 'STARTING', innings: 1,
    player1: { id: 'carol', name: 'Carol' }, player2: { id: 'dave', name: 'Dave' },
    entryFeeGolden: 10, prizeGolden: 20, paidBy: [], posts: {}, scores: {},
    payoutStatus: 'none', refunds: {}, joinAttempt: 1, version: 1,
    createdAt: Date.now() - 600000, updatedAt: Date.now() - 600000,
  });
  user('carol').goldenCoins = 80;
  walletTxs.push({ id: 'tournament_tournament_stuck_one_entry1_carol', userId: 'carol', amount: -10 });
  stuckState = await call('GET', '/tournament/state', 'carol');
  ok('stuck STARTING one charged -> refund + reopen',
    stuckState.data.myMatches.find((m) => m.id === 'tournament_stuck_one')?.status === 'WAITING'
    && user('carol').goldenCoins === 90);

  const { buildRewardHistory } = require('../utils/rewardHistory');
  const merged = buildRewardHistory({
    canonical: [{ currency: 'gold', amount: 20, sourceType: 'tournament_payout', reason: 'prize', referenceId: 'm1', idempotencyKey: 't:m1:payout', createdAt: 2 }],
    walletTransactions: [{ id: 'w1', type: 'reward', amount: 20, currency: 'goldenCoins', status: 'completed', note: 'prize', reference: 'm1', createdAt: 2 }],
  });
  ok('wallet+canonical payout shown once', merged.filter((e) => e.amount === 20).length === 1);

  const root = path.join(__dirname, '..', '..');
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const route = read('server/routes/matches.js');
  ok('submit-move route exists server-side', route.includes("router.post('/:matchId/submit-move', authenticateToken"));
  ok('client winner/score never read', !route.includes('req.body.winner') && !route.includes('req.body.runs') && !route.includes('req.body.role'));
  ok('match model has tournament fields', read('server/models/Match.js').includes('payoutStatus') && read('server/models/Match.js').includes('posts'));
  const controls = read('components/MatchGameControls.tsx');
  ok('controls use bearer auth via matchService', controls.includes('matchService.submitTournamentMove') && !controls.includes('X-Session-Token') && read('services/matchService.ts').includes('getAuthHeaders()'));
  const dash = read('pages/TournamentDashboard.tsx');
  ok('dashboard shows paid/prize/balance', dash.includes('Entry fee') && dash.includes('Winner receives') && dash.includes('Your balance'));
  ok('dashboard English tournament UI', dash.includes('Cricket Tournament') && dash.includes('No entry fee charged yet'));

  server.close();
  console.log(`\ntournamentMatch harness: ${pass}/${pass + fail} pass`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
