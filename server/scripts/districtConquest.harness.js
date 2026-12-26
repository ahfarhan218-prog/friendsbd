// District Conquest BD rules harness — pure engine, no DB.
// Run: node server/scripts/districtConquest.harness.js
const assert = require('assert');
const game = require('../utils/districtConquest');
const { grantDistrictWeeklyReward } = require('../utils/districtWeeklyReward');

const SAT = Date.UTC(2026, 11, 19, 0, 0, 0) - 6 * 3600000; // Sat 2026-12-19 00:00 Dhaka
let now = SAT + 3600000;
const tick = (ms = 1000) => { now += ms; return now; };
function freshState() {
  now = SAT + 3600000;
  return game.createState(now);
}
function player(state, id, serial = 1) {
  return game.ensurePlayer(state, { id, name: `P${id}`, username: `p${id}`, avatar: '', userId: serial }, now);
}
function give(state, p, points) { game.credit(state, p, points, 'Harness grant', now, false, true); }
function activeFor(p, from, to) {
  for (let t = from; t <= to; t += 4 * 60000) game.recordIncomeActivity(p, t);
  game.recordIncomeActivity(p, to);
}
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }

test('64 districts, tiers 8/20/36, adjacency symmetric', () => {
  assert.strictEqual(game.DISTRICTS.length, 64);
  assert.strictEqual(game.DISTRICTS.filter((d) => d.tier === 1).length, 8);
  assert.strictEqual(game.DISTRICTS.filter((d) => d.tier === 2).length, 20);
  assert.strictEqual(game.DISTRICTS.filter((d) => d.tier === 3).length, 36);
  for (const d of game.DISTRICTS) {
    assert.ok(d.neighbors.length >= 2, `${d.name} neighbors`);
    // Server data is slim (no polygons — backend deploys server/ only);
    // polygons live in shared/districtConquest.json for the frontend map.
    assert.ok(d.centroid && d.centroid.length === 2, `${d.name} centroid`);
    for (const n of d.neighbors) assert.ok(game.BY_ID[n].neighbors.includes(d.id), `${d.id}<->${n}`);
  }
});

test('empty claim always 30; completely empty division needs no border', () => {
  const s = freshState(); const a = player(s, 'a');
  const r = game.performAction(s, a, 'claim', 'dhaka', tick());
  assert.strictEqual(r.price, 30);
  assert.strictEqual(a.walletMilli, 70000);
  // Sylhet division is completely empty: non-border claim allowed at 30.
  const rSyl = game.performAction(s, a, 'claim', 'sylhet', tick());
  assert.strictEqual(rSyl.price, 30);
  assert.strictEqual(s.districts.sylhet.ownerId, 'a');
  const r2 = game.performAction(s, a, 'claim', 'gazipur', tick());
  assert.strictEqual(r2.price, 30); // empty = 30 even after first pick
  assert.ok(/Paid 30 Jela Points/.test(r2.message), r2.message);
});

test('division with any owner: non-border empty claim and occupied capture blocked', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2);
  give(s, a, 500); give(s, b, 500);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, b, 'claim', 'sylhet', tick()); // Sylhet division now has an owner
  assert.throws(() => game.performAction(s, a, 'claim', 'sunamganj', tick()),
    (e) => /border is required/.test(e.error || ''));
  assert.throws(() => game.performAction(s, a, 'capture', 'sylhet', tick()),
    (e) => /Must border/.test(e.error || ''));
  const ok = game.performAction(s, a, 'claim', 'gazipur', tick()); // borders dhaka
  assert.strictEqual(ok.price, 30);
});

test('claim price: 29 rejects empty, 59 rejects occupied, 30/60 exact pass', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2);
  game.performAction(s, b, 'claim', 'gazipur', tick()); // b owns gazipur
  a.walletMilli = 29000;
  assert.throws(() => game.performAction(s, a, 'claim', 'dhaka', tick()), (e) => /Need 30, you have 29/.test(e.error || ''));
  a.walletMilli = 30000;
  assert.strictEqual(game.performAction(s, a, 'claim', 'dhaka', tick()).price, 30);
  a.walletMilli = 59000; // dhaka borders gazipur (occupied)
  assert.throws(() => game.performAction(s, a, 'capture', 'gazipur', tick()), (e) => /Need 60, you have 59/.test(e.error || ''));
  a.walletMilli = 60000;
  assert.strictEqual(game.performAction(s, a, 'capture', 'gazipur', tick()).price, 60);
});

test('first occupier revenge once 30, 12h protection, no revenge back', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2);
  give(s, a, 500); give(s, b, 500);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, b, 'claim', 'gazipur', tick());
  const cap = game.performAction(s, b, 'capture', 'dhaka', tick());
  assert.strictEqual(cap.price, 60);
  assert.strictEqual(s.districts.dhaka.ownerId, 'b');
  assert.ok(cap.effects.some((e) => e.kind === 'notify' && e.userId === 'a'));
  assert.ok(cap.effects.some((e) => e.kind === 'shout'));
  const rev = game.performAction(s, a, 'revenge', 'dhaka', tick());
  assert.strictEqual(rev.price, 30);
  assert.strictEqual(s.districts.dhaka.ownerId, 'a');
  // 12h revenge protection: nobody else claim/capture/revenge/siege, owner shield/lock ok
  assert.ok(s.districts.dhaka.revengeProtectedUntil > now + 11 * 3600000);
  assert.throws(() => game.performAction(s, b, 'capture', 'dhaka', tick()), (e) => /Revenge protection/.test(e.error || ''));
  assert.throws(() => game.performAction(s, b, 'revenge', 'dhaka', tick()), (e) => /Revenge protection/.test(e.error || ''));
  game.performAction(s, a, 'lock', 'dhaka', tick());
  assert.throws(() => game.performAction(s, b, 'siege', 'dhaka', tick()), (e) => /Revenge protection/.test(e.error || ''));
  game.performAction(s, a, 'shield12', 'dhaka', tick());
  assert.strictEqual(s.districts.dhaka.firstOwnerId, 'a');
  assert.strictEqual(s.districts.dhaka.revengeUsed, true);
  assert.ok(!s.revengeRights.some((r) => r.districtId === 'dhaka'), 'opponent gets no revenge-back right');
  now += 12 * 3600000 + 60000; // protection + shield expired
  game.normalize(s, now);
  assert.strictEqual(game.performAction(s, b, 'siege', 'dhaka', tick()).price, 75); // normal siege after protection
  assert.throws(() => game.performAction(s, b, 'revenge', 'dhaka', tick()), (e) => /already used|No revenge back/.test(e.error || ''));
  assert.strictEqual(game.performAction(s, b, 'capture', 'dhaka', tick()).price, 60); // normal capture only
  assert.throws(() => game.performAction(s, a, 'revenge', 'dhaka', tick()), (e) => /already used|No revenge back/.test(e.error || ''));
});

test('non-first owner gets no revenge; first owner right survives third-party capture; migration infers first/used', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2); const c = player(s, 'c', 3);
  [a, b, c].forEach((p) => give(s, p, 1000));
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, b, 'claim', 'gazipur', tick());
  game.performAction(s, c, 'claim', 'narayanganj', tick());
  game.performAction(s, b, 'capture', 'dhaka', tick()); // a first owner gets right
  game.performAction(s, c, 'capture', 'dhaka', tick()); // b is not first: no b right, a right remains
  assert.ok(s.revengeRights.some((r) => r.holderId === 'a' && r.districtId === 'dhaka'));
  assert.ok(!s.revengeRights.some((r) => r.holderId === 'b'));
  assert.throws(() => game.performAction(s, b, 'revenge', 'dhaka', tick()), (e) => /Only the first occupier/.test(e.error || ''));
  const rev = game.performAction(s, a, 'revenge', 'dhaka', tick());
  assert.ok(rev.effects.some((e) => e.kind === 'shout' && /12-hour protection/.test(e.message)));
  assert.throws(() => game.performAction(s, c, 'capture', 'dhaka', tick()), (e) => /Revenge protection/.test(e.error || ''));
  // Legacy state: strip fields, ensureStateShape infers from war log.
  delete s.districts.dhaka.firstOwnerId; delete s.districts.dhaka.revengeUsed;
  delete s.revengeMigrationVersion; // simulate a pre-migration persisted state
  s.revengeRights.push({ id: 'legacy', districtId: 'dhaka', holderId: 'c', expiresAt: now + 3600000, used: false });
  game.ensureStateShape(s, now);
  assert.strictEqual(s.districts.dhaka.firstOwnerId, 'a');
  assert.strictEqual(s.districts.dhaka.revengeUsed, true);
  assert.ok(!s.revengeRights.some((r) => r.id === 'legacy'));
});

test('shield 12h partial (siege +25), 24h absolute, cooldown', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2);
  give(s, a, 1000); give(s, b, 1000);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, b, 'claim', 'gazipur', tick());
  game.performAction(s, a, 'lock', 'dhaka', tick()); // L1 40
  game.performAction(s, a, 'shield12', 'dhaka', tick());
  assert.throws(() => game.performAction(s, b, 'capture', 'dhaka', tick()), (e) => /Shield/.test(e.error || ''));
  const siege = game.performAction(s, b, 'siege', 'dhaka', tick());
  assert.strictEqual(siege.price, 100); // L1 75 + 25 shield surcharge
  const cap = game.performAction(s, b, 'capture', 'dhaka', tick());
  assert.strictEqual(cap.price, 60);
  // 24h absolute
  game.performAction(s, b, 'lock', 'dhaka', tick());
  game.performAction(s, b, 'shield24', 'dhaka', tick());
  assert.throws(() => game.performAction(s, a, 'siege', 'dhaka', tick()), (e) => /24-hour Shield/.test(e.error || ''));
  assert.throws(() => game.performAction(s, a, 'revenge', 'dhaka', tick()), (e) => /Shield/.test(e.error || ''));
  now += 24 * 3600000 + 60000; // shield expired, cooldown 4h starts
  game.normalize(s, now);
  assert.throws(() => game.performAction(s, b, 'shield12', 'dhaka', tick()), (e) => /cooldown/.test(e.error || ''));
});

