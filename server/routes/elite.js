const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// Security (C-2): Elite pricing is a SERVER-SIDE table. The client only
// sends `days`; the cost is looked up here and the balance is debited
// with a conditional atomic $inc, so a caller can no longer buy 10 years
// of Premium for 1 RP / 1 taka, drain a victim, or upgrade anyone else.
// Price table mirrors the tiers shown in the frontend
// (pages/EliteUpgradeDashboard.tsx RP_TIERS / TAKA_TIERS).
const RP_PRICES = { 30: 20, 60: 35, 90: 50 };       // days -> reputation points
const TAKA_PRICES = { 30: 50, 60: 80, 90: 100 };   // days -> taka
const DAY_MS = 24 * 60 * 60 * 1000;

function parseDays(body) {
  const days = Number(body && body.days);
  if (!Number.isInteger(days)) return null;
  return days;
}

async function applyUpgrade(userId, days) {
  // Extend from the later of now / current expiry, read AFTER the debit.
  const user = await User.findOne({ id: userId }).lean();
  if (!user) return null;
  const baseTime = Math.max(Date.now(), user.premiumExpiry || 0);
  const eliteExpiry = baseTime + days * DAY_MS;
  const updated = await User.findOneAndUpdate(
    { id: userId },
    { $set: { premiumExpiry: eliteExpiry, elite_active_until: eliteExpiry, isPremium: true } },
    { new: true }
  ).lean();
  return { updated, eliteExpiry };
}

// POST /api/elite/upgrade-via-rp — Upgrade to Elite using Reputation Points
router.post('/upgrade-via-rp', authenticateToken, async (req, res) => {
  try {
    const days = parseDays(req.body);
    const cost = days === null ? undefined : RP_PRICES[days];
    if (cost === undefined) {
      return res.status(400).json({ error: 'Invalid plan. Choose 30, 60 or 90 days.' });
    }
    const userId = req.user.id;
    // Conditional atomic debit: only succeeds while RP still covers the cost.
    const debited = await User.findOneAndUpdate(
      { id: userId, reputation_points: { $gte: cost } },
      { $inc: { reputation_points: -cost } },
      { new: true }
    ).lean();
    if (!debited) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found.' });
      return res.status(400).json({ error: 'Insufficient Reputation Points.' });
    }
    const result = await applyUpgrade(userId, days);
    if (!result) return res.status(404).json({ error: 'User not found.' });
    res.json({ success: true, newRp: result.updated.reputation_points, eliteExpiry: result.eliteExpiry });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/elite/upgrade-via-wallet — Upgrade to Elite using Taka Wallet
router.post('/upgrade-via-wallet', authenticateToken, async (req, res) => {
  try {
    const days = parseDays(req.body);
    const cost = days === null ? undefined : TAKA_PRICES[days];
    if (cost === undefined) {
      return res.status(400).json({ error: 'Invalid plan. Choose 30, 60 or 90 days.' });
    }
    const userId = req.user.id;
    // Conditional atomic debit: only succeeds while the taka balance covers it.
    const debited = await User.findOneAndUpdate(
      { id: userId, balance_taka: { $gte: cost } },
      { $inc: { balance_taka: -cost } },
      { new: true }
    ).lean();
    if (!debited) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found.' });
      return res.status(400).json({ error: 'Insufficient Taka balance.' });
    }
    const result = await applyUpgrade(userId, days);
    if (!result) return res.status(404).json({ error: 'User not found.' });
    res.json({ success: true, newTaka: result.updated.balance_taka, eliteExpiry: result.eliteExpiry });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
