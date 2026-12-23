// Profile RP History harness — pure merge + source-link audit, no DB.
// Run: node server/scripts/rpHistory.harness.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { buildRpHistory } = require('../utils/rpHistory');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('manual quiz/forum reward reason + actor, newest first', () => {
  const h = buildRpHistory({
    userId: 'u1', balance: 150,
    approvals: [
      { id: 'a1', status: 'Approved', transaction_type: 'ADD', rp_amount: 100, quiz_id: 'q1', quiz_title: 'FBD Morning Quiz', reason: '1st Winner Of FBD Morning Quiz', approved_by_username: 'admin', actioned_at: 1000 },
      { id: 'a2', status: 'Approved', transaction_type: 'ADD', rp_amount: 50, forum_thread_id: 't1', forum_thread_title: 'Topic', reason: '2nd Winner Of Topic', approved_by_username: 'mod', actioned_at: 2000 },
    ],
  });
  assert.strictEqual(h.length, 2);
  assert.strictEqual(h[0].sourceType, 'forum_reward');
  assert.strictEqual(h[0].amount, 50);
  assert.strictEqual(h[1].reason, '1st Winner Of FBD Morning Quiz');
  assert.strictEqual(h[1].actorName, 'admin');
});

test('canonical log dedupes legacy approval + wallet + template (no double record)', () => {
  const h = buildRpHistory({
    userId: 'u1', balance: 65,
    logs: [
      { _id: 'l1', action: 'quiz_reward', points: 100, source: 'Quiz Reward', sourceId: 'a1', referenceId: 'a1', idempotencyKey: 'reward-approval:a1:approve', description: '1st Winner Of Quiz', actorId: 'secret-id', actorName: 'admin', balanceAfter: 100, createdAt: 1000 },
      { _id: 'l2', action: 'converter', points: -20, sourceId: 'ex1', referenceId: 'ex1', idempotencyKey: 'converter:ex1', description: 'Exchanged 20 RP → 1600 Plusses', balanceAfter: 80, createdAt: 2000 },
      { _id: 'l3', action: 'template_purchase', points: -15, sourceId: 'tp1', referenceId: 'tp1', idempotencyKey: 'template:tp1', description: 'Template purchase: home', balanceAfter: 65, createdAt: 3000 },
    ],
    approvals: [{ id: 'a1', status: 'Approved', rp_amount: 100, quiz_id: 'q1', reason: '1st Winner Of Quiz', actioned_at: 1000 }],
    walletTransactions: [{ id: 'ex1', type: 'exchange', currency: 'reputation_points', amount: 20, status: 'completed', note: 'Exchanged 20 RP', createdAt: 2000 }],
    templatePurchases: [{ _id: 'tp1', currency: 'RP', amount: 15, item: 'home', purchasedAt: 3000 }],
  });
  assert.strictEqual(h.length, 3);
  assert.deepStrictEqual(h.map(e => e.amount), [-15, -20, 100]);
  // Privacy: no actor internal id / idempotency / certificate leaks.
  for (const e of h) {
    assert.ok(!('actorId' in e) && !('idempotencyKey' in e) && !('certificate' in e));
  }
});

test('legacy converter + shop wallet rows and template rows show as debits', () => {
  const h = buildRpHistory({
    userId: 'u1', balance: 0,
    walletTransactions: [
      { id: 'ex9', type: 'exchange', currency: 'reputation_points', amount: 10, status: 'completed', note: 'Exchanged 10 RP → 80 Plusses', createdAt: 3000 },
      { id: 'w9', type: 'purchase', currency: 'reputation_points', amount: -150, status: 'completed', note: 'Profile shop: Fire Shout Style', createdAt: 2000 },
      { id: 'w10', type: 'purchase', currency: 'goldenCoins', amount: -5, status: 'completed', note: 'not RP', createdAt: 4000 },
    ],
    templatePurchases: [{ _id: 'tp9', currency: 'RP', amount: 15, item: 'home', purchasedAt: 1000 }],
    logs: [{ _id: 'l0', action: 'admin_grant', points: 175, sourceId: 'g1', description: 'Admin RP grant: event', createdAt: 500 }],
  });
  assert.deepStrictEqual(h.map(e => [e.sourceType, e.amount]), [
    ['converter', -10], ['shop_purchase', -150], ['template_purchase', -15], ['admin_grant', 175],
  ]);
});

test('revoked reward shows credit and revoke debit; MINUS approval is negative', () => {
  const h = buildRpHistory({
    userId: 'u1', balance: -20,
    approvals: [
      { id: 'a1', status: 'Revoked', transaction_type: 'ADD', rp_amount: 50, quiz_id: 'q1', reason: 'Winner', actioned_at: 1000, revokedAt: 3000, revokeReason: 'cheating' },
      { id: 'a2', status: 'Approved', transaction_type: 'MINUS', rp_amount: 20, reason: 'Penalty', actioned_at: 2000 },
    ],
  });
  assert.deepStrictEqual(h.map(e => e.amount), [-50, -20, 50]);
  assert.ok(/cheating/.test(h[0].reason));
});

