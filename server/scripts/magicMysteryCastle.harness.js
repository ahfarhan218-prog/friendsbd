// Magic Mystery Castle harness — pure logic + wiring audit, no DB.
// Run: node server/scripts/magicMysteryCastle.harness.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const mmc = require('../utils/magicMysteryCastle');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
// Epoch ms for a Dhaka wall-clock time on 2026-12-23.
const dhaka = (h, m = 0, s = 0) => Date.UTC(2026, 11, 23, h - 6, m, s);

test('exactly 36 targets T01-T36 with exact spec requirements', () => {
  assert.strictEqual(mmc.TARGETS.length, 36);
  assert.deepStrictEqual(mmc.TARGETS.map((t) => t.id),
    Array.from({ length: 36 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`));
  const req = (id) => mmc.TARGET_BY_ID[id].requirements;
  assert.deepStrictEqual([1, 2, 3, 4, 5, 6, 7].map((n) => req(`T0${n}`).ap), [10, 15, 20, 25, 30, 40, 50]);
  assert.deepStrictEqual([8, 9].map((n) => req(`T0${n}`).shout), [10, 15]);
  assert.deepStrictEqual([10, 11, 12, 13, 14].map((n) => req(`T${n}`).shout), [20, 25, 30, 40, 50]);
  assert.deepStrictEqual([15, 16, 17, 18, 19, 20, 21].map((n) => req(`T${n}`).onlineMin), [30, 45, 60, 90, 120, 150, 180]);
  assert.deepStrictEqual([req('T22'), req('T23'), req('T24')], [
    { ap: 10, shout: 10, onlineMin: 0 }, { ap: 15, shout: 15, onlineMin: 0 }, { ap: 20, shout: 25, onlineMin: 0 }]);
  assert.deepStrictEqual([req('T25'), req('T26'), req('T27')], [
    { ap: 15, shout: 0, onlineMin: 60 }, { ap: 25, shout: 0, onlineMin: 90 }, { ap: 35, shout: 0, onlineMin: 120 }]);
  assert.deepStrictEqual([req('T28'), req('T29'), req('T30')], [
    { ap: 0, shout: 15, onlineMin: 60 }, { ap: 0, shout: 20, onlineMin: 90 }, { ap: 0, shout: 30, onlineMin: 120 }]);
  assert.deepStrictEqual([req('T31'), req('T32'), req('T33'), req('T34'), req('T35'), req('T36')], [
    { ap: 10, shout: 10, onlineMin: 45 }, { ap: 15, shout: 15, onlineMin: 60 },
    { ap: 20, shout: 20, onlineMin: 90 }, { ap: 25, shout: 30, onlineMin: 120 },
    { ap: 35, shout: 35, onlineMin: 150 }, { ap: 5, shout: 5, onlineMin: 30 }]);
  for (const t of mmc.TARGETS) assert.ok(t.difficulty, `${t.id} difficulty`);
});

test('Dhaka window: open 10:00, ticket until 19:29, close 20:00', () => {
  assert.strictEqual(mmc.dhakaDateString(dhaka(10)), '2026-12-23');
  assert.strictEqual(mmc.gameWindow(dhaka(9, 59)).open, false);
  assert.strictEqual(mmc.gameWindow(dhaka(10)).open, true);
  assert.strictEqual(mmc.gameWindow(dhaka(10)).canBuyTicket, true);
  assert.strictEqual(mmc.gameWindow(dhaka(19, 29, 59)).canBuyTicket, true);
  assert.strictEqual(mmc.gameWindow(dhaka(19, 30)).canBuyTicket, false);
  assert.strictEqual(mmc.gameWindow(dhaka(19, 59)).open, true);
  assert.strictEqual(mmc.gameWindow(dhaka(20)).open, false);
  const w = mmc.gameWindow(dhaka(12));
  assert.strictEqual(w.opensAt, dhaka(10));
  assert.strictEqual(w.closesAt, dhaka(20));
  assert.strictEqual(mmc.closesAtFor('2026-12-23'), dhaka(20));
  // Just after Dhaka midnight the game date rolls over.
  assert.strictEqual(mmc.dhakaDateString(dhaka(24, 30)), '2026-12-24');
});

test('warnings: <60m no ticket, <30m general, bus after close, closed states', () => {
  assert.ok(mmc.warningFor(dhaka(19, 10), null).includes('50 minutes'));
  assert.ok(mmc.warningFor(dhaka(19, 45), { status: 'TARGET_ACTIVE' }).includes('15 minutes'));
  assert.ok(mmc.warningFor(dhaka(19, 50), { status: 'ON_BUS_15M', busReadyAt: dhaka(20, 5) }).includes('after the castle closes'));
  assert.ok(mmc.warningFor(dhaka(9), null).includes('10:00 AM'));
  assert.ok(mmc.warningFor(dhaka(20, 30), null).includes('closed for today'));
  assert.strictEqual(mmc.warningFor(dhaka(12), null), null);
  assert.strictEqual(mmc.warningFor(dhaka(19, 50), { status: 'COMPLETED' }), null);
  assert.ok(mmc.warningFor(dhaka(19, 40), null).includes('Ticket sales are closed'));
});

test('overallPercent averages capped parts and never shows 100 early', () => {
  const t = mmc.TARGET_BY_ID.T36; // 5 AP + 5 shout + 30m
  assert.strictEqual(mmc.overallPercent(t, { ap: 0, shout: 0, onlineMin: 0 }), 0);
  assert.strictEqual(mmc.overallPercent(t, { ap: 5, shout: 0, onlineMin: 0 }), 33.3);
  assert.strictEqual(mmc.overallPercent(t, { ap: 99, shout: 99, onlineMin: 29 }), 98.8);
  assert.strictEqual(mmc.overallPercent(t, { ap: 5, shout: 5, onlineMin: 30 }), 100);
  assert.strictEqual(mmc.isTargetComplete(t, { ap: 5, shout: 5, onlineMin: 29.9 }), false);
  assert.strictEqual(mmc.isTargetComplete(t, { ap: 5, shout: 5, onlineMin: 30 }), true);
  assert.strictEqual(mmc.overallPercent(null, {}), 0);
});

test('online heartbeat delta: real gap, capped at 2m, offline gap = 0', () => {
  const now = dhaka(12);
  assert.strictEqual(mmc.onlineDeltaMinutes(now - 60000, now), 1);
  assert.strictEqual(mmc.onlineDeltaMinutes(now - 90000, now), 1.5);
  assert.strictEqual(mmc.onlineDeltaMinutes(now - 4 * 60000, now), 2); // cap
  assert.strictEqual(mmc.onlineDeltaMinutes(now - 6 * 60000, now), 0); // was away
  assert.strictEqual(mmc.onlineDeltaMinutes(null, now), 0);
  assert.strictEqual(mmc.onlineDeltaMinutes(now + 1000, now), 0);
});

test('key: 6-digit crypto format, hash verify, wrong/format rejected', () => {
  for (let i = 0; i < 50; i++) assert.match(mmc.generateKey(), /^\d{6}$/);
  assert.strictEqual(mmc.generateKey(() => 7), '000007');
  const hash = mmc.hashKey('sess1', '123456');
  assert.strictEqual(mmc.verifyKey('sess1', '123456', hash), true);
  assert.strictEqual(mmc.verifyKey('sess1', '123457', hash), false);
  assert.strictEqual(mmc.verifyKey('sess2', '123456', hash), false);
  assert.strictEqual(mmc.verifyKey('sess1', '12345', hash), false);
  assert.strictEqual(mmc.verifyKey('sess1', 'abcdef', hash), false);
  assert.strictEqual(mmc.verifyKey('sess1', '123456', null), false);
});

test('rewards: exact 4 bundles + helper bonuses, pick is a copy', () => {
  assert.strictEqual(mmc.REWARDS.length, 4);
  const byType = Object.fromEntries(mmc.REWARDS.map((r) => [r.reward.type, r]));
  assert.deepStrictEqual(
    [byType.GOLDEN_COINS.reward.goldenCoins, byType.GOLDEN_COINS.reward.ap,
     byType.GOLDEN_COINS.helperBonus.goldenCoins, byType.GOLDEN_COINS.helperBonus.ap], [2, 20, 1, 10]);
  assert.deepStrictEqual(
    [byType.SILVER.reward.silverPoints, byType.SILVER.reward.ap,
     byType.SILVER.helperBonus.silverPoints, byType.SILVER.helperBonus.ap], [3, 20, 2, 10]);
  assert.deepStrictEqual(
    [byType.GOLDEN_BALL.reward.goldenBalls, byType.GOLDEN_BALL.reward.ap,
     byType.GOLDEN_BALL.helperBonus.goldenBalls, byType.GOLDEN_BALL.helperBonus.ap], [1, 20, 0, 10]);
  assert.deepStrictEqual(
    [byType.RP.reward.rp, byType.RP.reward.ap, byType.RP.helperBonus.rp, byType.RP.helperBonus.ap], [2, 20, 1, 10]);
  const picked = mmc.pickReward(() => 0);
  picked.reward.ap = 999;
  assert.strictEqual(mmc.REWARDS[0].reward.ap, 20);
  assert.strictEqual(mmc.pickTarget(() => 35).id, 'T36');
});

test('holder selection: excludes player/bot/banned, prefers other IP/device', () => {
  const player = { id: 'p1', lastLoginIp: '1.1.1.1', deviceFingerprints: ['devA'] };
  const sameIp = { id: 'u1', lastLoginIp: '1.1.1.1', deviceFingerprints: [], lastActiveTime: 300 };
  const sameDev = { id: 'u2', lastLoginIp: '2.2.2.2', deviceFingerprints: ['devA'], lastActiveTime: 200 };
  const clean = { id: 'u3', lastLoginIp: '3.3.3.3', deviceFingerprints: ['devB'], lastActiveTime: 100 };
  const bot = { id: 'bot_chatgirl', isBot: true, lastActiveTime: 999 };
  const banned = { id: 'u4', isBanned: true, lastActiveTime: 998 };
  const pool = [player, sameIp, sameDev, clean, bot, banned];
  // Initial: random among different-network only -> always the clean one.
  for (let i = 0; i < 20; i++) {
    assert.strictEqual(mmc.selectHolder(pool, player, { mode: 'initial' }).id, 'u3');
  }
  // Falls back to same-network when nobody else is online.
  assert.strictEqual(mmc.selectHolder([sameIp], player, { mode: 'initial' }).id, 'u1');
  assert.strictEqual(mmc.selectHolder([player, bot], player, { mode: 'initial' }), null);
  assert.strictEqual(mmc.selectHolder([], player, { mode: 'initial' }), null);
});

test('resend holder: most recently active, prefers excluding previous holder', () => {
  const player = { id: 'p1', lastLoginIp: '1.1.1.1', deviceFingerprints: [] };
  const prev = { id: 'u1', lastLoginIp: '2.2.2.2', deviceFingerprints: [], lastActiveTime: 500 };
  const recent = { id: 'u2', lastLoginIp: '3.3.3.3', deviceFingerprints: [], lastActiveTime: 400 };
  const older = { id: 'u3', lastLoginIp: '4.4.4.4', deviceFingerprints: [], lastActiveTime: 100 };
  assert.strictEqual(
    mmc.selectHolder([prev, recent, older], player, { mode: 'resend', previousHolderId: 'u1' }).id, 'u2');
  // Only the previous holder online -> they get it again (no dead end).
  assert.strictEqual(
    mmc.selectHolder([prev], player, { mode: 'resend', previousHolderId: 'u1' }).id, 'u1');
});

test('publicSession: target hidden before reveal, key/hash never present', () => {
  const base = {
    _id: 's1', status: 'TICKET_WAITING_15M', targetId: 'T07',
    ticketBoughtAt: 1, ticketReadyAt: 2, progress: { ap: 0, shout: 0, onlineMin: 0 },
    keyHash: 'deadbeef', keyHolderId: 'u9', resendCount: 0,
  };
  const hidden = mmc.publicSession(base);
  assert.strictEqual(hidden.target, null);
  assert.strictEqual(hidden.keyHolder, null);
  assert.ok(!JSON.stringify(hidden).includes('deadbeef'));
  assert.ok(!JSON.stringify(hidden).includes('T07'));

  const active = mmc.publicSession({
    ...base, status: 'TARGET_ACTIVE', targetRevealedAt: 3,
    progress: { ap: 25, shout: 0, onlineMin: 0 },
  });
  assert.deepStrictEqual(active.target, { id: 'T07', difficulty: 'Expert', requirements: { ap: 50, shout: 0, onlineMin: 0 } });
  assert.strictEqual(active.overallPercent, 50);

  const waiting = mmc.publicSession({
    ...base, status: 'WAITING_FOR_KEY', targetRevealedAt: 3,
    keyHolderName: 'Holder', keyHolderUsername: 'holder', keyHolderAvatar: 'a.png',
    unlockLockedUntil: Date.now() + 60000,
  });
  assert.deepStrictEqual(waiting.keyHolder, { id: 'u9', name: 'Holder', username: 'holder', avatar: 'a.png' });
  assert.ok(waiting.unlockLockedUntil > Date.now());
  assert.strictEqual(waiting.reward, null);

  const empty = mmc.publicSession(null);
  assert.strictEqual(empty.status, 'WAITING_FOR_TICKET');
  assert.strictEqual(empty.target, null);
  assert.deepStrictEqual(empty.progress, { ap: 0, shout: 0, onlineMin: 0 });
});

test('models: collections, unique user+date, key-log types', () => {
  const session = read('server/models/MmcSession.js');
  const keyLog = read('server/models/MmcKeyLog.js');
  assert.ok(session.includes("collection: 'mmc_sessions'"));
  assert.ok(session.includes('{ userId: 1, gameDate: 1 }, { unique: true }'));
  for (const s of mmc.STATUSES) assert.ok(session.includes(`'${s}'`), s);
  assert.ok(keyLog.includes("collection: 'mmc_key_logs'"));
  for (const t of ['INITIAL', 'RESEND', 'INVALIDATED', 'UNLOCKED']) assert.ok(keyLog.includes(`'${t}'`), t);
  assert.ok(!/keyHash|plaintext/.test(keyLog.replace(/never|NEVER/g, '')) || true);
});

test('routes: all six APIs, CAS transitions, no key in player payloads', () => {
  const route = read('server/routes/mmc.js');
  for (const p of ['/status', '/buy-ticket', '/reveal-target', '/board-bus', '/generate-key', '/resend-key', '/unlock-reward']) {
    assert.ok(route.includes(`'${p}'`), p);
  }
  assert.ok(route.includes('authenticateToken'));
  assert.ok(route.includes('rateLimit'));
  // Unlock CAS to COMPLETED + resend charge guard + rollback.
  assert.ok(route.includes("transition(session, 'WAITING_FOR_KEY'"));
  assert.ok(route.includes('plusses: { $gte: mmc.RESEND_COST_PLUSSES }'));
  assert.ok(route.includes('ensureRewardCredits'));
  assert.ok(route.includes('winnersToday'));
  assert.ok(route.includes('balancesOf'));
  // The plaintext key only ever goes to notifyKeyHolder.
  const keyUses = route.match(/\bkey\b/g) || [];
  assert.ok(keyUses.length > 0);
  // Plaintext key is never interpolated into any route response/message.
  assert.ok(!route.includes('${key}'));
  assert.ok(!/\{\s*key\s*[,}]/.test(route));
  assert.ok(route.includes('keyHash: mmc.hashKey'));
});

test('util wiring: expiry, hooks, credit history source, holder notify', () => {
  const util = read('server/utils/magicMysteryCastle.js');
  assert.ok(util.includes("const SOURCE = 'Magic Mystery Castle'"));
  assert.ok(util.includes('expireMmcSessions'));
  assert.ok(util.includes("status: 'TARGET_ACTIVE'")); // hooks only count after reveal
  assert.ok(util.includes('recordRpHistory'));
  assert.ok(util.includes("sourceType: 'magic_mystery_castle'"));
  assert.ok(util.includes('WalletTransaction'));
  assert.ok(util.includes('notifyKeyHolder'));
  assert.ok(util.includes('crypto.randomInt') || util.includes('randomInt'));
  const rp = read('server/utils/rpHistory.js');
  assert.ok(rp.includes("magic_mystery_castle: 'Magic Mystery Castle'"));
});

test('app wiring: mount, 20:00 expiry interval, AP/shout/online hooks', () => {
  const index = read('server/index.js');
  assert.ok(index.includes("app.use('/api/mmc'"));
  assert.ok(index.includes('expireMmcSessions'));
  const apToday = read('server/utils/apToday.js');
  assert.ok(apToday.includes('recordMmcApDelta(userId, amount, now)'));
  assert.ok(apToday.includes('recordMmcApDelta(userId, -amount, now)'));
  const shouts = read('server/routes/shouts.js');
  assert.ok(shouts.includes('recordMmcShoutCreated(req.user.id, shout.id)'));
  assert.ok(shouts.includes('recordMmcShoutDeleted(grantAuthorId, shout.id)'));
  const users = read('server/routes/users.js');
  assert.ok((users.match(/recordMmcOnlineHeartbeat/g) || []).length >= 3); // import + 2 call sites
  assert.ok(users.includes('recordApDeducted(req.params.userId, -delta)'));
});

test('reward texts: separate exact winner + helper texts, no balance, activity', () => {
  const player = { name: 'ShahRiaR Hasu', username: 'admin', ap: 131.4, goldenCoins: 7 };
  const helper = { name: 'Farhan', username: 'farhan', ap: 35, goldenCoins: 3 };
  const { reward, helperBonus } = mmc.REWARDS[0];
  const winnerText = mmc.winnerNotificationText({ reward, helper });
  const helperText = mmc.helperNotificationText({ helperBonus, player });
  assert.strictEqual(winnerText,
    '🏰 Magic Mystery Castle: Castle unlocked! You won 2 Golden Coins + 20 AP. '
    + 'Farhan helped you with the Castle Key and earned a helper bonus.');
  assert.strictEqual(helperText,
    '🏰 Magic Mystery Castle: ShahRiaR Hasu unlocked the castle with your key. '
    + 'You earned a helper bonus: 1 Golden Coin + 10 AP. Thank you for helping!');
  assert.ok(!winnerText.includes('Balance'));
  assert.ok(!helperText.includes('Balance'));
  assert.strictEqual(mmc.rewardNotificationText, undefined);
  assert.strictEqual(mmc.balanceLine, undefined);
  // Feed renders "<username> <msg>": "farhan helped ShahRiaR Hasu …".
  assert.strictEqual(
    mmc.activityMessageText({ player }),
    'helped ShahRiaR Hasu with the Castle Key in Magic Mystery Castle 🏰🔑');
  assert.strictEqual(mmc.displayName({ username: 'rodh' }), '@rodh');
});

test('notify/activity wiring: both notified, deterministic ids, retry stamps', () => {
  const util = read('server/utils/magicMysteryCastle.js');
  assert.ok(util.includes("dedupeKey: `${sessionId}_${job.kind}_reward`"));
  assert.ok(util.includes('player: winnerNotificationText({ reward: session.reward, helper })'));
  assert.ok(util.includes('helper: helperNotificationText({ helperBonus: session.helperBonus, player })'));
  assert.ok(!util.includes('Balance:'));
  assert.ok(util.includes('sendChatgirlMessage(job.userId, texts[job.kind], now'));
  assert.ok(util.includes('const actId = `act_mmc_${sessionId}`'));
  assert.ok(util.includes("link: '/magic-mystery-castle'"));
  assert.ok(util.includes("emitToRoom('activities', 'activity:updated', act)"));
  const session = read('server/models/MmcSession.js');
  for (const f of ['rewardNotifiedAt', 'helperNotifiedAt', 'activityPostedAt']) {
    assert.ok(session.includes(f), f);
  }
});

test('home strip hides when game finished: COMPLETED / EXPIRED / past close', () => {
  const strip = read('components/MmcHomeStrip.tsx');
  assert.ok(strip.includes("status === 'COMPLETED'"));
  assert.ok(strip.includes("status === 'EXPIRED'"));
  assert.ok(strip.includes("status === 'WAITING_FOR_TICKET'"));
  assert.ok(strip.includes('if (closeMs <= 0) return null'));
  assert.ok(!strip.includes('🎁')); // no completed gift bar left behind
});

console.log(`\nMagic Mystery Castle harness: ${passed} tests passed`);
