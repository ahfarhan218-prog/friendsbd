// Lucky spin (site-features build, 2026-12-06).
// POST /api/spin — 20 silver per spin, server-side weighted random:
// 60% +10 silver, 25% +50 points, 10% +5 golden, 4% random cosmetic
// (frame), 1% jackpot 500 points. Daily cap 10 spins/user, enforced
// atomically on the User doc (spinDay/spinsToday). Deduction is atomic
// with a balance guard; a failed cap claim refunds the deduction.
//
// Phase 3 (Elite economy): active Elite members get DOUBLE the numeric
// prize (silver +10 -> +20, points +50 -> +100, golden +5 -> +10,
// jackpot 500 -> 1000). The multiplier is applied server-side from the
// claimant's Elite status; the cosmetic prize is unchanged (one random
// frame — doubling a unique cosmetic is meaningless). The response
// carries eliteMultiplier (2 or 1) so the client only displays the
// server's result. Cost (20 silver) and daily cap (10) are unchanged.
const express = require('express');
const { recordXpEarned } = require('../utils/xp');
const router = express.Router();
const User = require('../models/User');
const SpinRecord = require('../models/SpinRecord');
const { authenticateToken } = require('../middleware/auth');
const { isPremiumActive } = require('../utils/membership');
const { SHOP_CATALOG } = require('./shop');

const SPIN_COST_SILVER = 20;
const DAILY_CAP = 10;
const ELITE_SPIN_MULTIPLIER = 2;

// Pure weight table — exported for the harness (weights must sum to 1).
const SPIN_PRIZES = [
  { type: 'silver', amount: 10, weight: 0.60, label: '+10 silver' },
  { type: 'points', amount: 50, weight: 0.25, label: '+50 points' },
  { type: 'golden', amount: 5, weight: 0.10, label: '+5 golden' },
  { type: 'cosmetic', amount: 0, weight: 0.04, label: 'Random frame' },
  { type: 'jackpot', amount: 500, weight: 0.01, label: 'Jackpot! +500 points' },
];

function rollPrize(random = Math.random()) {
  let acc = 0;
  for (const p of SPIN_PRIZES) {
    acc += p.weight;
    if (random < acc) return p;
  }
  return SPIN_PRIZES[SPIN_PRIZES.length - 1];
}

function dhakaTodayAndReset(now = new Date()) {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  const [y, m, d] = today.split('-').map(Number);
  const resetAt = Date.UTC(y, m - 1, d + 1) - 6 * 60 * 60 * 1000;
  return { today, resetAt };
}

router.get('/status', authenticateToken, async (req, res) => {
  try {
    const { today, resetAt } = dhakaTodayAndReset();
    const user = await User.findOne({ id: req.user.id }).select('spinDay spinsToday').lean();
    const spinsToday = user && user.spinDay === today ? Math.min(DAILY_CAP, Math.max(0, Number(user.spinsToday) || 0)) : 0;
    res.json({ spinsToday, spinsLeft: DAILY_CAP - spinsToday, dailyCap: DAILY_CAP, resetAt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { today, resetAt } = dhakaTodayAndReset();
    // 1) Atomic deduct with balance guard.
    const paid = await User.findOneAndUpdate(
      { id: req.user.id, silverPoints: { $gte: SPIN_COST_SILVER } },
      { $inc: { silverPoints: -SPIN_COST_SILVER } },
      { new: true }
    ).lean();
    if (!paid) {
      return res.status(400).json({ error: `Not enough silver points to spin (${SPIN_COST_SILVER} silver).` });
    }
    // 2) Atomic daily-cap claim (same-day increment, or new-day reset).
    let claimed = await User.findOneAndUpdate(
      { id: req.user.id, spinDay: today, spinsToday: { $lt: DAILY_CAP } },
      { $inc: { spinsToday: 1 } },
      { new: true }
    ).lean();
    if (!claimed) {
      claimed = await User.findOneAndUpdate(
        { id: req.user.id, $or: [{ spinDay: { $ne: today } }, { spinDay: { $exists: false } }] },
        { $set: { spinDay: today, spinsToday: 1 } },
        { new: true }
      ).lean();
    }
    if (!claimed) {
      // Cap reached — refund the spin cost.
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { silverPoints: SPIN_COST_SILVER } });
      return res.status(409).json({ error: `Daily spin limit reached (${DAILY_CAP}/day).`, spinsToday: DAILY_CAP, spinsLeft: 0, dailyCap: DAILY_CAP, resetAt });
    }

    // 3) Roll the prize server-side. Active Elite members get double
    // the numeric prize (Phase 3); the cosmetic prize stays one frame.
    const prizeDef = rollPrize();
    const isElite = isPremiumActive(claimed);
    const multiplier = isElite ? ELITE_SPIN_MULTIPLIER : 1;
    const amount = prizeDef.amount * multiplier;
    const prize = { type: prizeDef.type, label: prizeDef.label };
    const frames = SHOP_CATALOG.filter(i => i.kind === 'frame');
    // Wallet audit E16: the prize credit is a separate update after the
    // debit — if it fails, refund the 20 silver instead of keeping it.
    try {
      if (prizeDef.type === 'silver') {
        await User.findOneAndUpdate({ id: req.user.id }, { $inc: { silverPoints: amount } });
        prize.amount = amount;
        prize.label = `+${amount} silver`;
      } else if (prizeDef.type === 'points') {
        await User.findOneAndUpdate({ id: req.user.id }, { $inc: { points: amount } }); await recordXpEarned(req.user.id, amount);
        prize.amount = amount;
        prize.label = `+${amount} points`;
      } else if (prizeDef.type === 'golden') {
        await User.findOneAndUpdate({ id: req.user.id }, { $inc: { goldenCoins: amount } });
        prize.amount = amount;
        prize.label = `+${amount} golden`;
      } else if (prizeDef.type === 'cosmetic') {
        const frame = frames[Math.floor(Math.random() * frames.length)];
        await User.findOneAndUpdate({ id: req.user.id }, { $addToSet: { cosmetics: frame.id } });
        prize.itemId = frame.id;
        prize.name = frame.name;
      } else if (prizeDef.type === 'jackpot') {
        await User.findOneAndUpdate({ id: req.user.id }, { $inc: { points: amount } }); await recordXpEarned(req.user.id, amount);
        prize.amount = amount;
        prize.label = `Jackpot! +${amount} points`;
      }
    } catch (prizeErr) {
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { silverPoints: SPIN_COST_SILVER } });
      return res.status(500).json({ error: 'Prize credit failed; spin cost refunded.' });
    }

    const recordId = `spin_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    await SpinRecord.findOneAndUpdate(
      { id: recordId },
      { $set: { id: recordId, userId: req.user.id, prize, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).catch(() => {});
    const me = await User.findOne({ id: req.user.id }).lean();
    res.json({
      success: true,
      prize,
      eliteMultiplier: multiplier,
      isElite,
      spinsToday: claimed.spinsToday,
      spinsLeft: DAILY_CAP - claimed.spinsToday,
      balances: { silverPoints: me?.silverPoints ?? 0, points: me?.points ?? 0, goldenCoins: me?.goldenCoins ?? 0 },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.SPIN_PRIZES = SPIN_PRIZES;
module.exports.rollPrize = rollPrize;
module.exports.ELITE_SPIN_MULTIPLIER = ELITE_SPIN_MULTIPLIER;
module.exports.SPIN_COST_SILVER = SPIN_COST_SILVER;
module.exports.DAILY_CAP = DAILY_CAP;
module.exports.dhakaTodayAndReset = dhakaTodayAndReset;
