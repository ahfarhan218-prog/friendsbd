const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { isPremiumActive, premiumQuery } = require('../utils/membership');
const { goldDiscountedPrice } = require('../utils/verifiedTick');
const { recordRpHistory } = require('../utils/rpHistory');
const { recordRewardHistory } = require('../utils/rewardHistory');

// ── Elite Member Tools (Phase 3: ECONOMY) ───────────────────────────────
// Monthly gift + 1-year anniversary reward. Both are server-enforced:
// the gift/anniversary state is read from the User doc, the grant is a
// single atomic findOneAndUpdate whose filter already encodes
// "active Elite AND not yet claimed", so a double-claim (even two
// concurrent requests) can only ever match once — the second gets a
// 409 and no second grant. The client only displays the server's
// answer; it never decides eligibility or amounts.
//
//   Monthly gift:    +5 Golden Coins + 50 RP, once per calendar month
//                    (Asia/Dhaka YYYY-MM, same convention as the
//                    claim-coin / spin daily keys).
//   Anniversary:     at 1 year of CONTINUOUS Elite tenure (eliteSince,
//                    preserved across renewals while Elite stays
//                    unexpired, reset on re-upgrade after a lapse):
//                    +10 Golden Coins + 100 RP + the `elite_anniversary`
//                    badge, once ever.
const MONTHLY_GIFT = { goldenCoins: 5, reputation_points: 50 };
const ANNIVERSARY_GIFT = { goldenCoins: 10, reputation_points: 100, badge: 'elite_anniversary' };

// Asia/Dhaka YYYY-MM of "now" (gift month key).
function dhakaMonth(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 7);
}

function eliteStatusOf(user, now = Date.now()) {
  const isElite = isPremiumActive(user, now);
  const eliteSince = typeof user.eliteSince === 'number' ? user.eliteSince : null;
  const anniversaryAt = eliteSince ? eliteSince + YEAR_MS : null;
  return {
    isElite,
    premiumExpiry: user.premiumExpiry || null,
    eliteSince,
    monthlyGift: {
      month: dhakaMonth(now),
      claimed: user.eliteMonthlyGiftClaimed === dhakaMonth(now),
      gift: MONTHLY_GIFT,
    },
    anniversary: {
      anniversaryAt,
      claimed: user.eliteAnniversaryClaimed === true,
      // Eligible only while Elite is active AND the tenure is a year old
      // AND the one-time gift was never granted.
      eligible: isElite && anniversaryAt !== null && now >= anniversaryAt && user.eliteAnniversaryClaimed !== true,
      gift: ANNIVERSARY_GIFT,
    },
  };
}

// Security (C-2): Elite pricing is a SERVER-SIDE table. The client only
// sends `days`; the cost is looked up here and the balance is debited
// with a conditional atomic $inc, so a caller can no longer buy 10 years
// of Premium for 1 RP / 1 taka, drain a victim, or upgrade anyone else.
// Price table mirrors the tiers shown in the frontend
// (pages/EliteUpgradeDashboard.tsx RP_TIERS / TAKA_TIERS).
const RP_PRICES = { 30: 20, 60: 35, 90: 50 };       // days -> reputation points
const TAKA_PRICES = { 30: 50, 60: 80, 90: 100 };   // days -> taka
const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MS = 365 * DAY_MS; // one Elite year, for the anniversary reward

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
  // Continuous-tenure rule (Phase 3 anniversary): preserve eliteSince
  // only while the current tenure is still active; a lapsed Elite (or a
  // first-time upgrade) starts a fresh tenure clock at now. Renewals
  // before expiry never move the clock.
  const continuous = user.eliteSince && isPremiumActive(user);
  const eliteSince = continuous ? user.eliteSince : Date.now();
  const updated = await User.findOneAndUpdate(
    { id: userId },
    { $set: { premiumExpiry: eliteExpiry, elite_active_until: eliteExpiry, isPremium: true, eliteSince } },
    { new: true }
  ).lean();
  return { updated, eliteExpiry };
}

