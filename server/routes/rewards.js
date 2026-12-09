// Rewards Hub — server-side redeem + daily check-in (silent-write
// round 2, 2026-12-06).
//
// The Rewards page used to "redeem" purely client-side: it PATCHed
// /users/:id with { points } and NO Authorization header, and `points`
// is not in that route's self-update allow-list (C-3), so the deduction
// was silently dropped and reverted on reload — while the item stayed
// OWNED in localStorage only. The same broken PATCH powered the daily
// check-in (+20), which likewise never persisted. Redeeming and
// checking in now go through this endpoint:
//  - POST /redeem: cost is validated against a server-side catalog
//    (never the client-sent cost) and the deduction is atomic — the
//    update only applies while points >= cost, and $addToSet records
//    the claim on the user, so OWNED survives reloads and devices.
//    Re-redeeming an owned item is rejected (409).
//  - POST /check-in: +20 once per calendar day (Asia/Dhaka), guarded
//    server-side by lastCheckIn, so reloading the page cannot farm it.
// Neither flow files a reward-approval request: approvals are the
// staff plusses/RP flow (POST /api/reward-approvals via the
// /reward-form page), not the points shop.
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { maybeNotifyLevelUp } = require('../utils/pushSender');

// Server-side catalog — must match the Redeem Shop in pages/Rewards.tsx.
const REDEEM_CATALOG = {
  gold_name: { cost: 200, label: 'Golden Name' },
  double_xp: { cost: 500, label: '2X XP Booster' },
  chat_bubble: { cost: 350, label: 'Neon Bubble' },
  exclusive_tag: { cost: 1000, label: 'Elite Tag' },
};

// POST /api/rewards/redeem — { itemId }. Caller = token holder.
router.post('/redeem', authenticateToken, async (req, res) => {
  try {
    const { itemId } = req.body || {};
    const item = itemId && REDEEM_CATALOG[itemId];
    if (!item) return res.status(400).json({ error: 'Unknown reward item.' });
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, points: { $gte: item.cost }, claimedRewards: { $ne: itemId } },
      { $inc: { points: -item.cost }, $addToSet: { claimedRewards: itemId } },
      { new: true }
    ).lean();
    if (!updated) {
      const owned = await User.findOne({ id: req.user.id, claimedRewards: itemId }).lean();
      if (owned) return res.status(409).json({ error: 'You already own this reward.' });
      return res.status(400).json({ error: 'Not enough points to redeem this reward.' });
    }
    res.json({ success: true, itemId, label: item.label, cost: item.cost, points: updated.points, claimedRewards: updated.claimedRewards || [] });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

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
