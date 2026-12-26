// District Conquest weekly winner auto-reward (user rule 2026-12-26):
// +2 RP, +2 Golden Balls, +10 Plusses, exactly once per season/winner.
//
// Exactly-once shape:
// 1. The balance credit and the season claim key land in ONE atomic
//    User update filtered on that key being absent.
// 2. RP / All Reward / Wallet history rows use deterministic
//    idempotency keys and $setOnInsert upserts.
// 3. If the process dies after the credit but before history/state
//    marking, a retry sees the claim key, skips the credit, and only
//    re-offers the same history rows.
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const ReputationLog = require('../models/ReputationLog');
const RewardHistory = require('../models/RewardHistory');

const WEEKLY_WINNER_REWARD = { rp: 2, goldenBalls: 2, plusses: 10 };
const SOURCE_TYPE = 'district_weekly_winner';
const SOURCE_LABEL = 'District Conquest Weekly Winner';

function weeklyRewardKey(prize) {
  return `district-conquest-weekly:${prize.seasonId}:${prize.userId}`;
}

async function upsertHistory(Model, filter, doc) {
  try {
    return await Model.findOneAndUpdate(
      filter,
      { $setOnInsert: doc },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
  } catch (err) {
    // A concurrent retry inserting the same deterministic row is the
    // same single history entry, not a second reward.
    if (err && err.code === 11000) return null;
    throw err;
  }
}

async function grantDistrictWeeklyReward(prize, deps = {}, now = Date.now()) {
  if (!prize || !prize.seasonId || !prize.userId) {
    throw new Error('District weekly reward prize is missing season/user.');
  }
  const UserModel = deps.User || User;
  const WalletModel = deps.WalletTransaction || WalletTransaction;
  const ReputationModel = deps.ReputationLog || ReputationLog;
  const RewardModel = deps.RewardHistory || RewardHistory;
  const key = weeklyRewardKey(prize);
  const reason = `District Conquest weekly winner reward (${prize.seasonName || prize.seasonId})`;

  let user = await UserModel.findOneAndUpdate(
    { id: prize.userId, districtWeeklyRewardKeys: { $ne: key } },
    {
      $inc: {
        reputation_points: WEEKLY_WINNER_REWARD.rp,
        total_rp: WEEKLY_WINNER_REWARD.rp,
        goldenBalls: WEEKLY_WINNER_REWARD.goldenBalls,
        plusses: WEEKLY_WINNER_REWARD.plusses,
        total_plusses: WEEKLY_WINNER_REWARD.plusses,
      },
      $addToSet: { districtWeeklyRewardKeys: key },
    },
    { new: true },
  ).lean();

  let alreadyGranted = false;
  if (!user) {
    user = await UserModel.findOne({ id: prize.userId }).lean();
    if (!user) throw new Error(`District weekly reward user ${prize.userId} not found.`);
    if (!(user.districtWeeklyRewardKeys || []).includes(key)) {
      throw new Error('District weekly reward claim could not be recorded; retry required.');
    }
    alreadyGranted = true;
  }

  const balances = {
    rp: user.reputation_points || 0,
    goldenBalls: user.goldenBalls || 0,
    plusses: user.plusses || 0,
  };

  await upsertHistory(ReputationModel, { idempotencyKey: key }, {
    userId: String(prize.userId),
    action: SOURCE_TYPE,
    points: WEEKLY_WINNER_REWARD.rp,
    source: SOURCE_LABEL,
    sourceId: key,
    description: reason,
    actorName: 'System',
    balanceAfter: balances.rp,
    referenceId: key,
    idempotencyKey: key,
    createdAt: now,
  });

  const rewardRows = [
    ['rp', WEEKLY_WINNER_REWARD.rp, balances.rp],
    ['goldenBall', WEEKLY_WINNER_REWARD.goldenBalls, balances.goldenBalls],
    ['plusses', WEEKLY_WINNER_REWARD.plusses, balances.plusses],
  ];
  for (const [currency, amount, balanceAfter] of rewardRows) {
    const idempotencyKey = `${key}:${currency}`;
    await upsertHistory(RewardModel, { idempotencyKey }, {
      userId: String(prize.userId),
      currency,
      amount,
      sourceType: SOURCE_TYPE,
      sourceLabel: SOURCE_LABEL,
      reason,
      actorName: 'System',
      balanceAfter,
      referenceId: key,
      idempotencyKey,
      createdAt: now,
    });
  }

  const walletRows = [
    ['reputation_points', WEEKLY_WINNER_REWARD.rp, balances.rp],
    ['goldenBalls', WEEKLY_WINNER_REWARD.goldenBalls, balances.goldenBalls],
    ['plusses', WEEKLY_WINNER_REWARD.plusses, balances.plusses],
  ];
  for (const [currency, amount, balanceAfter] of walletRows) {
    const id = `dc_weekly_${prize.seasonId}_${prize.userId}_${currency}`;
    await upsertHistory(WalletModel, { id }, {
      id,
      userId: String(prize.userId),
      type: 'reward',
      method: 'system',
      amount,
      currency,
      status: 'completed',
      reference: key,
      senderName: SOURCE_LABEL,
      balanceAfter,
      note: reason,
      createdAt: now,
    });
  }

  return { alreadyGranted, balances, idempotencyKey: key };
}

module.exports = {
  WEEKLY_WINNER_REWARD,
  SOURCE_TYPE,
  SOURCE_LABEL,
  weeklyRewardKey,
  grantDistrictWeeklyReward,
};
