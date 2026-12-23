// Economy caps (2026-12-23, economy fixes group A): server-authoritative
// daily limits for the Monster Arena and duel rewards. All state lives on
// the User doc and every claim is ONE conditional findOneAndUpdate, so
// direct API/console calls and concurrent requests cannot farm past the
// caps — the filter simply stops matching.
//
// Arena: max 5 battles per Asia/Dhaka day, 1 hour cooldown between
// battles, win pays 10 AP (was an uncapped +50 AP per call).
//   User fields: arenaBattlesToday / arenaBattlesDate / lastArenaBattleAt
//
// Duels: max 3 REWARDED wins per winner per Asia/Dhaka day, and the same
// pair is rewarded at most once per day (either direction). The duel
// still completes when capped — reward is 0 with a clear reason.
//   User fields: duelRewardDate / duelRewardedWins / duelRewardedPairs
//   Duel fields: rewardClaimed / rewardRp / rewardGolden / rewardReason
// The per-duel rewardClaimed flip makes awarding idempotent across both
// award paths (agreed result in routes/duels.js and moderator dispute
// settlement in routes/modQueue.js): whichever runs first decides the
// reward exactly once, a retry can never pay again — not even next day
// after the daily caps reset.

const User = require('../models/User');
const Duel = require('../models/Duel');
const { recordRpHistory } = require('./rpHistory');
const { logAdminAction } = require('../middleware/admin');

const ARENA_DAILY_LIMIT = 5;
const ARENA_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour between battles
const ARENA_WIN_AP = 10;
const DUEL_REWARDED_WINS_PER_DAY = 3;

function dhakaDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

// Next Asia/Dhaka midnight as epoch ms (Dhaka is UTC+6, no DST).
function nextDhakaMidnight(now = Date.now()) {
  const dhaka = new Date(now + 6 * 3600 * 1000);
  const midnightUtc = Date.UTC(dhaka.getUTCFullYear(), dhaka.getUTCMonth(), dhaka.getUTCDate() + 1);
  return midnightUtc - 6 * 3600 * 1000;
}

// Pure read of a user's arena state (for error responses / harness).
function arenaState(user, now = Date.now()) {
  const today = dhakaDay(now);
  const used = user && user.arenaBattlesDate === today ? (user.arenaBattlesToday || 0) : 0;
  const last = (user && user.lastArenaBattleAt) || 0;
  const cooldownRemainingMs = last ? Math.max(0, last + ARENA_COOLDOWN_MS - now) : 0;
  const remaining = Math.max(0, ARENA_DAILY_LIMIT - used);
  return {
    today,
    used,
    remaining,
    cooldownRemainingMs,
    nextBattleAt: remaining <= 0 ? nextDhakaMidnight(now) : (cooldownRemainingMs > 0 ? last + ARENA_COOLDOWN_MS : now),
    canBattle: remaining > 0 && cooldownRemainingMs <= 0,
    reason: remaining <= 0 ? 'daily-limit' : (cooldownRemainingMs > 0 ? 'cooldown' : null),
  };
}

// Atomic arena claim: consumes one battle slot for today AND stamps the
// cooldown start in the same conditional update. Returns the updated
// user doc, or null when the daily cap or the cooldown blocks the battle
// (including losing a concurrent race — the winner's stamp puts the
// loser into cooldown). Call BEFORE running the battle/reward.
async function claimArenaBattle(userId, now = Date.now()) {
  const today = dhakaDay(now);
  const cooldownCutoff = now - ARENA_COOLDOWN_MS;
  return User.findOneAndUpdate(
    {
      id: userId,
      $expr: {
        $and: [
          // Under today's cap (or a fresh Dhaka day).
          { $or: [
            { $ne: ['$arenaBattlesDate', today] },
            { $lt: [{ $ifNull: ['$arenaBattlesToday', 0] }, ARENA_DAILY_LIMIT] },
          ] },
          // Cooldown elapsed (or never battled).
          { $or: [
            { $eq: [{ $ifNull: ['$lastArenaBattleAt', 0] }, 0] },
            { $lte: ['$lastArenaBattleAt', cooldownCutoff] },
          ] },
        ],
      },
    },
    [{ $set: {
      arenaBattlesDate: today,
      arenaBattlesToday: { $cond: [{ $eq: ['$arenaBattlesDate', today] }, { $add: [{ $ifNull: ['$arenaBattlesToday', 0] }, 1] }, 1] },
      lastArenaBattleAt: now,
    } }],
    { new: true }
  ).lean();
}

