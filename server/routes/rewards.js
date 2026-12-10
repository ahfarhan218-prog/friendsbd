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
    res.json({ success: true, points: updated.points, bonus: 20 });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