test('lock upgrade difference 40/20/20, siege window exclusive 30m', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2); const c = player(s, 'c', 3);
  [a, b, c].forEach((p) => give(s, p, 1000));
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, b, 'claim', 'gazipur', tick());
  game.performAction(s, c, 'claim', 'narayanganj', tick());
  assert.strictEqual(game.performAction(s, a, 'lock', 'dhaka', tick()).price, 40);
  assert.strictEqual(game.performAction(s, a, 'lock', 'dhaka', tick()).price, 20);
  assert.strictEqual(game.performAction(s, a, 'lock', 'dhaka', tick()).price, 20);
  assert.strictEqual(s.districts.dhaka.lockLevel, 3);
  assert.strictEqual(game.performAction(s, b, 'siege', 'dhaka', tick()).price, 125); // L3 siege
  assert.throws(() => game.performAction(s, c, 'capture', 'dhaka', tick()), (e) => /siege capture window/.test(e.error || ''));
  assert.throws(() => game.performAction(s, a, 'lock', 'dhaka', tick()), (e) => /siege window/.test(e.error || ''));
  now += 31 * 60000; // window expires
  const cap = game.performAction(s, c, 'capture', 'dhaka', tick());
  assert.strictEqual(cap.price, 60);
});

test('income fractional + 2X Wed-Thu split', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // Tier1 0.20/min
  const before = a.walletMilli;
  const activeFrom = now;
  now += 61 * 60000; // 61 min Saturday normal, Tier1 0.20/min = 12.2 points exact
  activeFor(a, activeFrom, now);
  game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli - before, 12200);
  // Wednesday 2X: 1h = 24 points
  const wed = SAT + 4 * 86400000 + 3600000;
  assert.ok(game.is2x(wed));
  assert.strictEqual(game.incomeMilli(1, wed, wed + 3600000), 24000);
  assert.strictEqual(game.incomeMilli(3, wed, wed + 3600000), 6000);
  // Crossing Tue->Wed midnight splits
  const tueLate = SAT + 4 * 86400000 - 1800000;
  assert.strictEqual(game.incomeMilli(1, tueLate, tueLate + 3600000), 30 * 200 + 30 * 400);
});

test('quiz once/day, 10Q, correct pays, answers not in public state', () => {
  const s = freshState(); const a = player(s, 'a');
  game.startQuiz(s, a, now);
  const pub = game.buildPublicState(s, 'a', now);
  assert.ok(pub.quiz.question);
  assert.strictEqual(pub.quiz.question.correctIndex, undefined);
  let earned = 0;
  for (let i = 0; i < 10; i++) {
    const qid = a.quiz.questionIds[a.quiz.answers.length];
    const q = s.quizBank.find((x) => x.id === qid);
    const r = game.answerQuiz(s, a, q.correctIndex, tick(2000));
    earned += r.earned;
  }
  assert.strictEqual(earned, 100); // Saturday, no 2X
  assert.ok(a.quiz.finished);
  assert.throws(() => game.answerQuiz(s, a, 0, tick()), (e) => /already finished/.test(e.error || ''));
});

test('streak 3d +20, missions claim once', () => {
  const s = freshState(); const a = player(s, 'a');
  give(s, a, 500);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  now += 86400000; game.performAction(s, a, 'shield12', 'dhaka', tick());
  const before = a.walletMilli;
  now += 86400000; game.performAction(s, a, 'lock', 'dhaka', tick());
  assert.strictEqual(a.streak, 3);
  assert.ok(a.walletMilli >= before - 40000 + 20000 - 1); // lock -40, streak +20 (+income)
  const m = game.claimMission(s, a, 'defense-1', tick());
  assert.ok(m.message.includes('+10'));
  assert.throws(() => game.claimMission(s, a, 'defense-1', tick()), (e) => /already claimed/.test(e.error || ''));
});

test('squad division bonus 20/15/15, friendly fire blocked, chat', () => {
  const s = freshState();
  const a = player(s, 'a'); const b = player(s, 'b', 2); const c = player(s, 'c', 3);
  [a, b, c].forEach((p) => give(s, p, 2000));
  game.createSquad(s, a, 'Dhaka Kings', now);
  game.inviteSquad(s, a, { id: 'b', name: 'Pb', username: 'pb' }, now);
  game.inviteSquad(s, a, { id: 'c', name: 'Pc', username: 'pc' }, now);
  game.respondSquad(s, b, a.squadId, true, now);
  game.respondSquad(s, c, a.squadId, true, now);
  // Sylhet division: 4 districts split a/b/c
  game.performAction(s, a, 'claim', 'sylhet', tick());
  game.performAction(s, b, 'claim', 'habiganj', tick());
  game.performAction(s, c, 'claim', 'moulvibazar', tick());
  assert.throws(() => game.performAction(s, a, 'capture', 'habiganj', tick()), (e) => /Squad members/.test(e.error || ''));
  const beforeA = a.walletMilli; const beforeB = b.walletMilli; const beforeC = c.walletMilli;
  game.performAction(s, a, 'claim', 'sunamganj', tick()); // borders sylhet; completes division
  // a: -60 claim +20 captain share (+income/trio possible) ; b/c +15 each
  assert.ok(b.walletMilli - beforeB >= 15000);
  assert.ok(c.walletMilli - beforeC >= 15000);
  assert.ok(a.walletMilli - beforeA >= -60000 + 20000);
  game.squadChat(s, b, 'Great push!', tick());
  const pub = game.buildPublicState(s, 'b', now);
  assert.strictEqual(pub.mySquad.chat.length, 1);
});

test('solo division bonus 50 once, border trio 15 once', () => {
  const s = freshState(); const a = player(s, 'a');
  give(s, a, 2000);
  game.performAction(s, a, 'claim', 'sylhet', tick());
  game.performAction(s, a, 'claim', 'moulvibazar', tick());
  const before = a.walletMilli;
  game.performAction(s, a, 'claim', 'habiganj', tick()); // trio connected
  assert.ok(a.walletMilli - before >= -60000 + 15000);
  assert.ok(a.borderTrioPaid);
  const before2 = a.walletMilli;
  game.performAction(s, a, 'claim', 'sunamganj', tick()); // division complete
  assert.ok(a.walletMilli - before2 >= -60000 + 50000);
  assert.ok(a.divisionPaid.Sylhet);
});

test('underdog after 48h outside top10, discount applied once', () => {
  const s = freshState();
  const players = [];
  for (let i = 0; i < 12; i++) { const p = player(s, `u${i}`, i + 1); give(s, p, i * 10); p.bonusMilli = i * 100000; players.push(p); }
  now = SAT + 49 * 3600000;
  const last = players[0];
  assert.throws(() => game.claimUnderdog(s, players[11], 'credit', now), (e) => /Top 10/.test(e.error || ''));
  game.claimUnderdog(s, last, 'discount', now);
  const r = game.performAction(s, last, 'claim', 'dhaka', tick());
  assert.strictEqual(r.price, 25); // floor(30*0.85)
  assert.strictEqual(last.underdogDiscountPending, false);
  assert.throws(() => game.claimUnderdog(s, last, 'credit', now), (e) => /already used/.test(e.error || ''));
});

test('season reset Saturday: districts/score reset, balance+ledger carry, no weekly 100', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2);
  give(s, a, 500);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, b, 'claim', 'sylhet', tick());
  now = s.season.freezeAt + 1000;
  const { effects } = game.ensureSeason(s, now);
  assert.strictEqual(s.hallOfFame.length, 1);
  assert.strictEqual(s.hallOfFame[0].championName, 'Pa');
  assert.ok(effects.some((e) => e.kind === 'champion-badge' && e.userId === 'a'));
  assert.strictEqual(s.districts.dhaka.ownerId, null);
  const a2 = game.ensurePlayer(s, { id: 'a', name: 'Pa', username: 'pa' }, now);
  assert.ok(a2.walletMilli >= 570000 && a2.walletMilli < 571000, `existing balance carries (570 + first active minutes), got ${a2.walletMilli}; no weekly +100`);
  assert.ok(s.players.b.walletMilli >= 70000 && s.players.b.walletMilli < 71000, 'second existing balance also carries');
  const carriedA = a2.walletMilli; const carriedB = s.players.b.walletMilli;
  game.resetSeason(s, now + 1000, true);
  assert.strictEqual(s.prizes.filter((p) => p.kind === 'district-weekly-auto').length, 1, 'empty carried-player season creates no second weekly reward');
  assert.strictEqual(s.players.a.walletMilli, carriedA, 'second weekly reset carries exact balance, no grant');
  assert.strictEqual(s.players.b.walletMilli, carriedB, 'second weekly reset exact carry for b');
  assert.ok(s.ledger.some((l) => l.userId === 'a' && l.reason === 'Harness grant'), 'point ledger history survives reset');
  assert.strictEqual(game.scoreOf(s, a2), 0, 'season score resets while wallet carries');
  const firstEver = game.ensurePlayer(s, { id: 'newbie', name: 'New', username: 'newbie' }, now);
  assert.strictEqual(firstEver.walletMilli, 100000, 'genuine first-ever player still gets starting 100');
  // idempotent: second ensure does not re-finalize
  game.ensureSeason(s, now + 1000);
  assert.strictEqual(s.hallOfFame.filter((h) => h.championName === 'Pa').length, 1, 'original champion recorded once');
});

test('insufficient balance and double-spend guard (price revalidated)', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // 70 left
  game.performAction(s, a, 'claim', 'gazipur', tick()); // 40 left (empty always 30)
  game.performAction(s, a, 'claim', 'narayanganj', tick()); // +15 border trio
  a.walletMilli = 10000; // exactly 10 pts, shield24 needs 100
  assert.throws(() => game.performAction(s, a, 'shield24', 'dhaka', tick()), (e) => /Not enough/.test(e.error || ''));
  assert.ok(a.walletMilli >= 10000 && a.walletMilli < 11000, `wallet ${a.walletMilli} (10 pts + seconds of income)`);
});