// Order-independent pair key: A-vs-B and B-vs-A are the same pair.
function duelPairKey(a, b) {
  return [String(a), String(b)].sort().join('|');
}

// Pure read of a winner's duel-reward state for today (harness/errors).
function duelRewardState(user, pairKey, now = Date.now()) {
  const today = dhakaDay(now);
  const fresh = !user || user.duelRewardDate !== today;
  const rewardedWins = fresh ? 0 : (user.duelRewardedWins || 0);
  const pairs = fresh ? [] : (user.duelRewardedPairs || []);
  const pairRewarded = pairs.includes(pairKey);
  return {
    today,
    rewardedWins,
    remainingRewardedWins: Math.max(0, DUEL_REWARDED_WINS_PER_DAY - rewardedWins),
    pairRewarded,
    canReward: rewardedWins < DUEL_REWARDED_WINS_PER_DAY && !pairRewarded,
    reason: pairRewarded ? 'pair-already-rewarded'
      : (rewardedWins >= DUEL_REWARDED_WINS_PER_DAY ? 'daily-cap' : null),
  };
}

const DUEL_CAP_MESSAGES = {
  'daily-cap': `daily duel reward limit reached (max ${DUEL_REWARDED_WINS_PER_DAY} rewarded wins/day)`,
  'pair-already-rewarded': 'you already earned a duel reward against this opponent today (same pair rewarded once/day)',
};

