// All Reward History harness: pure merge/filter + wiring assertions.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { buildRewardHistory, filterRewardHistory, CURRENCIES } = require('../utils/rewardHistory');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

const all = buildRewardHistory({
  canonical: [{ userId: 'u1', currency: 'plusses', amount: 10, sourceType: 'hourly_online', reason: 'Hourly', idempotencyKey: 'h1', createdAt: 5000 }],
  apTransactions: [{ _id: 'a1', amount_delta: 10, action_type: 'ONLINE_TIME_PER_HOUR', sourceId: 'online-hour:d:1', timestamp: 5000 }],
  walletTransactions: [
    { id: 'w1', type: 'reward', amount: 2, currency: 'goldenCoins', status: 'completed', note: 'Magic Mystery Castle reward', createdAt: 4000 },
    { id: 'w2', type: 'exchange', amount: 100, currency: 'plusses', toCurrency: 'goldenCoins', toAmount: 3, status: 'completed', note: 'Exchanged', createdAt: 3000 },
    { id: 'w3', type: 'reward', amount: 20, currency: 'ap', status: 'completed', note: 'dup ap', createdAt: 4000 },
    { id: 'w4', type: 'deposit', amount: 100, currency: 'taka', status: 'pending', createdAt: 6000 },
    { id: 'w5', type: 'deposit', amount: 100, currency: 'taka', status: 'completed', method: 'bkash', createdAt: 2000 },
  ],
  gameClaims: [{ id: 'g1', type: 'color', apAwarded: 5, createdAt: 3500 }],
  templatePurchases: [{ _id: 't1', currency: 'GC', amount: 25, item: 'home', purchasedAt: 2500 }],
  rpHistory: [{ id: 'log:1', amount: 50, sourceType: 'manual_reward', sourceLabel: 'Manual Reward', reason: '1st Winner', createdAt: 4500, balanceAfter: 50 }],
  districtLedger: [{ id: 'l1', changeMilli: -30000, balanceMilli: 70000, reason: 'Claim: Dhaka', at: 1500 }],
  balances: { xp: 120, gold: 1 },
});
ok(all[0].createdAt === 5000, 'newest first');
ok(all.filter(e => e.currency === 'ap').length === 1, 'AP wallet dup skipped');
ok(!all.some(e => e.createdAt === 6000), 'pending deposit excluded');
ok(all.some(e => e.currency === 'gold' && e.amount === 2), 'MMC gold');
ok(all.some(e => e.currency === 'plusses' && e.amount === -100) && all.some(e => e.currency === 'gold' && e.amount === 3), 'converter both sides');
ok(all.some(e => e.currency === 'colorBall' && e.amount === 1), 'color ball claim');
ok(all.some(e => e.currency === 'rp' && e.amount === 50), 'RP merged');
ok(all.some(e => e.currency === 'jela' && e.amount === -30 && e.balanceAfter === 70), 'jela ledger');
ok(all.some(e => e.currency === 'taka' && e.amount === 100), 'taka deposit');
ok(all.some(e => e.currency === 'xp' && e.sourceType === 'legacy_balance' && e.createdAt === 0), 'earlier XP labelled, no fake date');
ok(Object.keys(CURRENCIES).length === 10, '10 currencies');
ok(filterRewardHistory(all, { currency: 'gold' }).every(e => e.currency === 'gold'), 'currency filter');
ok(filterRewardHistory(all, { q: 'castle' }).length === 1, 'search filter');
ok(filterRewardHistory(all, { source: 'converter' }).length === 2, 'source filter');

const route = fs.readFileSync(path.join(__dirname, '../routes/rewards.js'), 'utf8');
ok(route.includes("router.get('/history', authenticateToken"), 'authenticated history route');
ok(route.includes('req.query.userId') && route.includes("adminViewer.role !== 'admin'"), 'other-user history admin DB role only');
ok(route.includes('checkStaffPinUnlock(req, adminViewer)'), 'other-user history requires Staff PIN');
ok(route.includes('View Reward History') && route.includes('logAdminAction'), 'admin view audit logged');
ok(!route.includes("role !== 'admin' &&") && !route.includes('requireAdminOrMod'), 'moderator cannot view other history');
const comp = fs.readFileSync(path.join(__dirname, '../../components/AllRewardHistory.tsx'), 'utf8');
ok(comp.includes('All Reward History') && comp.includes('Asia/Dhaka'), 'UI Dhaka time');
ok(comp.includes('useState(false)') && comp.includes('aria-expanded={expanded}') && comp.includes('setExpanded(v => !v)'), 'collapsed tab default, click toggles');
ok(comp.includes('const PAGE_SIZE = 10') && comp.includes("offset: String((page - 1) * PAGE_SIZE)"), 'exactly 10 per page');
ok(comp.includes('‹ Prev') && comp.includes('Next ›') && comp.includes('Page {page} of {totalPages}'), 'Prev/Next + page numbers/total');
ok(!comp.includes('Load more'), 'load-more removed');
ok((comp.match(/setPage\(1\)/g) || []).length >= 3, 'filters/search reset page 1');
ok(comp.includes('if (!expanded) return;'), 'no fetch while collapsed');
ok(route.includes('const limit = 10;') && route.includes('totalPages'), 'server fixed limit 10 + totalPages');
ok(comp.includes('All currencies') && comp.includes('All sources') && comp.includes('Search'), 'UI filters');
ok(comp.includes('adminView') && comp.includes('Staff PIN Required') && comp.includes('verifyStaffPin'), 'admin PIN unlock UI');
const userProfile = fs.readFileSync(path.join(__dirname, '../../pages/UserProfile.tsx'), 'utf8');
ok(userProfile.includes("viewerRecord?.role === 'admin'") && userProfile.includes('<AllRewardHistory profileUserId={profile.id} adminView />'), 'other profile section admin-only');
const hourly = fs.readFileSync(path.join(__dirname, '../utils/hourlyOnlineReward.js'), 'utf8');
ok(hourly.includes('recordRewardBundle'), 'hourly future hook');
console.log(`rewardHistory harness ${n}/${n} pass`);