test('treasure district bonus + supply drop', () => {
  const s = freshState(); const a = player(s, 'a');
  const treasureId = game.treasureDistrictId(s, now);
  s.events.push({ id: 'ev1', type: 'supply-drop', label: 'Supply', startsAt: now - 1000, endsAt: now + 3600000 });
  const before = a.walletMilli;
  const r = game.performAction(s, a, 'claim', treasureId, tick());
  assert.ok(r.message.includes('Treasure'));
  assert.ok(r.message.includes('Supply'));
  assert.strictEqual(a.walletMilli - before, -30000 + 30000 + 25000);
});

test('minimized persisted state heals (players/squads/idempotency stripped)', () => {
  // Regression 2026-12-22: Mongoose minimize dropped empty {} containers
  // on first create, so production /state 500d for the first player.
  const s = freshState();
  delete s.players; delete s.squads; delete s.idempotency;
  game.ensureSeason(s, now); // route mutate path
  const a = player(s, 'a');
  const pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.districts.length, 64);
  assert.strictEqual(pub.me.walletPoints, 100);
  assert.deepStrictEqual(s.squads, {});
  assert.deepStrictEqual(s.idempotency, {});
});

test('model keeps empty state containers (minimize:false)', () => {
  const DistrictConquest = require('../models/DistrictConquest');
  const doc = new DistrictConquest({ _id: 'district-conquest-bd', version: 0, state: game.createState(now), updatedAt: now });
  const obj = doc.toObject();
  assert.deepStrictEqual(obj.state.players, {});
  assert.deepStrictEqual(obj.state.squads, {});
  assert.deepStrictEqual(obj.state.idempotency, {});
});

test('fresh state: 64/64 districts unowned, no seeded owners', () => {
  const s = freshState();
  const owned = game.DISTRICTS.filter((d) => s.districts[d.id].ownerId);
  assert.strictEqual(owned.length, 0);
  const a = player(s, 'a');
  const pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.districts.filter((d) => d.ownerId).length, 0);
  assert.strictEqual(pub.me.walletPoints, 100); // starting points
});

test('zero balance: claim blocked in UI state and server, never negative', () => {
  const s = freshState(); const a = player(s, 'a');
  a.walletMilli = 0;
  const pub = game.buildPublicState(s, a.id, now, false);
  const dhaka = pub.districts.find((d) => d.id === 'dhaka');
  const claim = dhaka.actions.find((x) => x.type === 'claim');
  assert.strictEqual(claim.enabled, false);
  assert.strictEqual(claim.affordable, false);
  assert.ok(/Not enough Jela Points\. Need 30, you have 0/.test(claim.reason), claim.reason);
  assert.ok(/Daily Quiz/.test(claim.reason) && /Missions/.test(claim.reason));
  assert.throws(() => game.performAction(s, a, 'claim', 'dhaka', tick()), (e) => /Not enough/.test(e.error || ''));
  assert.strictEqual(s.districts.dhaka.ownerId, null);
  assert.strictEqual(a.walletMilli, 0);
  // Admin-style negative adjustment cannot drive balance below zero.
  assert.throws(() => game.credit(s, a, -10, 'Admin adjustment: test', now, false), (e) => /Not enough/.test(e.error || ''));
  assert.strictEqual(a.walletMilli, 0);
});

test('shield without points: zero/low balance shield12+24 rejected, nothing set', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // 70 left
  a.walletMilli = 0;
  const pub = game.buildPublicState(s, a.id, now, false);
  const dhaka = pub.districts.find((d) => d.id === 'dhaka');
  for (const type of ['shield12', 'shield24']) {
    const act = dhaka.actions.find((x) => x.type === type);
    assert.strictEqual(act.enabled, false, type);
    assert.strictEqual(act.affordable, false, type);
    assert.strictEqual(act.price, type === 'shield12' ? 50 : 100, `${type} price ${act.price}`);
    assert.throws(() => game.performAction(s, a, type, 'dhaka', tick()), (e) => /Not enough/.test(e.error || ''));
  }
  a.walletMilli = 49000; // enough for neither 50 nor 100
  assert.throws(() => game.performAction(s, a, 'shield12', 'dhaka', tick()), (e) => /Not enough/.test(e.error || ''));
  assert.strictEqual(s.districts.dhaka.shieldType, null);
  assert.strictEqual(s.districts.dhaka.shieldExpiresAt, null);
  assert.strictEqual(s.districts.dhaka.pendingShield, null);
  assert.ok(a.walletMilli >= 49000 && a.walletMilli < 50000, `wallet ${a.walletMilli}`);
  // Unknown shield duration/type never prices at 0 / never activates.
  a.walletMilli = 100000;
  assert.throws(() => game.performAction(s, a, 'shield', 'dhaka', tick()), (e) => /Unknown action/.test(e.error || ''));
  assert.throws(() => game.performAction(s, a, 'shield99', 'dhaka', tick()), (e) => /Unknown action/.test(e.error || ''));
  assert.strictEqual(s.districts.dhaka.shieldType, null);
  assert.ok(a.walletMilli >= 100000 && a.walletMilli < 101000, `wallet ${a.walletMilli} (no shield charge)`);
});

test('shield charges exact price and message shows paid + balance', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // 70 left
  const r = game.performAction(s, a, 'shield12', 'dhaka', tick());
  assert.strictEqual(r.price, 50);
  assert.ok(a.walletMilli >= 20000 && a.walletMilli < 21000, `wallet ${a.walletMilli} (20 + 1s income)`);
  assert.ok(/Paid 50 Jela Points/.test(r.message), r.message);
  assert.ok(/Balance: 20 pts/.test(r.message), r.message);
  assert.strictEqual(s.districts.dhaka.shieldType, '12h');
  assert.ok(s.districts.dhaka.shieldExpiresAt > now);
});

test('shield price increase: existing shield unchanged, renewal charges new price', () => {
  const s = freshState(); const a = player(s, 'a');
  give(s, a, 1000);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  // Simulate a shield bought before the price increase.
  s.districts.dhaka.shieldType = '12h';
  s.districts.dhaka.shieldExpiresAt = now + 90 * 60000;
  const expiry = s.districts.dhaka.shieldExpiresAt;
  const pub = game.buildPublicState(s, a.id, now, false);
  const actions = pub.districts.find((d) => d.id === 'dhaka').actions;
  assert.strictEqual(actions.find((x) => x.type === 'shield12').price, 50);
  assert.strictEqual(actions.find((x) => x.type === 'shield24').price, 100);
  assert.strictEqual(s.districts.dhaka.shieldExpiresAt, expiry, 'existing shield expiry unchanged');
  a.walletMilli = 99000;
  assert.throws(() => game.performAction(s, a, 'shield24', 'dhaka', tick()),
    (e) => /Need 100, you have 99/.test(e.error || ''));
  assert.strictEqual(s.districts.dhaka.pendingShield, null);
  a.walletMilli = 100000;
  const renewal = game.performAction(s, a, 'shield24', 'dhaka', tick());
  assert.strictEqual(renewal.price, 100);
  assert.ok(/Paid 100 Jela Points/.test(renewal.message), renewal.message);
  assert.deepStrictEqual(s.districts.dhaka.pendingShield, { type: '24h', startsAt: expiry });
  assert.strictEqual(s.districts.dhaka.shieldExpiresAt, expiry);
});

test('invalid/expired shield never shows in public state', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick());
  // Corrupt/inconsistent persisted shield fields must heal, not display.
  s.districts.dhaka.shieldType = '12h'; s.districts.dhaka.shieldExpiresAt = null;
  game.ensureSeason(s, now);
  let pub = game.buildPublicState(s, a.id, now, false);
  assert.ok(!pub.districts.find((d) => d.id === 'dhaka').shield, 'invalid shield omitted from sparse public state');
  assert.strictEqual(s.districts.dhaka.shieldType, null);
  s.districts.dhaka.shieldType = 'bogus'; s.districts.dhaka.shieldExpiresAt = now + 3600000;
  s.districts.dhaka.pendingShield = { type: 'bogus', startsAt: now };
  game.ensureSeason(s, now);
  pub = game.buildPublicState(s, a.id, now, false);
  assert.ok(!pub.districts.find((d) => d.id === 'dhaka').shield, 'invalid shield omitted from sparse public state');
  assert.strictEqual(s.districts.dhaka.pendingShield, null);
});

test('income adds to balance: Tier3 fractional, repeated reads, exact display fields', () => {
  const s = freshState(); const a = player(s, 'a');
  const t3 = game.DISTRICTS.find((d) => d.tier === 3);
  game.performAction(s, a, 'claim', t3.id, tick()); // 70 left, +0.05/min
  assert.strictEqual(a.walletMilli, 70000);
  // 10 min of 30s state reads: +0.5 pt in milli, integer still 70 —
  // this is why income looked frozen; exact fields must show it.
  for (let i = 0; i < 20; i++) { now += 30000; game.recordIncomeActivity(a, now); game.buildPublicState(s, 'a', now); }
  let pub = game.buildPublicState(s, 'a', now);
  assert.strictEqual(a.walletMilli, 70500);
  assert.strictEqual(pub.me.walletPoints, 70);
  assert.strictEqual(pub.me.walletPointsExact, 70.5);
  assert.strictEqual(pub.me.incomePerMinute, 0.05);
  assert.strictEqual(pub.me.incomePerHour, 3);
  assert.ok(pub.me.nextPointAt > now && pub.me.nextPointAt <= now + 11 * 60000, 'next +1 ETA ~10m');
  // Repeated reads at same instant: no double, no loss.
  game.buildPublicState(s, 'a', now); game.buildPublicState(s, 'a', now);
  assert.strictEqual(a.walletMilli, 70500);
  // 60 min total from claim: +3 pts. 24h total: +72 pts (no midnight loss).
  const activeFrom = now; now += 50 * 60000; activeFor(a, activeFrom, now); pub = game.buildPublicState(s, 'a', now);
  assert.strictEqual(a.walletMilli, 73000);
  const activeFrom2 = now; now += 23 * 3600000; activeFor(a, activeFrom2, now); pub = game.buildPublicState(s, 'a', now);
  assert.strictEqual(a.incomeMilli, 72000);
  assert.strictEqual(pub.me.incomeEarnedPoints, 72);
});

