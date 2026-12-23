// Server-side reward grants for moderator tasks (Moderator Tools P3).
// The server is the source of truth: completing a task calls
// grantTaskReward() here — the client never grants anything, and the
// completion claim in routes/modTools.js guarantees it runs once.
//
// Each type reuses the existing grant path for that currency:
//   RP           → $inc reputation_points + total_rp (same pair as
//                  routes/reputation.js; the RP leaderboard sorts by
//                  total_rp, the wallet reads reputation_points)
//   Taka         → $inc balance_taka (same as wallet deposit approval)
//   Premiumship  → isPremium=true + premiumExpiry extended by <amount>
//                  days from max(now, current expiry) (same shape as
//                  routes/elite.js; isPremiumActive() needs both)
//   Golden Coin  → $inc goldenCoins
//   Silver Coin  → $inc silverPoints (the "Silver Coin" balance —
//                  signup reward, missions and spin all use this field)
//   Color Ball   → $inc colorBalls
const User = require('../models/User');
const { recordRpHistory } = require('./rpHistory');

const REWARD_TYPES = ['RP', 'Taka', 'Premiumship', 'Golden Coin', 'Silver Coin', 'Color Ball'];

// Per-type amount caps (admin-set, so generous but bounded — a typo
// must never grant a billion RP or a century of Premium).
const REWARD_MAX = {
  RP: 10000,
  Taka: 100000,
  Premiumship: 365,
  'Golden Coin': 10000,
  'Silver Coin': 10000,
  'Color Ball': 10000,
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Returns an error string for an invalid reward, or null when valid.
function validateReward(rewardType, rewardAmount) {
  if (!REWARD_TYPES.includes(rewardType)) {
    return `rewardType must be one of: ${REWARD_TYPES.join(', ')}.`;
  }
  const amount = Number(rewardAmount);
  if (!Number.isInteger(amount) || amount <= 0) {
    return 'rewardAmount must be a positive whole number.';
  }
  if (amount > REWARD_MAX[rewardType]) {
    return `rewardAmount for ${rewardType} is at most ${REWARD_MAX[rewardType]}.`;
  }
  return null;
}

// Human-readable reward, e.g. '100 RP' / '30 days of Premium'.
function describeReward(rewardType, rewardAmount) {
  if (rewardType === 'Premiumship') return `${rewardAmount} day${rewardAmount === 1 ? '' : 's'} of Premium`;
  return `${rewardAmount} ${rewardType}`;
}

// Grants the reward to the user. Throws when the user does not exist.
// The caller (task completion) claims the task first, so this runs
// exactly once per task; a throw there rolls the claim back.
async function grantTaskReward(userId, rewardType, rewardAmount, context = {}) {
  const amount = Number(rewardAmount);
  const err = validateReward(rewardType, amount);
  if (err) throw new Error(err);
  let updated = null;
  if (rewardType === 'RP') {
    updated = await User.findOneAndUpdate(
      { id: userId },
      { $inc: { reputation_points: amount, total_rp: amount } },
      { new: true }
    ).lean();
  } else if (rewardType === 'Taka') {
    updated = await User.findOneAndUpdate(
      { id: userId },
      { $inc: { balance_taka: amount } },
      { new: true }
    ).lean();
  } else if (rewardType === 'Premiumship') {
    const user = await User.findOne({ id: userId }).lean();
    if (!user) throw new Error('User not found.');
    const base = Math.max(Date.now(), Number(user.premiumExpiry) || 0);
    updated = await User.findOneAndUpdate(
      { id: userId },
      { $set: { isPremium: true, premiumExpiry: base + amount * DAY_MS } },
      { new: true }
    ).lean();
  } else if (rewardType === 'Golden Coin') {
    updated = await User.findOneAndUpdate(
      { id: userId },
      { $inc: { goldenCoins: amount } },
      { new: true }
    ).lean();
  } else if (rewardType === 'Silver Coin') {
    updated = await User.findOneAndUpdate(
      { id: userId },
      { $inc: { silverPoints: amount } },
      { new: true }
    ).lean();
  } else if (rewardType === 'Color Ball') {
    updated = await User.findOneAndUpdate(
      { id: userId },
      { $inc: { colorBalls: amount } },
      { new: true }
    ).lean();
  }
  if (!updated) throw new Error('User not found.');
  if (rewardType === 'RP') {
    await recordRpHistory({
      userId, amount, sourceType: 'moderator_task',
      reason: context.title ? `Moderator task reward: ${context.title}` : 'Moderator task reward',
      actorId: context.actorId, actorName: context.actorName,
      balanceAfter: updated.reputation_points,
      referenceId: context.taskId || undefined,
      idempotencyKey: context.taskId ? `mod-task:${context.taskId}:rp` : undefined,
    });
  }
  return describeReward(rewardType, amount);
}

module.exports = { REWARD_TYPES, REWARD_MAX, validateReward, describeReward, grantTaskReward };
