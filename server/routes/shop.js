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
const { goldDiscountedPrice, hasGoldTick } = require('../utils/verifiedTick');

const SHOP_CATALOG = [
  { id: 'frame_gold', kind: 'frame', name: 'Golden Frame', cost: 500, costCurrency: 'points', preview: 'gold' },
  { id: 'frame_neon', kind: 'frame', name: 'Neon Frame', cost: 300, costCurrency: 'points', preview: 'neon' },
  { id: 'frame_royal', kind: 'frame', name: 'Royal Frame', cost: 800, costCurrency: 'points', preview: 'royal' },
  // Phase 3 (Elite economy): Elite-only frames, bought with RP. The
  // purchase is gated server-side in POST /buy (eliteOnly + active
  // Elite) — a non-Elite caller gets 403 even when calling the endpoint
  // directly. Equipping uses the existing POST /activate flow.
  { id: 'frame_elite_crown', kind: 'frame', name: 'Elite Crown Frame', cost: 400, costCurrency: 'reputation_points', preview: 'crown', eliteOnly: true },
  { id: 'frame_elite_phoenix', kind: 'frame', name: 'Elite Phoenix Frame', cost: 600, costCurrency: 'reputation_points', preview: 'phoenix', eliteOnly: true },
  { id: 'frame_elite_diamond', kind: 'frame', name: 'Elite Diamond Frame', cost: 1000, costCurrency: 'reputation_points', preview: 'diamond', eliteOnly: true },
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

// Phase 3 (Elite economy): active Elite members pay 10% less for every
// shop item. Rounding rule: round to the nearest whole unit
// (Math.round on list price x 0.9). Every current catalog price is a
// multiple of 10, so the discount is exact today; the rule only matters
// for future prices. The discount is computed HERE, server-side, at
// purchase time from the buyer's Elite status — never from a
// client-sent price. The VIP day pass is not a catalog item, so it is
// not discounted.
const ELITE_SHOP_DISCOUNT_PCT = 10;
function discountedCost(item, isElite, user) {
  // Gold Tick 50% off is the best discount and does not stack with the
  // Elite 10% (50% total, not 55%).
  if (user && hasGoldTick(user)) return goldDiscountedPrice(item.cost, user);
  if (!isElite) return item.cost;
  return Math.round((item.cost * (100 - ELITE_SHOP_DISCOUNT_PCT)) / 100);
}

const VIP_DAY_PASS_COST_GOLDEN = 100;

router.get('/catalog', authenticateToken, async (req, res) => {
  // Each item carries its list price (`cost`) AND the price this caller
  // actually pays (`discountedCost`, 10% off for active Elite). The Shop
  // UI shows discountedCost — it never computes a price itself.
  const me = await User.findOne({ id: req.user.id }).lean();
  const isElite = isPremiumActive(me);
  res.json(SHOP_CATALOG.map((item) => ({ ...item, discountedCost: discountedCost(item, isElite, me), goldDiscount: hasGoldTick(me) })));
});

router.post('/buy', authenticateToken, async (req, res) => {
  try {
    const { itemId } = req.body || {};
    const item = SHOP_CATALOG.find(i => i.id === itemId);
    if (!item) return res.status(400).json({ error: 'Unknown shop item.' });
    // Phase 3: Elite-only items (the Elite frames) can only be bought by
    // active Elite members — checked here, server-side, before any debit.
    // The price charged is the Elite-discounted price (10% off) for
    // active Elite, the list price for everyone else.
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    const isElite = isPremiumActive(me);
    if (item.eliteOnly && !isElite) {
      return res.status(403).json({ error: `${item.name} is for active Elite members only.` });
    }
    const chargedCost = discountedCost(item, isElite, me);
    // Atomic: deduct only when the balance covers the CHARGED cost AND
    // the item is not already owned — one update, no check-then-act race.
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, [item.costCurrency]: { $gte: chargedCost }, cosmetics: { $ne: itemId } },
      { $inc: { [item.costCurrency]: -chargedCost }, $addToSet: { cosmetics: itemId } },
      { new: true }
    ).lean();
    if (!updated) {
      const mine = await User.findOne({ id: req.user.id }).lean();
      if (!mine) return res.status(404).json({ error: 'User not found.' });
      if ((mine.cosmetics || []).includes(itemId)) {
        return res.status(409).json({ error: 'You already own this item.' });
      }
      return res.status(400).json({ error: 'Not enough balance to buy this item.' });
    }
    await logSpend(req.user.id, item.costCurrency, chargedCost, `Profile shop: ${item.name}`, updated.reputation_points);
    res.json({
      success: true,
      item,
      cosmetics: updated.cosmetics || [],
      listCost: item.cost,
      chargedCost,
      discountApplied: chargedCost !== item.cost,
      goldDiscountApplied: hasGoldTick(me),
      points: updated.points,
      reputation_points: updated.reputation_points,
    });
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
    const me = await User.findOne({ id: req.user.id }).lean();
    const cost = me ? goldDiscountedPrice(VIP_DAY_PASS_COST_GOLDEN, me) : VIP_DAY_PASS_COST_GOLDEN;
    const paid = await deductBalance(req.user.id, 'goldenCoins', cost, 'VIP day pass');
    if (!paid) {
      return res.status(400).json({ error: `Not enough golden coins for a VIP day pass (${cost} golden).` });
    }
    const premiumUntil = Date.now() + 24 * 3600 * 1000;
    const updated = await User.findOneAndUpdate(
      { id: req.user.id },
      { $set: { premiumUntil } },
      { new: true }
    ).lean();
    if (!updated) {
      // Extremely unlikely (user vanished mid-request) — refund.
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { goldenCoins: cost } });
      return res.status(404).json({ error: 'User not found.' });
    }
    res.json({ success: true, premiumUntil, isPremium: isPremiumActive(updated), goldenCoins: updated.goldenCoins, chargedCost: cost, listCost: VIP_DAY_PASS_COST_GOLDEN });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.SHOP_CATALOG = SHOP_CATALOG;
module.exports.ELITE_SHOP_DISCOUNT_PCT = ELITE_SHOP_DISCOUNT_PCT;
module.exports.discountedCost = discountedCost;