test('accrued income is spendable; missing lastSettleAt heals', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // Tier1, 70 left
  game.credit(s, a, -70, 'Harness spend', now, false, true); // spent everything via ledger; income must refill
  const activeFrom = now; now += 250 * 60000; activeFor(a, activeFrom, now); // Tier1 0.20/min * 250 = 50 pts
  const r = game.performAction(s, a, 'shield12', 'dhaka', now); // costs 50
  assert.strictEqual(r.price, 50);
  assert.strictEqual(a.walletMilli, 0);
  // Corrupt/missing settle timestamp must not silently kill income.
  delete a.lastSettleAt; delete a.incomeMilli;
  game.ensureSeason(s, now);
  assert.ok(Number.isFinite(a.lastSettleAt));
  const activeFrom2 = now; now += 60 * 60000; activeFor(a, activeFrom2, now); game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, 12000); // Tier1 1h active = 12
});

test('route response keeps public me: hero = ledger = ranking player', () => {
  // Regression 2026-12-23: mutate() returned the internal player as
  // `me`, overwriting buildPublicState's public me, then handle()
  // stripped it. Hero showed "? Player / 0 pts / 0 districts" while
  // ledger + ranking (top-level) kept crediting points.
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'harness-dummy';
  const route = require('../routes/districtConquest');
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // 70 left, Tier1
  // Quiz credit is spendable wallet, not score-only.
  game.startQuiz(s, a, now);
  const q = s.quizBank.find((x) => x.id === a.quiz.questionIds[0]);
  const qr = game.answerQuiz(s, a, q.correctIndex, tick(2000));
  assert.strictEqual(qr.earned, 10); // Saturday, no 2X
  const activeFrom = now; now += 60 * 60000; activeFor(a, activeFrom, now); // Tier1 active income 1h = +12 spendable
  const pub = game.buildPublicState(s, a.id, now, false);
  const body = route.shapeResponse(route.wrapResult(pub, s, a, { id: 'a' }));
  assert.ok(body.me, 'public me must reach the client');
  assert.strictEqual(body.me.name, 'Pa');
  assert.strictEqual(body.me.walletMilli, a.walletMilli);
  assert.ok(body.me.walletPointsExact >= 92 && body.me.walletPointsExact < 92.1,
    `hero balance ${body.me.walletPointsExact} (70 + quiz 10 + income 12)`);
  assert.strictEqual(body.me.districts.length, 1);
  assert.ok(body.me.incomePerMinute > 0);
  // Ledger latest balance == hero wallet; ranking row is same player.
  assert.strictEqual(body.ledger[0].balanceMilli, body.me.walletMilli);
  assert.ok(body.ledger.some((l) => l.reason === 'Daily quiz' && l.changeMilli === 10000));
  assert.ok(body.ledger.some((l) => l.reason === 'District income' && l.changeMilli > 0));
  const row = body.players.find((p) => p.id === 'a');
  assert.strictEqual(row.name, body.me.name);
  assert.strictEqual(row.districts, 1);
  assert.strictEqual(row.score, body.me.score);
  // Internal fields never leak to the client.
  assert.strictEqual(body._state, undefined);
  assert.strictEqual(body._me, undefined);
  assert.strictEqual(body._user, undefined);
  assert.strictEqual(body.effects, undefined);
});

test('rival capture: districts 0 but balance preserved in public me', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2);
  give(s, b, 500);
  game.performAction(s, a, 'claim', 'dhaka', tick()); // a: 70 left
  game.performAction(s, b, 'claim', 'gazipur', tick());
  game.performAction(s, b, 'capture', 'dhaka', tick());
  const pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.me.districts.length, 0);
  assert.ok(pub.me.walletPointsExact >= 70 && pub.me.walletPointsExact < 71,
    `balance preserved after losing district: ${pub.me.walletPointsExact}`);
  assert.strictEqual(pub.me.name, 'Pa');
});

test('admin panel specials: boss/gift bonus once, setter gets no bonus, announcement expiry', () => {
  const s = freshState(); const admin = player(s, 'admin'); const a = player(s, 'a', 2); const b = player(s, 'b', 3);
  game.adminControl(s, admin, { action: 'announcement', text: 'Hello players', hours: 1 }, tick());
  assert.strictEqual(game.buildPublicState(s, a.id, now, false).announcement.text, 'Hello players');
  now += 2 * 3600000; game.normalize(s, now);
  assert.strictEqual(s.announcement, null);
  game.adminControl(s, admin, { action: 'boss-set', districtId: 'dhaka', bonus: 100 }, tick());
  const before = a.walletMilli;
  const r = game.performAction(s, a, 'claim', 'dhaka', tick());
  assert.ok(/Boss District bonus \+100/.test(r.message), r.message);
  assert.strictEqual(a.walletMilli, before - 30000 + 100000);
  assert.strictEqual(s.boss, null); // once only
  game.adminControl(s, admin, { action: 'gift-schedule', districtId: 'sylhet', bonus: 50, startsInMinutes: 0 }, tick());
  const bb = b.walletMilli;
  const gr = game.performAction(s, b, 'claim', 'sylhet', tick());
  assert.ok(/Gift Drop bonus \+50/.test(gr.message), gr.message);
  assert.strictEqual(b.walletMilli, bb - 30000 + 50000);
  assert.ok(s.giftDrop.claimedBy === 'b');
  // Setter capturing own boss: no bonus (fair, no free admin points).
  game.adminControl(s, admin, { action: 'boss-set', districtId: 'khulna', bonus: 100 }, tick());
  const ab = admin.walletMilli;
  const ar = game.performAction(s, admin, 'claim', 'khulna', tick());
  assert.ok(/no bonus/.test(ar.message), ar.message);
  assert.strictEqual(admin.walletMilli, ab - 30000);
  assert.ok(s.audit.length >= 4, 'admin actions audit-logged');
});

test('admin: freeze blocks earn/spend/claim, warn, remove points, unfreeze', () => {
  const s = freshState(); const admin = player(s, 'admin'); const a = player(s, 'a', 2);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.adminControl(s, admin, { action: 'player-warn', targetId: 'a', reason: 'Suspicious activity' }, tick());
  assert.strictEqual(a.warnings.length, 1);
  game.adminControl(s, admin, { action: 'player-freeze', targetId: 'a', reason: 'Cheat review' }, tick());
  assert.throws(() => game.performAction(s, a, 'shield12', 'dhaka', tick()), (e) => /frozen/i.test(e.error || ''));
  assert.throws(() => game.startQuiz(s, a, tick()), (e) => /frozen/i.test(e.error || ''));
  const bal = a.walletMilli; now += 3600000; game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, bal); // no income while frozen
  game.adminControl(s, admin, { action: 'player-remove-points', targetId: 'a', points: 20, reason: 'Cheat points removed' }, tick());
  assert.strictEqual(a.walletMilli, bal - 20000);
  game.adminControl(s, admin, { action: 'player-unfreeze', targetId: 'a' }, tick());
  assert.strictEqual(a.frozen, null);
  assert.throws(() => game.adminControl(s, admin, { action: 'player-freeze', targetId: 'admin', reason: 'x' }, tick()), (e) => /yourself/.test(e.error || ''));
  assert.throws(() => game.adminControl(s, admin, { action: 'player-adjust', targetId: 'admin', points: 100, reason: 'x' }, tick()), (e) => /own/.test(e.error || ''));
});

test('admin: division war scoring/badge, prize manual no auto RP, quiz manager, economy clamp, schedule', () => {
  const s = freshState(); const admin = player(s, 'admin'); const a = player(s, 'a', 2);
  game.adminControl(s, admin, { action: 'division-war-start', hours: 48 }, tick());
  game.performAction(s, a, 'claim', 'dhaka', tick()); // Dhaka division
  const scores = game.divisionWarScores(s);
  assert.strictEqual(scores[0].name, 'Dhaka');
  const stop = game.adminControl(s, admin, { action: 'division-war-stop' }, tick());
  assert.ok(stop.effects.some((e) => e.kind === 'division-badge' && e.userId === 'a'));
  assert.strictEqual(s.divisionWar.winningDivision, 'Dhaka');
  const prize = game.adminControl(s, admin, { action: 'prize-select', targetId: 'a', rp: 50 }, tick());
  assert.ok(/pending manual RP/.test(prize.message), prize.message);
  assert.strictEqual(s.prizes[0].status, 'pending-manual');
  game.adminControl(s, admin, { action: 'quiz-add', text: 'Test Q?', options: ['1', '2', '3', '4'], correctIndex: 2, category: 'Test', difficulty: 'Hard' }, tick());
  const added = s.quizBank[s.quizBank.length - 1];
  assert.strictEqual(added.difficulty, 'Hard');
  game.adminControl(s, admin, { action: 'quiz-toggle', questionId: added.id, active: false }, tick());
  assert.strictEqual(added.active, false);
  game.adminControl(s, admin, { action: 'economy', treasureBonus: 9999, supplyBonus: -5, bossBonus: 1, giftBonus: 9999 }, tick());
  assert.deepStrictEqual(s.economy, { treasureBonus: 100, supplyBonus: 0, bossBonus: 10, giftBonus: 200 });
  game.adminControl(s, admin, { action: 'schedule', kind: 'treasure', districtId: 'sylhet', startsInMinutes: 30 }, tick());
  now += 31 * 60000; game.normalize(s, now);
  assert.strictEqual(s.treasureOverride.districtId, 'sylhet');
  const ov = game.buildAdminOverview(s, now);
  assert.ok(ov.economy.players >= 2 && ov.championPreview.length && ov.resetPreview && ov.quizBank.length > 36);
});

