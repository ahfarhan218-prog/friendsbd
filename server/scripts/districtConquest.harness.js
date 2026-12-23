// District Conquest BD rules harness — pure engine, no DB.
// Run: node server/scripts/districtConquest.harness.js
const assert = require('assert');
const game = require('../utils/districtConquest');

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
function give(state, p, points) { p.walletMilli += points * 1000; }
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

test('empty claim always 30 (even with districts), border-only expansion', () => {
  const s = freshState(); const a = player(s, 'a');
  const r = game.performAction(s, a, 'claim', 'dhaka', tick());
  assert.strictEqual(r.price, 30);
  assert.strictEqual(a.walletMilli, 70000);
  assert.throws(() => game.performAction(s, a, 'claim', 'sylhet', tick()), (e) => /border/.test(e.error || ''));
  const r2 = game.performAction(s, a, 'claim', 'gazipur', tick());
  assert.strictEqual(r2.price, 30); // empty = 30 even after first pick
  assert.ok(/Paid 30 Jela Points/.test(r2.message), r2.message);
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

test('capture border 60, revenge 30 within 24h, expiry blocks', () => {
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
  // b now holds revenge; jump past 24h
  now += 25 * 3600000;
  assert.throws(() => game.performAction(s, b, 'revenge', 'dhaka', tick()), (e) => /revenge/.test(e.error || ''));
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
  assert.strictEqual(siege.price, 75); // 50 + 25 surcharge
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
  assert.strictEqual(game.performAction(s, b, 'siege', 'dhaka', tick()).price, 100);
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
  now += 61 * 60000; // 61 min Saturday normal, Tier1 0.20/min = 12.2 points exact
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

test('season reset Saturday, hall of fame, champion frame, wallets reset', () => {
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
  assert.strictEqual(a2.walletMilli, 100000);
  // idempotent: second ensure does not re-finalize
  game.ensureSeason(s, now + 1000);
  assert.strictEqual(s.hallOfFame.length, 1);
});

test('insufficient balance and double-spend guard (price revalidated)', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // 70 left
  game.performAction(s, a, 'claim', 'gazipur', tick()); // 40 left (empty always 30)
  game.performAction(s, a, 'claim', 'narayanganj', tick()); // +15 border trio
  a.walletMilli = 10000; // exactly 10 pts, shield24 needs 40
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
    assert.ok(act.price === 20 || act.price === 40, `${type} price ${act.price}`);
    assert.throws(() => game.performAction(s, a, type, 'dhaka', tick()), (e) => /Not enough/.test(e.error || ''));
  }
  a.walletMilli = 19000; // enough for neither 20 nor 40
  assert.throws(() => game.performAction(s, a, 'shield12', 'dhaka', tick()), (e) => /Not enough/.test(e.error || ''));
  assert.strictEqual(s.districts.dhaka.shieldType, null);
  assert.strictEqual(s.districts.dhaka.shieldExpiresAt, null);
  assert.strictEqual(s.districts.dhaka.pendingShield, null);
  assert.ok(a.walletMilli >= 19000 && a.walletMilli < 20000, `wallet ${a.walletMilli}`);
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
  assert.strictEqual(r.price, 20);
  assert.ok(a.walletMilli >= 50000 && a.walletMilli < 51000, `wallet ${a.walletMilli} (50 + 1s income)`);
  assert.ok(/Paid 20 Jela Points/.test(r.message), r.message);
  assert.ok(/Balance: 50 pts/.test(r.message), r.message);
  assert.strictEqual(s.districts.dhaka.shieldType, '12h');
  assert.ok(s.districts.dhaka.shieldExpiresAt > now);
});

test('invalid/expired shield never shows in public state', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick());
  // Corrupt/inconsistent persisted shield fields must heal, not display.
  s.districts.dhaka.shieldType = '12h'; s.districts.dhaka.shieldExpiresAt = null;
  game.ensureSeason(s, now);
  let pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.districts.find((d) => d.id === 'dhaka').shield, null);
  assert.strictEqual(s.districts.dhaka.shieldType, null);
  s.districts.dhaka.shieldType = 'bogus'; s.districts.dhaka.shieldExpiresAt = now + 3600000;
  s.districts.dhaka.pendingShield = { type: 'bogus', startsAt: now };
  game.ensureSeason(s, now);
  pub = game.buildPublicState(s, a.id, now, false);
  assert.strictEqual(pub.districts.find((d) => d.id === 'dhaka').shield, null);
  assert.strictEqual(s.districts.dhaka.pendingShield, null);
});

test('income adds to balance: Tier3 fractional, repeated reads, exact display fields', () => {
  const s = freshState(); const a = player(s, 'a');
  const t3 = game.DISTRICTS.find((d) => d.tier === 3);
  game.performAction(s, a, 'claim', t3.id, tick()); // 70 left, +0.05/min
  assert.strictEqual(a.walletMilli, 70000);
  // 10 min of 30s state reads: +0.5 pt in milli, integer still 70 —
  // this is why income looked frozen; exact fields must show it.
  for (let i = 0; i < 20; i++) { now += 30000; game.buildPublicState(s, 'a', now); }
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
  now += 50 * 60000; pub = game.buildPublicState(s, 'a', now);
  assert.strictEqual(a.walletMilli, 73000);
  now += 23 * 3600000; pub = game.buildPublicState(s, 'a', now);
  assert.strictEqual(a.incomeMilli, 72000);
  assert.strictEqual(pub.me.incomeEarnedPoints, 72);
});

test('accrued income is spendable; missing lastSettleAt heals', () => {
  const s = freshState(); const a = player(s, 'a');
  game.performAction(s, a, 'claim', 'dhaka', tick()); // Tier1, 70 left
  a.walletMilli = 0; // spent everything; income must refill
  now += 100 * 60000; // Tier1 0.20/min * 100 = 20 pts
  const r = game.performAction(s, a, 'shield12', 'dhaka', now); // costs 20
  assert.strictEqual(r.price, 20);
  assert.strictEqual(a.walletMilli, 0);
  // Corrupt/missing settle timestamp must not silently kill income.
  delete a.lastSettleAt; delete a.incomeMilli;
  game.ensureSeason(s, now);
  assert.ok(Number.isFinite(a.lastSettleAt));
  now += 60 * 60000; game.settlePlayer(s, a, now);
  assert.strictEqual(a.walletMilli, 12000); // Tier1 1h = 12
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
  now += 60 * 60000; // Tier1 income 1h = +12 spendable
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

console.log(`\n${passed} District Conquest harness tests passed.`);