// Award a completed duel's winner under the caps. `duel` is the duel doc
// (already flipped to completed by the caller), `opts`:
//   rp / golden — the prize for this duel (elite doubles, caller decides)
//   actorId / actorName — for RP history (moderator settlement)
//   settledByMod — reason text suffix
// Returns { awarded, rp, golden, reason, message, balanceRp,
//           balanceGolden, rewardedWinsToday, remainingRewardedWins,
//           alreadyClaimed } — rp/golden are what was actually paid (0
// when capped). Idempotent per duel via the rewardClaimed flip.
async function awardDuelWinner(duel, winnerId, opts = {}) {
  const now = Date.now();
  const today = dhakaDay(now);
  const elite = duel.eliteOnly === true;
  const prizeRp = Number(opts.rp) || 0;
  const prizeGolden = Number(opts.golden) || 0;
  const loserId = winnerId === duel.challengerId ? duel.opponentId : duel.challengerId;
  const pairKey = duelPairKey(duel.challengerId, duel.opponentId);

  // 1) Claim this duel's one reward decision atomically. A concurrent or
  //    repeated award (either path) loses here and pays nothing.
  const claimed = await Duel.findOneAndUpdate(
    { id: duel.id, rewardClaimed: { $ne: true } },
    { $set: { rewardClaimed: true, rewardClaimedAt: now, rewardDate: today } },
    { new: true }
  ).lean();
  if (!claimed) {
    const existing = await Duel.findOne({ id: duel.id }).lean();
    return {
      awarded: (existing?.rewardRp || 0) > 0,
      rp: existing?.rewardRp || 0,
      golden: existing?.rewardGolden || 0,
      reason: existing?.rewardReason || 'already-settled',
      message: DUEL_CAP_MESSAGES[existing?.rewardReason] || null,
      alreadyClaimed: true,
    };
  }

  try {
    // 2) Atomic capped credit on the winner: the filter only matches
    //    while today's rewarded wins are under the cap AND this pair
    //    has not been rewarded today. Counter, pair list and balances
    //    move in the same pipeline update.
    const credited = await User.findOneAndUpdate(
      {
        id: winnerId,
        $expr: { $or: [
          { $ne: ['$duelRewardDate', today] },
          { $and: [
            { $lt: [{ $ifNull: ['$duelRewardedWins', 0] }, DUEL_REWARDED_WINS_PER_DAY] },
            { $not: { $in: [pairKey, { $ifNull: ['$duelRewardedPairs', []] }] } },
          ] },
        ] },
      },
      [{ $set: {
        duelRewardDate: today,
        duelRewardedWins: { $cond: [{ $eq: ['$duelRewardDate', today] }, { $add: [{ $ifNull: ['$duelRewardedWins', 0] }, 1] }, 1] },
        duelRewardedPairs: { $cond: [{ $eq: ['$duelRewardDate', today] }, { $concatArrays: [{ $ifNull: ['$duelRewardedPairs', []] }, [pairKey]] }, [pairKey]] },
        reputation_points: { $add: [{ $ifNull: ['$reputation_points', 0] }, prizeRp] },
        goldenCoins: { $add: [{ $ifNull: ['$goldenCoins', 0] }, prizeGolden] },
      } }],
      { new: true }
    ).lean();

    if (!credited) {
      // Capped: duel still counts as a win, reward is 0. Work out which
      // cap bit for a clear reason (pair first — it is the more specific
      // explanation when both apply).
      const winner = await User.findOne({ id: winnerId }).lean();
      const state = duelRewardState(winner, pairKey, now);
      const reason = state.reason || 'daily-cap';
      await Duel.updateOne({ id: duel.id }, { $set: { rewardRp: 0, rewardGolden: 0, rewardReason: reason } });
      await logAdminAction({
        byId: 'system', byName: 'System',
        action: 'Duel Result Awarded', targetId: duel.id, targetType: 'duel',
        details: `${duel.game}${elite ? ' (Elite)' : ''}: winner ${winnerId} reward 0 (${reason}; rewarded wins today ${state.rewardedWins}/${DUEL_REWARDED_WINS_PER_DAY})`,
      });
      return {
        awarded: false, rp: 0, golden: 0, reason,
        message: DUEL_CAP_MESSAGES[reason],
        balanceRp: winner?.reputation_points || 0,
        balanceGolden: winner?.goldenCoins || 0,
        rewardedWinsToday: state.rewardedWins,
        remainingRewardedWins: state.remainingRewardedWins,
        alreadyClaimed: false,
      };
    }

    await Duel.updateOne({ id: duel.id }, { $set: { rewardRp: prizeRp, rewardGolden: prizeGolden, rewardReason: 'awarded' } });
    await recordRpHistory({
      userId: winnerId, amount: prizeRp, sourceType: 'duel_win',
      reason: `${elite ? 'Elite ' : ''}${duel.game} duel win${opts.settledByMod ? ' (moderator settled)' : ''}`,
      actorId: opts.actorId, actorName: opts.actorName || 'System',
      balanceAfter: credited.reputation_points,
      referenceId: duel.id, idempotencyKey: `duel:${duel.id}:award`,
    });
    await logAdminAction({
      byId: 'system', byName: 'System',
      action: 'Duel Result Awarded', targetId: duel.id, targetType: 'duel',
      details: `${duel.game}${elite ? ' (Elite)' : ''}: winner ${winnerId} +${prizeRp} RP, +${prizeGolden} golden (rewarded win ${credited.duelRewardedWins}/${DUEL_REWARDED_WINS_PER_DAY} today, pair ${pairKey})`,
    });
    return {
      awarded: true, rp: prizeRp, golden: prizeGolden, reason: 'awarded', message: null,
      balanceRp: credited.reputation_points,
      balanceGolden: credited.goldenCoins,
      rewardedWinsToday: credited.duelRewardedWins,
      remainingRewardedWins: Math.max(0, DUEL_REWARDED_WINS_PER_DAY - (credited.duelRewardedWins || 0)),
      alreadyClaimed: false,
    };
  } catch (err) {
    // Credit path blew up before a decision landed: release the claim so
    // the reward is not silently lost, then surface the error.
    await Duel.updateOne({ id: duel.id, rewardReason: { $exists: false } }, { $set: { rewardClaimed: false } }).catch(() => {});
    throw err;
  }
}

module.exports = {
  ARENA_DAILY_LIMIT,
  ARENA_COOLDOWN_MS,
  ARENA_WIN_AP,
  DUEL_REWARDED_WINS_PER_DAY,
  DUEL_CAP_MESSAGES,
  dhakaDay,
  nextDhakaMidnight,
  arenaState,
  claimArenaBattle,
  duelPairKey,
  duelRewardState,
  awardDuelWinner,
};