test('anti-cheat audit flags + auto-freeze only on impossible mismatch', () => {
  const s = freshState(); const a = player(s, 'a'); const b = player(s, 'b', 2);
  give(s, a, 500); give(s, b, 500);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, a, 'claim', 'narayanganj', tick()); // border for later normal captures
  game.performAction(s, b, 'claim', 'gazipur', tick());
  for (let i = 0; i < 4; i++) {
    const attacker = i % 2 === 0 ? b : a;
    if (i > 0) now += 12 * 3600000 + 60000; // revenge protection expiry
    game.performAction(s, attacker, i === 1 ? 'revenge' : 'capture', 'dhaka', tick(60000));
  }
  const flags = game.auditPlayers(s, now);
  assert.ok(flags.some((f) => /funnel/.test(f.reason)), JSON.stringify(flags));
  assert.strictEqual(a.frozen, null); // mere flag never auto-freezes
  // Impossible: wallet changed without ledger (console/DB tamper simulation).
  a.walletMilli += 999000;
  const fx = game.securitySweep(s, tick());
  assert.ok(a.frozen && a.frozen.auto, 'impossible mismatch auto-freezes');
  assert.ok(fx.some((e) => e.kind === 'notify' && e.userId === 'a'));
  assert.ok(s.audit.some((x) => x.action === 'player:auto-freeze'));
});

test('console tamper has zero effect: price/balance/owner/score/quiz from client ignored', () => {
  const s = freshState(); const a = player(s, 'a');
  a.walletMilli = 10000; // real server balance 10 (ledger-adjusted below)
  game.credit(s, a, 0, 'noop', now, false, true);
  // Tampered client payload fields are simply not inputs to the engine:
  // route passes only type+districtId+idempotencyKey, session user is DB.
  const tampered = { type: 'claim', districtId: 'dhaka', price: 0, balance: 999999, walletMilli: 999999000, ownerId: 'a', score: 99999, income: 99999 };
  assert.throws(() => game.performAction(s, a, tampered.type, tampered.districtId, tick()),
    (e) => /Not enough Jela Points\. Need 30/.test(e.error || ''));
  assert.strictEqual(s.districts.dhaka.ownerId, null); // tampered owner ignored
  // Editing a public-state copy (console/React props) changes nothing server-side.
  const pub = game.buildPublicState(s, a.id, now, false);
  pub.me.walletMilli = 999999000; pub.me.walletPointsExact = 999999;
  pub.districts.find((d) => d.id === 'dhaka').ownerId = 'a';
  const pub2 = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub2.me.walletMilli, a.walletMilli);
  assert.ok(!pub2.districts.find((d) => d.id === 'dhaka').ownerId, 'tampered owner ignored; empty owner omitted');
  // Quiz: correct answer never in public payload, retry after finish blocked.
  const b = player(s, 'b', 2);
  game.startQuiz(s, b, tick());
  const pubQ = game.buildPublicState(s, b.id, now, false).quiz.question;
  assert.ok(pubQ && pubQ.correctIndex === undefined, 'quiz answer must not leak');
  for (let i = 0; i < 10; i++) {
    const q = s.quizBank.find((x) => x.id === b.quiz.questionIds[b.quiz.answers.length]);
    game.answerQuiz(s, b, q.correctIndex, tick(2000));
  }
  assert.throws(() => game.answerQuiz(s, b, 0, tick(2000)), (e) => /already finished/.test(e.error || ''));
  // Income spam-read: repeated settles at same time add nothing extra.
  const c = player(s, 'c', 3);
  game.performAction(s, c, 'claim', 'khulna', tick());
  now += 3600000;
  game.settlePlayer(s, c, now); const once = c.walletMilli;
  for (let i = 0; i < 20; i++) game.settlePlayer(s, c, now);
  assert.strictEqual(c.walletMilli, once);
  // Double-spend: two paid actions, balance only covers one.
  const d = player(s, 'd', 4);
  game.performAction(s, d, 'claim', 'sylhet', tick()); // 70 left
  game.credit(s, d, -40, 'Harness spend', now, false, true); // 30 left
  assert.throws(() => game.performAction(s, d, 'shield24', 'sylhet', tick(60000)),
    (e) => /Not enough/.test(e.error || '')); // second spend cannot reuse same points
  assert.ok(d.walletMilli >= 0, 'balance never negative');
});

test('admin controls are in Admin Panel, not on game page', () => {
  const fs = require('fs'); const path = require('path');
  const gamePage = fs.readFileSync(path.join(__dirname, '../../pages/DistrictConquest.tsx'), 'utf8');
  const adminPanel = fs.readFileSync(path.join(__dirname, '../../pages/AdminPanel.tsx'), 'utf8');
  assert.ok(!gamePage.includes('AdminTab'), 'game page must have no admin tab');
  assert.ok(!gamePage.includes('/admin/'), 'game page must call no admin endpoints');
  assert.ok(adminPanel.includes('DistrictConquestAdmin'), 'Admin Panel hosts District Conquest controls');
  const permissions = fs.readFileSync(path.join(__dirname, '../../services/permissions.ts'), 'utf8');
  assert.ok(permissions.includes("district: ['game.manage']"), 'tab permission-hidden by game.manage');
  // Tab findability (2026-12-23: user could not find it on phone — 9th
  // of 23 tabs, off-screen in the scrolling strip): header shortcut +
  // dashboard card, both gated by the same tabVisibleFor check, admin
  // role always passes tabVisibleFor, swipe hint on mobile.
  assert.ok(adminPanel.includes("tabVisibleFor(me, 'district')"), 'district shortcut gated by tab visibility');
  assert.ok(adminPanel.includes('District Conquest — Admin Control'), 'dashboard quick card present');
  assert.ok(adminPanel.includes('swipe sideways'), 'mobile swipe hint present');
  assert.ok(adminPanel.includes("if (user.role === 'admin') return true;"), 'admin always sees every tab');
  // PC visibility (2026-12-23: "Pc te admin tools dekhay na" — desktop
  // sidebar had no staff entry; only Home gear/tile existed). Sidebar
  // bottom now carries Admin Tools (admin) + Moderator Tools (staff),
  // labels expanded, icon+title collapsed/tablet; district header
  // button never shrinks/clips at any width.
  const layout = fs.readFileSync(path.join(__dirname, '../../components/Layout.tsx'), 'utf8');
  assert.ok(layout.includes("user.role === 'admin'") && layout.includes('Admin Tools'), 'PC sidebar Admin Tools entry for admin');
  assert.ok(layout.includes("navigate('/admin')") && layout.includes("navigate('/mod-tools')"), 'sidebar staff entries route correctly');
  assert.ok(layout.includes('Moderator Tools'), 'PC sidebar Moderator Tools entry for staff');
  assert.ok(adminPanel.includes('shrink-0 whitespace-nowrap min-h-[44px]'), 'district header button not squeezed on PC/mobile');
});


test('1000 Bangladesh quiz questions: bank quality + merge preserves admin edits', () => {
  const bank = game.QUIZ_SEED;
  assert.strictEqual(bank.length, 1000, 'total quiz bank is exactly 1000');
  const texts = new Set(); const ids = new Set();
  const byCategory = {}; const byDifficulty = {}; const byCorrect = [0, 0, 0, 0];
  for (const q of bank) {
    assert.ok(q.id && !ids.has(q.id), `unique id ${q.id}`); ids.add(q.id);
    const key = q.text.trim().toLowerCase().replace(/\s+/g, ' ');
    assert.ok(!texts.has(key), `duplicate question: ${q.text}`); texts.add(key);
    assert.strictEqual(q.options.length, 4, q.text);
    assert.strictEqual(new Set(q.options.map((o) => String(o).trim().toLowerCase())).size, 4, q.text);
    assert.ok(Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex <= 3, q.text);
    assert.ok(q.category && ['Easy', 'Normal', 'Hard'].includes(q.difficulty), q.text);
    byCategory[q.category] = (byCategory[q.category] || 0) + 1;
    byDifficulty[q.difficulty] = (byDifficulty[q.difficulty] || 0) + 1;
    byCorrect[q.correctIndex]++;
  }
  assert.ok(Object.keys(byCategory).length >= 15, JSON.stringify(byCategory));
  for (const c of ['Geography', 'History', 'Liberation War', 'Culture', 'Sports', 'Agriculture']) assert.ok(byCategory[c] >= 20, c);
  for (const d of ['Easy', 'Normal', 'Hard']) assert.ok(byDifficulty[d] >= 150, d);
  for (const n of byCorrect) assert.ok(n >= 200 && n <= 300, `correctIndex balanced: ${byCorrect}`);
  // Existing production state: old 36 seed, one admin-edited, one
  // disabled, one custom. Merge adds the rest, preserves all three.
  const s = freshState();
  delete s.quizSeedVersion; // simulate a pre-1000 persisted state
  s.quizBank = bank.slice(0, 36).map((q) => ({ ...q, options: [...q.options] }));
  s.quizBank[0] = { ...s.quizBank[0], text: 'Admin edited question?', options: ['A', 'B', 'C', 'D'], correctIndex: 2 };
  s.quizBank[1] = { ...s.quizBank[1], active: false };
  s.quizBank.push({ id: 'custom_1', text: 'Admin custom question?', options: ['A', 'B', 'C', 'D'], correctIndex: 1, category: 'Custom', difficulty: 'Hard', active: true });
  game.ensureStateShape(s, now);
  assert.strictEqual(s.quizBank.length, 1001, '1000 seed + 1 custom');
  assert.strictEqual(s.quizBank.find((q) => q.id === 'seed_1').text, 'Admin edited question?');
  assert.strictEqual(s.quizBank.find((q) => q.id === 'seed_2').active, false);
  assert.ok(s.quizBank.some((q) => q.id === 'custom_1'));
  game.ensureStateShape(s, now); // idempotent, no duplicates on re-load
  assert.strictEqual(s.quizBank.length, 1001);
  // Daily quiz: 10 unique, answer never in public payload.
  const a = player(s, 'quiz1000', 9);
  game.startQuiz(s, a, tick());
  assert.strictEqual(a.quiz.questionIds.length, 10);
  assert.strictEqual(new Set(a.quiz.questionIds).size, 10);
  const pub = game.buildPublicState(s, a.id, now, false);
  assert.ok(pub.quiz.question && pub.quiz.question.correctIndex === undefined, 'answer must not leak');
  assert.ok(!JSON.stringify(pub.quiz).includes('correctIndex'), 'no correctIndex anywhere in public quiz');
});