test('unrecorded past RP reconciles as labelled legacy remainder, never fabricated source', () => {
  const h = buildRpHistory({
    userId: 'u1', balance: 130,
    logs: [{ _id: 'l1', action: 'duel_win', points: 20, sourceId: 'd1', description: 'ludo duel win', createdAt: 1000 }],
  });
  assert.strictEqual(h.length, 2);
  assert.strictEqual(h[1].sourceType, 'legacy_balance');
  assert.strictEqual(h[1].amount, 110);
  assert.ok(/not recorded/.test(h[1].reason));
  assert.strictEqual(h.reduce((s, e) => s + e.amount, 0), 130);
});

test('verified tick + converter debit entries keep signed amount and balance after', () => {
  const h = buildRpHistory({
    userId: 'u1', balance: 30,
    logs: [
      { _id: 'l1', action: 'verified_tick', points: -50, sourceId: 'verified:blue:9', description: 'Blue Tick purchase (30 days)', balanceAfter: 50, createdAt: 2000 },
      { _id: 'l2', action: 'converter', points: -20, sourceId: 'ex1', description: 'Exchanged 20 RP → 1600 Plusses', balanceAfter: 30, createdAt: 3000 },
      { _id: 'l3', action: 'admin_grant', points: 100, sourceId: 'g1', description: 'Admin RP grant: season prize', balanceAfter: 100, createdAt: 1000 },
    ],
  });
  assert.deepStrictEqual(h.map(e => [e.sourceType, e.amount, e.balanceAfter]), [
    ['converter', -20, 30], ['verified_tick', -50, 50], ['admin_grant', 100, 100],
  ]);
});

test('every RP mutation path is linked to recordRpHistory', () => {
  const linked = {
    'server/utils/approveReward.js': ['quiz_reward', 'forum_reward', 'manual_reward', 'reward-approval:'],
    'server/routes/rewardApprovals.js': ['reward_revoked'],
    // Economy caps (2026-12-23): both duel award paths share
    // utils/economyCaps.awardDuelWinner, which records duel_win history.
    'server/routes/duels.js': ['awardDuelWinner'],
    'server/routes/modQueue.js': ['awardDuelWinner', "status: 'disputed'"],
    'server/utils/economyCaps.js': ['duel_win', 'duel:'],
    'server/routes/elite.js': ['elite_monthly_gift', 'elite_anniversary_gift', 'elite_upgrade', 'elite_upgrade_refund'],
    'server/routes/lotto.js': ['lotto_prize'],
    'server/utils/taskRewards.js': ['moderator_task', 'mod-task:'],
    'server/routes/wallet.js': ['converter'],
    'server/utils/economy.js': ['shop_purchase'],
    'server/routes/rp.js': ['rp_cosmetic', '/profile/:userId/history', 'buildRpHistory'],
    'server/routes/templates.js': ['template_purchase'],
    'server/routes/verified.js': ['verified_tick'],
    'server/routes/users.js': ['admin_grant', 'admin_adjust', 'admin_set'],
    'server/routes/reputation.js': ['idempotencyKey', 'balanceAfter'],
  };
  for (const [file, needles] of Object.entries(linked)) {
    const src = read(file);
    for (const n of needles) assert.ok(src.includes(n), `${file} missing ${n}`);
    if (!['server/routes/reputation.js', 'server/routes/duels.js', 'server/routes/modQueue.js'].includes(file)) assert.ok(src.includes('recordRpHistory'), `${file} not linked`);
  }
  const model = read('server/models/ReputationLog.js');
  assert.ok(model.includes('idempotencyKey') && model.includes('sparse: true'));
  const util = read('server/utils/rpHistory.js');
  assert.ok(util.includes('$setOnInsert') && util.includes('actorName'));
});

test('existing profile card reused: one RP History section with load-more pagination', () => {
  const ui = read('components/PublicRewardHistoryTab.tsx');
  assert.strictEqual((ui.match(/RP History/g) || []).length >= 1, true);
  assert.ok(ui.includes('Load more RP history'));
  assert.ok(ui.includes('getRpHistory(profileUserId, 20, history.length)'));
  assert.ok(ui.includes('No RP history yet'));
  // Certificate button stays own-profile only.
  assert.ok(ui.includes('isOwnProfile && status === \'Approved\''));
  const svc = read('services/rpService.ts');
  assert.ok(svc.includes('/history?limit='));
});

console.log(`\nRP history harness: ${passed}/${passed} pass`);
