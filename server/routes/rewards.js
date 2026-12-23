// Rewards Hub — daily check-in (silent-write round 2, 2026-12-06).
//
// The Rewards page used to "redeem" purely client-side: it PATCHed
// /users/:id with { points } and NO Authorization header, and `points`
// is not in that route's self-update allow-list (C-3), so the deduction
// was silently dropped and reverted on reload — while the item stayed
// OWNED in localStorage only. The same broken PATCH powered the daily
// check-in (+20), which likewise never persisted. Checking in now goes
// through the endpoint below:
//  - POST /check-in: +20 once per calendar day (Asia/Dhaka), guarded
//    server-side by lastCheckIn, so reloading the page cannot farm it.
// The old POST /redeem endpoint is GONE (wallet audit M7, 2026-12-10 —
// its four items debited real points for zero effect; see the catalog
// note below). Neither flow files a reward-approval request: approvals
// are the staff plusses/RP flow (POST /api/reward-approvals via the
// /reward-form page), not the points shop.
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { maybeNotifyLevelUp } = require('../utils/pushSender');
const RewardHistory = require('../models/RewardHistory');
const WalletTransaction = require('../models/WalletTransaction');
const TemplatePurchase = require('../models/TemplatePurchase');
const GameClaim = require('../models/GameClaim');
const DistrictConquest = require('../models/DistrictConquest');
const SpinRecord = require('../models/SpinRecord');
const ReputationLog = require('../models/ReputationLog');
const RewardApproval = require('../models/RewardApproval');
const { ApTransaction } = require('../models/ApTransaction');
const { buildRpHistory } = require('../utils/rpHistory');
const { buildRewardHistory, filterRewardHistory, recordRewardHistory, CURRENCIES } = require('../utils/rewardHistory');
const { checkStaffPinUnlock } = require('../utils/staffPin');
const { logAdminAction } = require('../middleware/admin');

// Server-side catalog — must match the Redeem Shop in pages/Rewards.tsx.
//
// Wallet audit M7 (2026-12-10): the four redeem items (gold_name 200,
// double_xp 500, chat_bubble 350, exclusive_tag 1000) debited REAL
// points but `claimedRewards` was never consumed anywhere — no golden-
// name render, no XP multiplier, no bubble style, no tag render exists
// in the codebase. Selling them took points for nothing, so they are
// REMOVED from sale (2026-12-10). POST /redeem is gone with them; the
// /check-in endpoint below is untouched. Users who already redeemed
// keep their claimedRewards record, which remains inert.

// POST /api/rewards/check-in — daily +20, once per calendar day (Dhaka).
router.post('/check-in', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const todayDhaka = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const startOfToday = Date.parse(`${todayDhaka}T00:00:00+06:00`);
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, $or: [{ lastCheckIn: null }, { lastCheckIn: { $lt: startOfToday } }] },
      { $inc: { points: 20 }, $set: { lastCheckIn: now } },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Daily bonus already claimed today.' });
    // Level-up browser push (fire-and-forget; only on a real increase).
    maybeNotifyLevelUp(req.user.id, (updated.points || 0) - 20, updated.points || 0).catch(() => {});
    await recordRewardHistory({ userId: req.user.id, currency: 'xp', amount: 20, sourceType: 'daily_check_in', sourceLabel: 'Daily Check-in', reason: 'Daily check-in reward', balanceAfter: updated.points, idempotencyKey: `check-in:${req.user.id}:${todayDhaka}`, createdAt: now });
    res.json({ success: true, points: updated.points, bonus: 20 });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/rewards/history — All Reward History.