test('Daily Quiz: 1 minute deadline, stale answer guard and timeout skip', () => {
  const s = freshState();
  const a = player(s, 'quiz60', 9);
  const t0 = tick();
  game.startQuiz(s, a, t0);
  assert.strictEqual(game.QUIZ_QUESTION_MS, 60 * 1000, 'question time is exactly 60 seconds');
  assert.strictEqual(game.QUIZ_ANSWER_GRACE_MS, 5 * 1000, 'only a short arrival grace after the visible minute');
  assert.strictEqual(a.quiz.questionStartedAt, t0);
  let pub = game.buildPublicState(s, a.id, t0 + 1000, false);
  assert.strictEqual(pub.quiz.questionTimeMs, 60000);
  assert.strictEqual(pub.quiz.deadlineAt, t0 + 60000, 'public countdown deadline is start + 1 minute');
  assert.ok(pub.quiz.question && pub.quiz.question.correctIndex === undefined, 'correct answer still hidden');

  const firstId = a.quiz.questionIds[0];
  const first = s.quizBank.find((q) => q.id === firstId);
  // Refresh/re-entry inside the minute keeps the original deadline.
  game.startQuiz(s, a, t0 + 30000);
  assert.strictEqual(a.quiz.questionStartedAt, t0, 'refresh does not reset/extend the minute');
  assert.throws(
    () => game.answerQuiz(s, a, first.correctIndex, t0 + 30000, 'stale-question', 0),
    (err) => err.status === 409 && /already moved on/.test(err.error),
    'a lost-response retry cannot answer the wrong question',
  );
  assert.strictEqual(a.quiz.answers.length, 0, 'stale retry does not advance');
  const answered = game.answerQuiz(s, a, first.correctIndex, t0 + 31000, firstId, 0);
  assert.strictEqual(answered.ok, true);
  assert.strictEqual(a.quiz.answers.length, 1, 'next question is ready/re-enabled');
  assert.strictEqual(a.quiz.questionStartedAt, t0 + 31000 + game.QUIZ_FEEDBACK_MS, 'next minute starts after brief feedback');
  pub = game.buildPublicState(s, a.id, t0 + 32000, false);
  assert.strictEqual(pub.quiz.startsAt, t0 + 31000 + game.QUIZ_FEEDBACK_MS);
  assert.strictEqual(pub.quiz.deadlineAt, t0 + 31000 + game.QUIZ_FEEDBACK_MS + 60000, 'feedback does not eat next minute');

  // Explicit timeout skip is rejected before 60s and accepted at 60s.
  const secondId = a.quiz.questionIds[1];
  assert.throws(
    () => game.answerQuiz(s, a, -1, t0 + 31000 + game.QUIZ_FEEDBACK_MS + 59999, secondId, 1),
    (err) => /still has time left/.test(err.error),
  );
  const skipped = game.answerQuiz(s, a, -1, t0 + 31000 + game.QUIZ_FEEDBACK_MS + 60000, secondId, 1);
  assert.strictEqual(skipped.correct, false);
  assert.strictEqual(skipped.timedOut, true);
  assert.strictEqual(skipped.wrong, true, 'timeout counts as wrong');
  assert.strictEqual(skipped.earned, 0);
  assert.strictEqual(a.quiz.answers[1].wrong, true);
  assert.strictEqual(a.quiz.answers.length, 2, 'timeout advances to next question');

  // A tap just before the deadline may arrive inside the 5s grace;
  // after that, a real option is timed out and does not score/advance.
  const thirdId = a.quiz.questionIds[2];
  const third = s.quizBank.find((q) => q.id === thirdId);
  const thirdStart = a.quiz.questionStartedAt;
  const grace = game.answerQuiz(s, a, third.correctIndex, thirdStart + 64000, thirdId, 2);
  assert.strictEqual(grace.correct, true, 'answer arriving in grace still counts');
  const fourthId = a.quiz.questionIds[3];
  const fourth = s.quizBank.find((q) => q.id === fourthId);
  const fourthStart = a.quiz.questionStartedAt;
  const late = game.answerQuiz(s, a, fourth.correctIndex, fourthStart + 65001, fourthId, 3);
  assert.strictEqual(late.correct, false, 'late real option does not score');
  assert.strictEqual(late.timedOut, true);
  assert.strictEqual(a.quiz.answers.length, 4, 'late option records that one question as timed out');
});

test('Daily Quiz: answer state advances once; slow-network abort guards in client/server', () => {
  const s = freshState();
  const a = player(s, 'quiznet', 9);
  const t0 = tick();
  game.startQuiz(s, a, t0);
  const firstId = a.quiz.questionIds[0];
  const first = s.quizBank.find((q) => q.id === firstId);
  const answered = game.answerQuiz(s, a, first.correctIndex, t0 + 1000, firstId, 0);
  const pub = game.buildPublicState(s, a.id, t0 + 1000, false);
  assert.strictEqual(answered.correct, true);
  assert.strictEqual(pub.quiz.currentIndex, 1, 'same-response state is already on the next question');
  assert.strictEqual(pub.quiz.correct, 1);
  assert.strictEqual(pub.quiz.earned, answered.earned);
  assert.ok(pub.quiz.question && pub.quiz.question.id === a.quiz.questionIds[1], 'next question ready without a second fetch');
  // A retry of the landed answer (lost response) cannot score twice.
  assert.throws(
    () => game.answerQuiz(s, a, first.correctIndex, t0 + 2000, firstId, 0),
    (err) => err.status === 409 && /already moved on/.test(err.error),
  );
  assert.strictEqual(a.quiz.correct, 1, 'duplicate retry does not double-score');
  assert.strictEqual(a.quiz.answers.length, 1);

  const fs = require('fs'); const path = require('path');
  const page = fs.readFileSync(path.join(__dirname, '../../pages/DistrictConquest.tsx'), 'utf8');
  const route = fs.readFileSync(path.join(__dirname, '../routes/districtConquest.js'), 'utf8');
  assert.ok(!/controller\.abort\(\), 15000/.test(page), 'no 15s abort that kills slow Render responses');
  assert.ok((page.match(/controller\.abort\(\), (?:opts\.timeoutMs \|\| )?45000/g) || []).length >= 2, 'state load and POST allow 45s');
  assert.ok(!/await fetchState\(true\)/.test(page), 'post never blocks Checking on a second state fetch');
  assert.ok(/Network error\. Checking the latest game state/.test(page), 'network failure reconciles state with actionable retry text');
  assert.ok(/signal is aborted/.test(page) === false, 'raw abort message is not shown');
  assert.ok(/The game server took too long to respond/.test(page), 'abort maps to friendly retry error');
  assert.ok(/fetchInFlightRef/.test(page) && /stateSeqRef/.test(page), 'state fetch deduped and stale GET cannot roll back answer state');
  assert.ok(/patch: game\.buildQuizPatch\(state, me, now\)/.test(route), 'quiz start/answer return lightweight patch in same response');
  assert.ok(!/quiz\/(?:start|answer)[\s\S]{0,500}buildPublicState/.test(route), 'quiz tap does not return full game state');
});

test('Weekly winner: pending auto-reward, duplicate finalize/reset, no winner', () => {
  const s = freshState();
  const a = player(s, 'weeklywin', 9);
  const b = player(s, 'weeklysecond', 1);
  give(s, a, 500); give(s, b, 100);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  const seasonId = s.season.id;
  const fin = game.adminControl(s, { id: 'admin', name: 'Admin' }, { action: 'season-freeze' }, tick());
  const rewardFx = fin.effects.filter((e) => e.kind === 'district-weekly-reward');
  assert.strictEqual(rewardFx.length, 1, 'one weekly reward effect');
  assert.deepStrictEqual(rewardFx[0].reward, { rp: 2, goldenBalls: 2, plusses: 10 });
  assert.strictEqual(rewardFx[0].userId, a.id);
  const prize = s.prizes.find((p) => p.kind === 'district-weekly-auto');
  assert.ok(prize && prize.status === 'pending-auto' && prize.rp === 2 && prize.goldenBalls === 2 && prize.plusses === 10);
  assert.strictEqual(s.hallOfFame.filter((h) => h.seasonId === seasonId).length, 1);
  assert.ok(fin.effects.some((e) => e.kind === 'shout' && /\+2 RP, \+2 Golden Balls and \+10 Plusses/.test(e.message)));
  assert.ok(fin.effects.some((e) => e.kind === 'notify' && /Weekly winner reward added/.test(e.message)));
  assert.ok(fin.effects.some((e) => e.kind === 'champion-badge'), 'champion badge preserved');
  assert.strictEqual(a.championFrame, true, 'champion frame preserved');

  const again = game.adminControl(s, { id: 'admin', name: 'Admin' }, { action: 'champion-ceremony' }, tick());
  assert.strictEqual(again.effects.filter((e) => e.kind === 'district-weekly-reward').length, 1, 'retry re-offers pending reward only');
  assert.strictEqual(again.effects.filter((e) => e.kind === 'shout' || e.kind === 'notify').length, 0, 'duplicate ceremony does not re-shout/notify');
  assert.strictEqual(s.hallOfFame.filter((h) => h.seasonId === seasonId).length, 1, 'duplicate finalize does not duplicate Hall of Fame');
  assert.strictEqual(s.prizes.filter((p) => p.kind === 'district-weekly-auto' && p.seasonId === seasonId).length, 1);

  // Admin manual extra prize stays separate; auto status cannot be toggled.
  const manual = game.adminControl(s, { id: 'admin', name: 'Admin' }, { action: 'prize-select', targetId: a.id, rp: 5 }, tick());
  assert.ok(manual.message.includes('separate from the weekly winner auto-reward'));
  assert.strictEqual(s.prizes.filter((p) => p.kind === 'manual-extra').length, 1);
  assert.throws(
    () => game.adminControl(s, { id: 'admin', name: 'Admin' }, { action: 'prize-status', prizeId: prize.id }, tick()),
    (err) => /system-controlled/.test(err.error),
  );

  game.adminControl(s, { id: 'admin', name: 'Admin' }, { action: 'season-reset', confirm: true }, tick());
  assert.strictEqual(game.pendingWeeklyRewardEffects(s).length, 1, 'pending reward survives reset for retry');
  assert.strictEqual(s.hallOfFame.filter((h) => h.seasonId === seasonId).length, 1);
  assert.ok(s.announcement && /Weekly reward/.test(s.announcement.text), 'champion announcement survives reset');

  const empty = freshState();
  const noWinner = game.adminControl(empty, { id: 'admin', name: 'Admin' }, { action: 'season-freeze' }, tick());
  assert.strictEqual(noWinner.effects.filter((e) => e.kind === 'district-weekly-reward').length, 0, 'no valid winner = no reward');
  assert.strictEqual(empty.prizes.length, 0);
});

