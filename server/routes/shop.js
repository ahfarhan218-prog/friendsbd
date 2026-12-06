// Profile shop (site-features build, 2026-12-06).
// GET /catalog — server-side catalog (prices are server constants, never
// client-supplied). POST /buy — atomic deduct + cosmetics[] add (409 if
// insufficient / already owned). POST /activate — equip an owned item.
// POST /vip-day-pass — 100 golden for 24h of premium (premiumUntil;
// effective premium is computed in ONE place: utils/membership).
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { deductBalance, logSpend } = require('../utils/economy');
const { isPremiumActive } = require('../utils/membership');

const SHOP_CATALOG = [
  { id: 'frame_gold', kind: 'frame', name: 'Golden Frame', cost: 500, costCurrency: 'points', preview: 'gold' },
  { id: 'frame_neon', kind: 'frame', name: 'Neon Frame', cost: 300, costCurrency: 'points', preview: 'neon' },
  { id: 'frame_royal', kind: 'frame', name: 'Royal Frame', cost: 800, costCurrency: 'points', preview: 'royal' },
  { id: 'badge_red', kind: 'badgeColor', name: 'Red Badge', cost: 200, costCurrency: 'points', preview: '#ef4444' },
  { id: 'badge_blue', kind: 'badgeColor', name: 'Blue Badge', cost: 200, costCurrency: 'points', preview: '#2563eb' },
  { id: 'badge_gold', kind: 'badgeColor', name: 'Gold Badge', cost: 400, costCurrency: 'reputation_points', preview: '#f59e0b' },
  { id: 'name_gold', kind: 'nameColor', name: 'Golden Name', cost: 300, costCurrency: 'points', preview: '#f59e0b' },
  { id: 'name_rainbow', kind: 'nameColor', name: 'Rainbow Name', cost: 500, costCurrency: 'reputation_points', preview: 'rainbow' },
  { id: 'theme_ocean', kind: 'theme', name: 'Ocean Theme', cost: 1000, costCurrency: 'points', preview: 'ocean' },
  { id: 'theme_midnight', kind: 'theme', name: 'Midnight Theme', cost: 1000, costCurrency: 'points', preview: 'midnight' },
  { id: 'style_fire', kind: 'shoutStyle', name: 'Fire Shout Style', cost: 150, costCurrency: 'reputation_points', preview: 'fire' },
  { id: 'style_neon', kind: 'shoutStyle', name: 'Neon Shout Style', cost: 150, costCurrency: 'reputation_points', preview: 'neon' },
];

const VIP_DAY_PASS_COST_GOLDEN = 100;

router.get('/catalog', authenticateToken, async (req, res) => {
  res.json(SHOP_CATALOG);
});

router.post('/buy', authenticateToken, async (req, res) => {
  try {
    const { itemId } = req.body || {};
    const item = SHOP_CATALOG.find(i => i.id === itemId);
    if (!item) return res.status(400).json({ error: 'Unknown shop item.' });
    // Atomic: deduct only when the balance covers the cost AND the item
    // is not already owned — one update, no check-then-act race.
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, [item.costCurrency]: { $gte: item.cost }, cosmetics: { $ne: itemId } },
      { $inc: { [item.costCurrency]: -item.cost }, $addToSet: { cosmetics: itemId } },
      { new: true }
    ).lean();
    if (!updated) {
      const me = await User.findOne({ id: req.user.id }).lean();
      if (!me) return res.status(404).json({ error: 'User not found.' });
      if ((me.cosmetics || []).includes(itemId)) {
        return res.status(409).json({ error: 'You already own this item.' });
      }
      return res.status(400).json({ error: 'Not enough balance to buy this item.' });
    }
    await logSpend(req.user.id, item.costCurrency, item.cost, `Profile shop: ${item.name}`);
    res.json({ success: true, item, cosmetics: updated.cosmetics || [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    res.json({ cosmetics: me.cosmetics || [], activeCosmetics: me.activeCosmetics || {} });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/activate', authenticateToken, async (req, res) => {
  try {
    const { itemId } = req.body || {};
    const item = SHOP_CATALOG.find(i => i.id === itemId);
    if (!item) return res.status(400).json({ error: 'Unknown shop item.' });
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (!(me.cosmetics || []).includes(itemId)) {
      return res.status(403).json({ error: 'You do not own this item yet.' });
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { [`activeCosmetics.${item.kind}`]: itemId } },
      { new: true }
    ).lean();
    res.json({ success: true, activeCosmetics: updated.activeCosmetics || {} });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/vip-day-pass', authenticateToken, async (req, res) => {
  try {
    const paid = await deductBalance(req.user.id, 'goldenCoins', VIP_DAY_PASS_COST_GOLDEN, 'VIP day pass');
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins for a VIP day pass (${VIP_DAY_PASS_COST_GOLDEN} golden).` });
    }
    const premiumUntil = Date.now() + 24 * 3600 * 1000;
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { premiumUntil } },
      { new: true }
    ).lean();
    if (!updated) {
      // Extremely unlikely (user vanished mid-request) — refund.
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { goldenCoins: VIP_DAY_PASS_COST_GOLDEN } });
      return res.status(404).json({ error: 'User not found.' });
    }
    res.json({ success: true, premiumUntil, isPremium: isPremiumActive(updated), goldenCoins: updated.goldenCoins });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.SHOP_CATALOG = SHOP_CATALOG;