// Owner can always view their own ledger. Viewing ANOTHER user's full
// ledger is Admin-only: DB role must be admin (never the JWT claim or
// a moderator permission) AND a valid Staff PIN unlock is required,
// consistent with Admin Tools. Normal visitors/moderators keep only
// the existing public RP history on other profiles.
router.get('/history', authenticateToken, async (req, res) => {
  try {
    const userId = String(req.query.userId || req.user.id);
    const isOtherUser = userId !== req.user.id;
    let adminViewer = null;
    if (isOtherUser) {
      adminViewer = await User.findOne({ id: req.user.id }).lean();
      if (!adminViewer || adminViewer.role !== 'admin') {
        return res.status(403).json({ error: 'Admin access required.' });
      }
      const pinCheck = checkStaffPinUnlock(req, adminViewer);
      if (!pinCheck.ok) {
        return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
      }
    }
    const limit = 10; // fixed page size: exactly 10 history entries per page
    const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const [user, canonical, apTransactions, walletTransactions, gameClaims, templatePurchases, rpLogs, approvals, districtDoc, spinRecords] = await Promise.all([
      User.findOne({ id: userId }).select('id name username ap points plusses goldenCoins silverPoints colorBalls goldenBalls balance_taka reputation_points').lean(),
      RewardHistory.find({ userId }).sort({ createdAt: -1 }).limit(5000).lean(),
      ApTransaction.find({ user_id: userId }).sort({ timestamp: -1 }).limit(5000).lean(),
      WalletTransaction.find({ userId, status: 'completed' }).sort({ createdAt: -1 }).limit(5000).lean(),
      GameClaim.find({ userId }).sort({ createdAt: -1 }).limit(2000).lean(),
      TemplatePurchase.find({ userId }).sort({ purchasedAt: -1 }).limit(2000).lean(),
      ReputationLog.find({ userId }).sort({ createdAt: -1 }).limit(2000).lean(),
      RewardApproval.find({ target_user_id: userId, status: { $in: ['Approved', 'Revoked'] } }).sort({ created_at: -1 }).limit(2000).lean(),
      DistrictConquest.findById('district-conquest-bd').select('state.ledger').lean().catch(() => null),
      SpinRecord.find({ userId }).sort({ createdAt: -1 }).limit(2000).lean(),
    ]);
    if (!user) return res.status(404).json({ error: 'User not found.' });
    if (isOtherUser && offset === 0) {
      await logAdminAction({ byId: adminViewer.id, byName: adminViewer.name || adminViewer.username || '',
        action: 'View Reward History', targetId: userId, targetType: 'user',
        details: `Admin viewed All Reward History for ${user.name || user.username || userId}` });
    }
    const rpHistory = buildRpHistory({ userId, balance: user.reputation_points || 0, logs: rpLogs, approvals,
      walletTransactions: walletTransactions.filter(t => t.currency === 'reputation_points'),
      templatePurchases: templatePurchases.filter(t => t.currency === 'RP') });
    const districtLedger = ((districtDoc && districtDoc.state && districtDoc.state.ledger) || []).filter(l => l.userId === userId);
    const all = buildRewardHistory({ canonical, apTransactions, walletTransactions, gameClaims, templatePurchases, rpHistory, districtLedger, spinRecords,
      balances: { ap: user.ap || 0, xp: user.points || 0, plusses: user.plusses || 0, gold: user.goldenCoins || 0,
        silver: user.silverPoints || 0, colorBall: user.colorBalls || 0, goldenBall: user.goldenBalls || 0, taka: user.balance_taka || 0 } });
    const filtered = filterRewardHistory(all, { currency: req.query.currency, source: req.query.source, q: req.query.q });
    res.json({ targetUserId: userId, viewerAccess: isOtherUser ? 'admin' : 'owner', total: filtered.length, totalPages: Math.max(1, Math.ceil(filtered.length / limit)), page: Math.floor(offset / limit) + 1, limit, offset, hasMore: offset + limit < filtered.length,
      currencies: Object.entries(CURRENCIES).map(([key, v]) => ({ key, ...v })),
      sources: [...new Set(all.map(e => e.sourceType))].sort(),
      history: filtered.slice(offset, offset + limit) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