test('economy: active earns, idle >5m/offline paused, resume no backfill', () => {
  const s = freshState(); const a = player(s, 'activeincome');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // Tier1 0.20/min, 70 left
  const claimAt = now;
  // Active for 10 minutes (interaction at least every 5m): +2.0 pts.
  activeFor(a, claimAt, claimAt + 10 * 60000);
  now = claimAt + 10 * 60000;
  game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, 72000, 'active 10m Tier1 earns 2 pts');
  let pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.me.incomeActive, true);
  assert.strictEqual(pub.me.incomePaused, false);
  assert.strictEqual(pub.me.incomePerMinute, 0.2);

  // Last interaction was at claim+10m, so earning window ends +15m.
  // Settling at +30m pays only the final 5 active minutes (+1), never
  // the 15 idle minutes after it.
  now = claimAt + 30 * 60000;
  game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, 73000, 'idle excess earns 0');
  pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.me.incomePaused, true, 'UI state shows income paused');
  assert.strictEqual(pub.me.incomePerMinute, 0, 'paused rate is not promised as current income');
  assert.strictEqual(pub.me.incomeRatePerMinute, 0.2, 'potential active rate remains visible');

  // Return active at +40m: resume from return only. Ten active minutes
  // pays +2; the +30m..+40m offline/idle gap pays nothing.
  const resumeAt = claimAt + 40 * 60000;
  activeFor(a, resumeAt, resumeAt + 10 * 60000);
  now = resumeAt + 10 * 60000;
  game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, 75000, 'resume earns from return, no backfill');

  // Explicit offline closes the window immediately, even inside 5m.
  const offlineAt = now + 60000;
  game.recordIncomeActivity(a, now);
  game.recordIncomeOffline(a, offlineAt);
  now = offlineAt + 10 * 60000;
  game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, 75200, 'only 1m before explicit offline earns; offline gap earns 0');

  // Heartbeat window helper: active extends, idle heartbeat does not,
  // offline truncates. This is the server presence signal used site-wide.
  const { districtIncomeWindowsForHeartbeat } = require('../utils/hourlyOnlineReward');
  const t0 = claimAt;
  let windows = districtIncomeWindowsForHeartbeat({}, t0, { activeInteraction: true });
  assert.deepStrictEqual(windows, [{ from: t0, until: t0 + 5 * 60000 }]);
  windows = districtIncomeWindowsForHeartbeat({ districtIncomeWindows: windows }, t0 + 4 * 60000, { activeInteraction: true });
  assert.deepStrictEqual(windows, [{ from: t0, until: t0 + 9 * 60000 }], 'continued activity extends one merged window');
  windows = districtIncomeWindowsForHeartbeat({ districtIncomeWindows: windows }, t0 + 8 * 60000, { activeInteraction: false });
  assert.deepStrictEqual(windows, [{ from: t0, until: t0 + 9 * 60000 }], 'idle heartbeat does not extend income');
  windows = districtIncomeWindowsForHeartbeat({ districtIncomeWindows: windows }, t0 + 6 * 60000, { offline: true });
  assert.deepStrictEqual(windows, [{ from: t0, until: t0 + 6 * 60000 }], 'offline closes window immediately');

  const fs = require('fs'); const path = require('path');
  const page = fs.readFileSync(path.join(__dirname, '../../pages/DistrictConquest.tsx'), 'utf8');
  const route = fs.readFileSync(path.join(__dirname, '../routes/districtConquest.js'), 'utf8');
  assert.ok(page.includes('Income paused'), 'paused income state visible');
  assert.ok(page.includes('at 5 minutes you become Idle and income pauses'), 'rules state 5-minute idle pause');
  assert.ok(!page.includes('even while you are offline'), 'offline income copy removed');
  assert.ok(page.includes('balance carries into the next week'), 'weekly carry copy visible');
  assert.ok(route.includes('activity: false'), 'state poll does not count as activity');
  assert.ok(route.includes('syncAllIncomeActivity'), 'finalize/admin settle syncs all active windows');
  assert.ok(page.includes('recentPointRows'), 'same-minute income rows grouped for Recent points display');
  assert.ok(page.includes('idle 5m+/offline'), 'paused copy states 5-minute idle threshold');
});

test('economy boundary: earning at 4:59, paused at 5:00 idle', () => {
  const s = freshState(); const a = player(s, 'boundaryincome');
  game.performAction(s, a, 'claim', 'dhaka', tick());
  const claimAt = now;
  game.recordIncomeActivity(a, claimAt); // route stamps real game action activity
  now = claimAt + 5 * 60000 - 1000;
  let pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.me.incomeActive, true, '4:59 after interaction still earning');
  assert.strictEqual(pub.me.incomePaused, false);
  now = claimAt + 5 * 60000;
  pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.me.incomeActive, false, '5:00 idle pauses earning');
  assert.strictEqual(pub.me.incomePaused, true);
  assert.strictEqual(a.walletMilli, 71000, 'exactly 5 active minutes at 0.20/min earns 1 pt');
});

test('economy: captured defender pending income settles only from active windows', () => {
  const s = freshState(); const a = player(s, 'defender'); const b = player(s, 'attacker', 2);
  give(s, b, 500);
  game.performAction(s, a, 'claim', 'dhaka', tick());
  game.performAction(s, b, 'claim', 'gazipur', tick());
  const claimAt = now;
  // Defender active first 10m, then idle. Attacker captures at +30m.
  activeFor(a, claimAt, claimAt + 10 * 60000);
  now = claimAt + 30 * 60000;
  game.recordIncomeActivity(b, now);
  game.performAction(s, b, 'capture', 'dhaka', now);
  assert.strictEqual(a.pendingIncomeSegments.length, 1, 'ownership segment preserved at capture');
  const before = a.walletMilli;
  game.settlePlayer(s, a, now);
  // Active window: claim..+15m (last interaction +10m, +5m window).
  // Tier1 15m * 0.20 = 3 pts, minus a few seconds before claimAt.
  assert.ok(a.walletMilli - before >= 2900 && a.walletMilli - before <= 3010,
    `pending active income only, got ${a.walletMilli - before}`);
  assert.strictEqual(a.pendingIncomeSegments.length, 0, 'pending segment consumed once');
  const once = a.walletMilli;
  game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, once, 'pending income not double-paid');
});

test('quiz feedback: right/wrong/timeout/final timeout, early and duplicate guard', () => {
  const s = freshState(); const a = player(s, 'quizfeedback');
  const t0 = tick();
  game.startQuiz(s, a, t0);
  const q1 = s.quizBank.find((q) => q.id === a.quiz.questionIds[0]);
  const right = game.answerQuiz(s, a, q1.correctIndex, t0 + 1000, q1.id, 0);
  assert.deepStrictEqual([right.correct, right.wrong, right.timedOut, right.earned], [true, false, false, 10]);
  let patch = game.buildQuizPatch(s, a, t0 + 1000);
  assert.strictEqual(patch.quiz.currentIndex, 1, 'patch already carries next question');
  assert.strictEqual(patch.quiz.lastAnswer.correct, true, 'right feedback in same response');
  assert.strictEqual(patch.quiz.lastAnswer.question.id, q1.id, 'refresh feedback snapshot is answered question');
  assert.strictEqual(patch.quiz.startsAt, t0 + 1000 + game.QUIZ_FEEDBACK_MS);
  assert.throws(
    () => game.answerQuiz(s, a, 0, t0 + 1100, a.quiz.questionIds[1], 1),
    (err) => err.status === 409 && /wait for the answer feedback/.test(err.error),
    'next question cannot be answered during feedback pause',
  );
  assert.throws(
    () => game.answerQuiz(s, a, q1.correctIndex, t0 + 2000, q1.id, 0),
    (err) => err.status === 409 && /already moved on/.test(err.error),
    'lost-response duplicate cannot score again',
  );

  const q2Start = a.quiz.questionStartedAt;
  const q2 = s.quizBank.find((q) => q.id === a.quiz.questionIds[1]);
  const wrongPick = (q2.correctIndex + 1) % 4;
  const wrong = game.answerQuiz(s, a, wrongPick, q2Start + 1000, q2.id, 1);
  assert.deepStrictEqual([wrong.correct, wrong.wrong, wrong.timedOut, wrong.earned], [false, true, false, 0]);
  patch = game.buildQuizPatch(s, a, q2Start + 1000);
  assert.strictEqual(patch.quiz.correct, 1, 'wrong answer does not change correct count');
  assert.strictEqual(patch.quiz.lastAnswer.wrong, true, 'wrong feedback in same response');
  assert.strictEqual(patch.quiz.currentIndex, 2, 'wrong answer auto-advances in patch');

  // Answer Q3..Q9 correctly, then let Q10 time out: quiz completes,
  // final timeout is wrong, correct/earned unchanged by the timeout.
  while (a.quiz.answers.length < 9) {
    const idx = a.quiz.answers.length;
    const q = s.quizBank.find((x) => x.id === a.quiz.questionIds[idx]);
    game.answerQuiz(s, a, q.correctIndex, a.quiz.questionStartedAt + 1000, q.id, idx);
  }
  const correctBeforeFinal = a.quiz.correct;
  const earnedBeforeFinal = a.quiz.earned;
  const finalId = a.quiz.questionIds[9];
  const finalStart = a.quiz.questionStartedAt;
  const finalTimeout = game.answerQuiz(s, a, -1, finalStart + 60000, finalId, 9);
  assert.deepStrictEqual(
    [finalTimeout.correct, finalTimeout.wrong, finalTimeout.timedOut, finalTimeout.earned, finalTimeout.finished],
    [false, true, true, 0, true],
    'final timeout completes quiz as wrong',
  );
  assert.strictEqual(a.quiz.correct, correctBeforeFinal);
  assert.strictEqual(a.quiz.earned, earnedBeforeFinal);
  patch = game.buildQuizPatch(s, a, finalStart + 60000);
  assert.strictEqual(patch.quiz.finished, true);
  assert.strictEqual(patch.quiz.lastAnswer.timedOut, true, 'final feedback available before finished screen');

  const fs = require('fs'); const path = require('path');
  const page = fs.readFileSync(path.join(__dirname, '../../pages/DistrictConquest.tsx'), 'utf8');
  assert.ok(page.includes("setPicked(optionIndex >= 0 ? optionIndex : null)"), 'click shows selected immediately');
  assert.ok(page.includes('Checking your answer…'), 'checking state shown');
  assert.ok(page.includes('dc-quiz-option-correct') && page.includes('dc-quiz-option-wrong'), 'right/wrong option feedback');
  assert.ok(page.includes('Time up — counted as wrong.'), 'timeout feedback text');
  assert.ok(page.includes('submitAnswer(-1)'), 'timeout auto-submits and advances');
  assert.ok(page.includes('answering || picked !== null || waitingFeedback'), 'double-submit disabled');
  assert.ok(page.includes('refreshFeedback'), 'refresh during feedback keeps answered snapshot');
});

