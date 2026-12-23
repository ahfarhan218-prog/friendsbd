// Profile shop (site-features build, 2026-12-06).
// GET /catalog — server-side catalog (prices are server constants, never
// client-supplied). POST /buy — atomic deduct + cosmetics[] add (409 if
// insufficient / already owned). POST /activate — equip an owned item.
// AP spend (economy group C): every item also carries an `apCost`
// (300–1500 AP by tier, vs ~50–150 AP/day for an active member, so a
// badge is a few days of activity and a theme/elite frame is a few
// weeks). POST /buy { itemId, payWith } — payWith is allow-listed to
// 'ap' or the item's own costCurrency (omitted = costCurrency, the
// pre-AP behaviour); any other currency, and any client-sent price, is
// rejected/ignored. The charged price always comes from this catalog.
// POST /vip-day-pass — 100 golden for 24h of premium (premiumUntil;
// effective premium is computed in ONE place: utils/membership).
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { deductBalance, logSpend, recordApSpend, balanceInc } = require('../utils/economy');
const { isPremiumActive } = require('../utils/membership');
const { goldDiscountedPrice, hasGoldTick } = require('../utils/verifiedTick');

const SHOP_CATALOG = [
  { id: 'frame_gold', kind: 'frame', name: 'Golden Frame', cost: 500, costCurrency: 'points', apCost: 800, preview: 'gold' },
  { id: 'frame_neon', kind: 'frame', name: 'Neon Frame', cost: 300, costCurrency: 'points', apCost: 500, preview: 'neon' },
  { id: 'frame_royal', kind: 'frame', name: 'Royal Frame', cost: 800, costCurrency: 'points', apCost: 1200, preview: 'royal' },
  // Phase 3 (Elite economy): Elite-only frames, bought with RP. The
  // purchase is gated server-side in POST /buy (eliteOnly + active
  // Elite) — a non-Elite caller gets 403 even when calling the endpoint
  // directly. Equipping uses the existing POST /activate flow.
  { id: 'frame_elite_crown', kind: 'frame', name: 'Elite Crown Frame', cost: 400, costCurrency: 'reputation_points', apCost: 1000, preview: 'crown', eliteOnly: true },
  { id: 'frame_elite_phoenix', kind: 'frame', name: 'Elite Phoenix Frame', cost: 600, costCurrency: 'reputation_points', apCost: 1300, preview: 'phoenix', eliteOnly: true },
  { id: 'frame_elite_diamond', kind: 'frame', name: 'Elite Diamond Frame', cost: 1000, costCurrency: 'reputation_points', apCost: 1500, preview: 'diamond', eliteOnly: true },
  { id: 'badge_red', kind: 'badgeColor', name: 'Red Badge', cost: 200, costCurrency: 'points', apCost: 300, preview: '#ef4444' },
  { id: 'badge_blue', kind: 'badgeColor', name: 'Blue Badge', cost: 200, costCurrency: 'points', apCost: 300, preview: '#2563eb' },
  { id: 'badge_gold', kind: 'badgeColor', name: 'Gold Badge', cost: 400, costCurrency: 'reputation_points', apCost: 700, preview: '#f59e0b' },
  { id: 'name_gold', kind: 'nameColor', name: 'Golden Name', cost: 300, costCurrency: 'points', apCost: 500, preview: '#f59e0b' },
  { id: 'name_rainbow', kind: 'nameColor', name: 'Rainbow Name', cost: 500, costCurrency: 'reputation_points', apCost: 900, preview: 'rainbow' },
  { id: 'theme_ocean', kind: 'theme', name: 'Ocean Theme', cost: 1000, costCurrency: 'points', apCost: 1500, preview: 'ocean' },
  { id: 'theme_midnight', kind: 'theme', name: 'Midnight Theme', cost: 1000, costCurrency: 'points', apCost: 1500, preview: 'midnight' },
  { id: 'style_fire', kind: 'shoutStyle', name: 'Fire Shout Style', cost: 150, costCurrency: 'reputation_points', apCost: 400, preview: 'fire' },
  { id: 'style_neon', kind: 'shoutStyle', name: 'Neon Shout Style', cost: 150, costCurrency: 'reputation_points', apCost: 400, preview: 'neon' },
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
// One discount rule for every shop currency (points / RP / AP alike):
// Gold Tick 50% off is the best discount and does not stack with the
// Elite 10% (50% total, not 55%).
function discountedPrice(listCost, isElite, user) {
  if (user && hasGoldTick(user)) return goldDiscountedPrice(listCost, user);
  if (!isElite) return listCost;
  return Math.round((listCost * (100 - ELITE_SHOP_DISCOUNT_PCT)) / 100);
}
function discountedCost(item, isElite, user) {
  return discountedPrice(item.cost, isElite, user);
}
function discountedApCost(item, isElite, user) {
  return discountedPrice(item.apCost, isElite, user);
}

const VIP_DAY_PASS_COST_GOLDEN = 100;

router.get('/catalog', authenticateToken, async (req, res) => {
  // Each item carries its list price (`cost`) AND the price this caller
  // actually pays (`discountedCost`, 10% off for active Elite). The Shop
  // UI shows discountedCost — it never computes a price itself.
  const me = await User.findOne({ id: req.user.id }).lean();
  const isElite = isPremiumActive(me);
  res.json(SHOP_CATALOG.map((item) => ({
    ...item,
    discountedCost: discountedCost(item, isElite, me),
    discountedApCost: discountedApCost(item, isElite, me),
    goldDiscount: hasGoldTick(me),
  })));
});

router.post('/buy', authenticateToken, async (req, res) => {
  try {
    const { itemId, payWith } = req.body || {};
    const item = SHOP_CATALOG.find(i => i.id === itemId);
    if (!item) return res.status(400).json({ error: 'Unknown shop item.' });
    // AP spend: payWith is allow-listed — 'ap', or the item's own
    // costCurrency, or omitted (costCurrency, pre-AP behaviour). Any
    // other currency is rejected; a client-sent price/cost is never
    // read, the catalog above is the only price source.
    if (payWith !== undefined && payWith !== 'ap' && payWith !== item.costCurrency) {
      return res.status(400).json({ error: 'Invalid payment currency for this item.' });
    }
    const field = payWith === 'ap' ? 'ap' : item.costCurrency;
    const listCost = field === 'ap' ? item.apCost : item.cost;
    // Phase 3: Elite-only items (the Elite frames) can only be bought by
    // active Elite members — checked here, server-side, before any debit,
    // whichever currency pays. The price charged is the discounted price
    // (Gold Tick 50% / Elite 10%, same rule for AP as points/RP).
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    const isElite = isPremiumActive(me);
    if (item.eliteOnly && !isElite) {
      return res.status(403).json({ error: `${item.name} is for active Elite members only.` });
    }
    const chargedCost = discountedPrice(listCost, isElite, me);
    // Atomic: deduct only when the balance covers the CHARGED cost AND
    // the item is not already owned — one update, no check-then-act race.
    // An AP debit mirrors to balance_ap in the same update (balanceInc);
    // totalAp/weeklyAp/todayAp (earned counters) are not touched.
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, [field]: { $gte: chargedCost }, cosmetics: { $ne: itemId } },
      { $inc: balanceInc(field, -chargedCost), $addToSet: { cosmetics: itemId } },
      { new: true }
    ).lean();
    if (!updated) {
      const mine = await User.findOne({ id: req.user.id }).lean();
      if (!mine) return res.status(404).json({ error: 'User not found.' });
      if ((mine.cosmetics || []).includes(itemId)) {
        return res.status(409).json({ error: 'You already own this item.' });
      }
      const label = field === 'ap' ? 'AP' : field === 'reputation_points' ? 'RP' : 'pts';
      const have = Math.round((Number(mine[field]) || 0) * 100) / 100;
      return res.status(400).json({ error: `Not enough ${label} to buy ${item.name} (${chargedCost} ${label} needed, you have ${have} ${label}).` });
    }
    await logSpend(req.user.id, field, chargedCost, `Profile shop: ${item.name}`, updated[field]);
    if (field === 'ap') await recordApSpend(req.user.id, chargedCost, 'SHOP_PURCHASE', itemId);
    res.json({
      success: true,
      item,
      cosmetics: updated.cosmetics || [],
      payWith: field,
      listCost,
      chargedCost,
      paid: chargedCost,
      balance: updated[field],
      discountApplied: chargedCost !== listCost,
      goldDiscountApplied: hasGoldTick(me),
      points: updated.points,
      reputation_points: updated.reputation_points,
      ap: updated.ap,
      balance_ap: updated.balance_ap,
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
module.exports.discountedApCost = discountedApCost;
module.exports.discountedPrice = discountedPrice;