// GET /api/elite/status — the caller's Elite economy state: active flag,
// tenure start, monthly-gift state for the current Dhaka month, and
// anniversary state (eligible / claimed / next date). Read-only.
router.get('/status', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    res.json(eliteStatusOf(user));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/elite/monthly-gift — claim this month's Elite gift
// (+5 Golden Coins + 50 RP). Atomic: the filter already requires active
// Elite AND "not claimed this month", so the grant and the claim stamp
// land in one update and a re-claim (or a concurrent duplicate) matches
// nothing. Non-Elite / expired Elite get 403; already claimed gets 409.
router.post('/monthly-gift', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const month = dhakaMonth(now);
    const granted = await User.findOneAndUpdate(
      { id: req.user.id, ...premiumQuery(now), eliteMonthlyGiftClaimed: { $ne: month } },
      {
        $inc: { goldenCoins: MONTHLY_GIFT.goldenCoins, reputation_points: MONTHLY_GIFT.reputation_points },
        $set: { eliteMonthlyGiftClaimed: month },
      },
      { new: true }
    ).lean();
    if (granted) {
      await recordRpHistory({
        userId: req.user.id, amount: MONTHLY_GIFT.reputation_points, sourceType: 'elite_monthly_gift',
        reason: `Elite monthly gift (${month})`, actorName: 'System',
        balanceAfter: granted.reputation_points, referenceId: `elite-monthly:${month}`,
        idempotencyKey: `elite-monthly:${req.user.id}:${month}`,
      });
      await recordRewardHistory({ userId: req.user.id, currency: 'gold', amount: MONTHLY_GIFT.goldenCoins, sourceType: 'elite_monthly_gift', sourceLabel: 'Elite Monthly Gift', reason: `Elite monthly gift (${month})`, balanceAfter: granted.goldenCoins, idempotencyKey: `elite-monthly-gold:${req.user.id}:${month}` });
      return res.json({
        success: true,
        gift: MONTHLY_GIFT,
        month,
        goldenCoins: granted.goldenCoins,
        reputation_points: granted.reputation_points,
      });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (!isPremiumActive(me, now)) {
      return res.status(403).json({ error: 'The monthly Elite gift is for active Elite members.' });
    }
    return res.status(409).json({ error: `You already claimed your Elite gift for ${month}.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/elite/anniversary — claim the one-time 1-year Elite
// anniversary gift (+10 Golden Coins + 100 RP + the elite_anniversary
// badge). Atomic like the monthly gift: the filter requires active
// Elite AND a tenure of at least a year AND "never claimed", so the
// grant, the badge and the claimed stamp land in one update.
router.post('/anniversary', authenticateToken, async (req, res) => {
  try {
    const now = Date.now();
    const granted = await User.findOneAndUpdate(
      {
        id: req.user.id,
        ...premiumQuery(now),
        eliteSince: { $lte: now - YEAR_MS },
        eliteAnniversaryClaimed: { $ne: true },
      },
      {
        $inc: { goldenCoins: ANNIVERSARY_GIFT.goldenCoins, reputation_points: ANNIVERSARY_GIFT.reputation_points },
        $set: { eliteAnniversaryClaimed: true },
        $addToSet: { badges: ANNIVERSARY_GIFT.badge },
      },
      { new: true }
    ).lean();
    if (granted) {
      await recordRpHistory({
        userId: req.user.id, amount: ANNIVERSARY_GIFT.reputation_points, sourceType: 'elite_anniversary_gift',
        reason: 'Elite 1-year anniversary gift', actorName: 'System',
        balanceAfter: granted.reputation_points, referenceId: 'elite-anniversary',
        idempotencyKey: `elite-anniversary:${req.user.id}`,
      });
      await recordRewardHistory({ userId: req.user.id, currency: 'gold', amount: ANNIVERSARY_GIFT.goldenCoins, sourceType: 'elite_anniversary_gift', sourceLabel: 'Elite Anniversary Gift', reason: 'Elite 1-year anniversary gift', balanceAfter: granted.goldenCoins, idempotencyKey: `elite-anniversary-gold:${req.user.id}` });
      return res.json({
        success: true,
        gift: ANNIVERSARY_GIFT,
        goldenCoins: granted.goldenCoins,
        reputation_points: granted.reputation_points,
        badges: granted.badges || [],
      });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (!isPremiumActive(me, now)) {
      return res.status(403).json({ error: 'The Elite anniversary reward is for active Elite members.' });
    }
    if (me.eliteAnniversaryClaimed === true) {
      return res.status(409).json({ error: 'You already claimed your Elite anniversary reward.' });
    }
    if (!me.eliteSince) {
      return res.status(403).json({ error: 'No Elite tenure on record yet — your anniversary is counted from your first Elite upgrade.' });
    }
    const anniversaryAt = me.eliteSince + YEAR_MS;
    return res.status(403).json({
      error: `Your Elite anniversary is not here yet — it arrives on ${new Date(anniversaryAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/elite/upgrade-via-rp — Upgrade to Elite using Reputation Points
router.post('/upgrade-via-rp', authenticateToken, async (req, res) => {
  try {
    const days = parseDays(req.body);
    const cost = days === null ? undefined : RP_PRICES[days];
    if (cost === undefined) {
      return res.status(400).json({ error: 'Invalid plan. Choose 30, 60 or 90 days.' });
    }
    const userId = req.user.id;
    const meRp = await User.findOne({ id: userId }).lean();
    if (!meRp) return res.status(404).json({ error: 'User not found.' });
    const chargedRp = goldDiscountedPrice(cost, meRp);
    // Conditional atomic debit: only succeeds while RP still covers the cost.
    const debited = await User.findOneAndUpdate(
      { id: userId, reputation_points: { $gte: chargedRp } },
      { $inc: { reputation_points: -chargedRp } },
      { new: true }
    ).lean();
    if (!debited) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found.' });
      return res.status(400).json({ error: 'Insufficient Reputation Points.' });
    }
    const result = await applyUpgrade(userId, days).catch(() => null);
    if (!result) {
      // Wallet audit E16: the upgrade failed after the RP debit — refund
      // the RP instead of keeping it (user vanished / write failed).
      const refunded = await User.findOneAndUpdate({ id: userId }, { $inc: { reputation_points: chargedRp } }, { new: true }).lean();
      await recordRpHistory({
        userId, amount: chargedRp, sourceType: 'elite_upgrade_refund',
        reason: `Elite upgrade (${days} days) refunded — upgrade could not be applied`, actorName: 'System',
        balanceAfter: refunded?.reputation_points,
      });
      return res.status(404).json({ error: 'User not found; Reputation Points refunded.' });
    }
    await recordRpHistory({
      userId, amount: -chargedRp, sourceType: 'elite_upgrade',
      reason: `Elite upgrade (${days} days)`, actorName: 'System',
      balanceAfter: result.updated.reputation_points,
    });
    res.json({ success: true, newRp: result.updated.reputation_points, eliteExpiry: result.eliteExpiry, charged: chargedRp, listCost: cost, goldDiscountApplied: chargedRp !== cost });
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
    const meTaka = await User.findOne({ id: userId }).lean();
    if (!meTaka) return res.status(404).json({ error: 'User not found.' });
    const chargedTaka = goldDiscountedPrice(cost, meTaka);
    // Conditional atomic debit: only succeeds while the taka balance covers it.
    const debited = await User.findOneAndUpdate(
      { id: userId, balance_taka: { $gte: chargedTaka } },
      { $inc: { balance_taka: -chargedTaka } },
      { new: true }
    ).lean();
    if (!debited) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found.' });
      return res.status(400).json({ error: 'Insufficient Taka balance.' });
    }
    const result = await applyUpgrade(userId, days).catch(() => null);
    if (!result) {
      // Wallet audit E16: the upgrade failed after the taka debit — refund
      // the taka instead of keeping it.
      await User.findOneAndUpdate({ id: userId }, { $inc: { balance_taka: chargedTaka } });
      return res.status(404).json({ error: 'User not found; Taka refunded.' });
    }
    res.json({ success: true, newTaka: result.updated.balance_taka, eliteExpiry: result.eliteExpiry, charged: chargedTaka, listCost: cost, goldDiscountApplied: chargedTaka !== cost });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.MONTHLY_GIFT = MONTHLY_GIFT;
module.exports.ANNIVERSARY_GIFT = ANNIVERSARY_GIFT;
module.exports.YEAR_MS = YEAR_MS;
module.exports.eliteStatusOf = eliteStatusOf;
module.exports.dhakaMonth = dhakaMonth;