test('performance: sparse state, lightweight quiz patch, poll/render guards', () => {
  const s = freshState(); const a = player(s, 'perf');
  game.performAction(s, a, 'claim', 'dhaka', tick());
  const pub = game.buildPublicState(s, a.id, now, false);
  const pubBytes = Buffer.byteLength(JSON.stringify(pub));
  assert.ok(pubBytes < 20000, `fresh public state stays sparse (${pubBytes} bytes)`);
  const dhaka = pub.districts.find((d) => d.id === 'dhaka');
  assert.strictEqual(dhaka.neighbors, undefined, 'static neighbours not resent');
  assert.strictEqual(dhaka.centroid, undefined, 'static centroid not resent');
  assert.ok(!pub.districts.find((d) => !d.ownerId).shield, 'empty optional district fields omitted');

  game.startQuiz(s, a, now);
  const patch = game.buildQuizPatch(s, a, now);
  const patchBytes = Buffer.byteLength(JSON.stringify(patch));
  assert.ok(patchBytes < 3000, `quiz patch lightweight (${patchBytes} bytes)`);
  assert.strictEqual(patch.districts, undefined, 'quiz patch has no districts');
  assert.strictEqual(patch.players, undefined, 'quiz patch has no players');
  assert.strictEqual(patch.warLog, undefined, 'quiz patch has no war log');

  // Migration markers: a second shape pass must not rescan/rewrite the
  // revenge inference or quiz seed merge.
  assert.strictEqual(s.quizSeedVersion, 1);
  assert.strictEqual(s.revengeMigrationVersion, 1);
  const quizBankRef = s.quizBank;
  game.ensureStateShape(s, now);
  assert.strictEqual(s.quizBank, quizBankRef, 'quiz seed merge skipped after marker');

  // Persisted state does not duplicate the 1,000-question seed bank.
  const compactState = game.createState(now);
  compactState.quizBank[0] = { ...compactState.quizBank[0], text: 'Admin edited?' };
  compactState.quizBank[1] = { ...compactState.quizBank[1], active: false };
  compactState.quizBank.push({ id: 'custom_perf', text: 'Custom?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, category: 'Custom', difficulty: 'Easy', active: true });
  const compact = game.compactStateForSave(compactState);
  assert.strictEqual(compact.quizBank, undefined, 'seed bank not persisted');
  assert.strictEqual(compact.quizBankOverrides.length, 3, 'only edit/disabled/custom persisted');
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 30000, 'compact fresh state document');
  const expanded = game.expandQuizBank(JSON.parse(JSON.stringify(compact)));
  assert.strictEqual(expanded.quizBank.length, 1001, 'seed + custom restored');
  assert.strictEqual(expanded.quizBank[0].text, 'Admin edited?');
  assert.strictEqual(expanded.quizBank[1].active, false);
  assert.ok(expanded.quizBank.some((q) => q.id === 'custom_perf'));

  const fs = require('fs'); const path = require('path');
  const page = fs.readFileSync(path.join(__dirname, '../../pages/DistrictConquest.tsx'), 'utf8');
  const route = fs.readFileSync(path.join(__dirname, '../routes/districtConquest.js'), 'utf8');
  const util = fs.readFileSync(path.join(__dirname, '../utils/districtConquest.js'), 'utf8');
  assert.ok(route.includes('compactStateForSave(state)'), 'route saves compact state');
  assert.ok(page.includes('if (!document.hidden) fetchState(true); }, 60000'), '60s visible-only poll');
  assert.ok(page.includes("document.addEventListener('visibilitychange'"), 'refresh on visibility return');
  assert.ok(page.includes('setInterval(() => setNow(Date.now()), 15000)'), 'page clock is coarse, not 1s');
  assert.ok(page.includes('const DistrictMap = React.memo'), 'map memoized');
  assert.ok(page.includes('useEffect(() => { draw(); }, [draw, districts, me, selectedId, division, layer, attackFx])'), 'canvas redraw only on map inputs');
  assert.ok(page.includes('loading="lazy"') || page.includes("loading='lazy'") || page.includes('loading: \'lazy\''), 'avatar lazy loading');
  assert.ok(route.includes('skipSaveIfUnchanged: true'), 'unchanged poll skips whole-document rewrite');
  assert.ok(util.includes('function ledgerIndex(state)'), 'anti-cheat uses one shared ledger index');
  assert.ok(!util.includes('state.ledger.filter((l) => l.userId === player.id)'), 'no per-player ledger filter in sweep');
});


async function weeklyGrantTest() {
  const users = new Map([['winner1', {
    id: 'winner1', reputation_points: 10, total_rp: 20,
    goldenBalls: 3, plusses: 40, total_plusses: 100,
    districtWeeklyRewardKeys: [],
  }]]);
  const history = { ReputationLog: new Map(), RewardHistory: new Map(), WalletTransaction: new Map() };
  const fakeUser = {
    findOneAndUpdate: (filter, update) => {
      const user = users.get(filter.id);
      if (!user) return { lean: async () => null };
      if ((user.districtWeeklyRewardKeys || []).includes(filter.districtWeeklyRewardKeys.$ne)) {
        return { lean: async () => null };
      }
      for (const [k, v] of Object.entries(update.$inc)) user[k] = (user[k] || 0) + v;
      const key = update.$addToSet.districtWeeklyRewardKeys;
      if (!user.districtWeeklyRewardKeys.includes(key)) user.districtWeeklyRewardKeys.push(key);
      return { lean: async () => ({ ...user, districtWeeklyRewardKeys: [...user.districtWeeklyRewardKeys] }) };
    },
    findOne: (filter) => ({ lean: async () => {
      const user = users.get(filter.id);
      return user ? { ...user, districtWeeklyRewardKeys: [...user.districtWeeklyRewardKeys] } : null;
    } }),
  };
  const fakeHistory = (name) => ({
    findOneAndUpdate: (filter, update) => {
      const key = filter.idempotencyKey || filter.id;
      if (!history[name].has(key)) history[name].set(key, update.$setOnInsert);
      return { lean: async () => history[name].get(key) };
    },
  });
  const deps = {
    User: fakeUser,
    ReputationLog: fakeHistory('ReputationLog'),
    RewardHistory: fakeHistory('RewardHistory'),
    WalletTransaction: fakeHistory('WalletTransaction'),
  };
  const prize = { seasonId: 'season-week-1', seasonName: 'Season Week 1', userId: 'winner1', name: 'Winner' };
  const first = await grantDistrictWeeklyReward(prize, deps, now);
  assert.strictEqual(first.alreadyGranted, false);
  assert.deepStrictEqual(first.balances, { rp: 12, goldenBalls: 5, plusses: 50 });
  const retry = await grantDistrictWeeklyReward(prize, deps, now + 1000);
  assert.strictEqual(retry.alreadyGranted, true, 'retry sees claim key');
  assert.deepStrictEqual(retry.balances, { rp: 12, goldenBalls: 5, plusses: 50 }, 'retry does not double-pay');
  const user = users.get('winner1');
  assert.strictEqual(user.total_rp, 22);
  assert.strictEqual(user.total_plusses, 110);
  assert.strictEqual(history.ReputationLog.size, 1, 'one RP history row');
  assert.strictEqual(history.RewardHistory.size, 3, 'RP + Golden Balls + Plusses All Reward History rows');
  assert.strictEqual(history.WalletTransaction.size, 3, 'three wallet history rows');
  assert.deepStrictEqual(
    [...history.RewardHistory.values()].map((r) => [r.currency, r.amount]).sort(),
    [['goldenBall', 2], ['plusses', 10], ['rp', 2]].sort(),
  );
  assert.ok([...history.RewardHistory.values()].every((r) => r.sourceType === 'district_weekly_winner'));
  passed++;
  console.log('ok - Weekly winner grant: balances/history exactly once on retry');
}

weeklyGrantTest()
  .then(() => console.log(`\n${passed} District Conquest harness tests passed.`))
  .catch((err) => { console.error(err); process.exit(1); });
