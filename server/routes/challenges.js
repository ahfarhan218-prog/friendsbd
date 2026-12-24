// server/routes/challenges.js — Daily Challenges, server-authoritative
// (economy B). The old route returned progress 0 for everyone and a
// claim that credited nothing (granted:false) while the page showed
// "N pts · pending". Every challenge below is now measured from real
// server records and claiming actually credits points, once per period:
//
//  1 Shout Star   — 5 shouts in the last 24 hours, claimable once per
//                   Asia/Dhaka day. (Shout rows carry userId+timestamp.)
//  2 Socializer   — react to 10 different shouts (reactions stamped in
//                   the last 24 hours count; legacy unstamped reactions
//                   have no time record and are not counted), once/day.
//  3 Gift Giver   — send 3 gifts to friends, lifetime, claim once.
//                   (Recorded as receivedGifts[].fromUserId on the
//                   receiver by POST /gifts/send.)
//
// Removed: "Tournament Pro — participate in 2 cricket matches" — the
// Match model records teams, not participating users, so progress
// could never be verified; a challenge that cannot pay must not show.
//
// Claim is atomic: the update only matches while no challengeClaims
// row exists for (challengeId, period), and $inc points in the same
// write — concurrent claims cannot double-pay. A deterministic-id
// WalletTransaction row records each credit.
const express = require('express');
const { recordXpEarned } = require('../utils/xp');
const router = express.Router();
const User = require('../models/User');
const Shout = require('../models/Shout');
const WalletTransaction = require('../models/WalletTransaction');
const { authenticateToken } = require('../middleware/auth');

const CHALLENGES = [
  { id: 1, title: 'Shout Star', desc: 'Post 5 shouts in 24 hours', total: 5, reward: 50, rewardType: 'points', period: 'daily' },
  { id: 2, title: 'Socializer', desc: 'React to 10 different shouts in 24 hours', total: 10, reward: 30, rewardType: 'points', period: 'daily' },
  { id: 4, title: 'Gift Giver', desc: 'Send 3 gifts to friends', total: 3, reward: 150, rewardType: 'points', period: 'once' },
];

function dhakaDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
function periodFor(challenge, now = Date.now()) {
  return challenge.period === 'daily' ? dhakaDay(now) : 'once';
}

async function progressFor(userId, now = Date.now()) {
  const since = now - 24 * 60 * 60 * 1000;
  const [shouts, reacted, giftAgg] = await Promise.all([
    Shout.countDocuments({ userId, timestamp: { $gte: since }, status: { $ne: 'pending' }, isSystem: { $ne: true }, id: { $not: /^(dcshout_|sysshout_)/ } }),
    // Distinct shouts this user reacted to; only timestamped reactions
    // (current format {reaction, at}) can prove "in 24 hours".
    Shout.find({ [`userReactions.${userId}`]: { $exists: true } })
      .select('userReactions').limit(500).lean(),
    User.aggregate([
      { $match: { 'receivedGifts.fromUserId': userId } },
      { $unwind: '$receivedGifts' },
      { $match: { 'receivedGifts.fromUserId': userId } },
      { $count: 'n' },
    ]),
  ]);
  const reactions24h = reacted.filter(s => {
    const r = s.userReactions && s.userReactions[userId];
    return r && typeof r === 'object' && typeof r.at === 'number' && r.at >= since;
  }).length;
  return {
    1: shouts,
    2: reactions24h,
    4: giftAgg.length ? giftAgg[0].n : 0,
  };
}

function shape(challenge, progress, claims, now) {
  const period = periodFor(challenge, now);
  const claimed = (claims || []).some(c => c.challengeId === challenge.id && c.period === period);
  return {
    ...challenge,
    progress: Math.min(progress || 0, challenge.total),
    claimed,
    claimable: !claimed && (progress || 0) >= challenge.total,
  };
}

// GET /api/challenges — the caller's real progress + claim state.
router.get('/', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).select('challengeClaims').lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    const progress = await progressFor(req.user.id);
    res.json(CHALLENGES.map(c => shape(c, progress[c.id], user.challengeClaims)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/challenges/:id/claim — verify, then atomically credit.
router.post('/:id/claim', authenticateToken, async (req, res) => {
  try {
    const challenge = CHALLENGES.find(c => c.id === parseInt(req.params.id, 10));
    if (!challenge) return res.status(404).json({ error: 'Challenge not found.' });
    const now = Date.now();
    const period = periodFor(challenge, now);
    const progress = (await progressFor(req.user.id, now))[challenge.id] || 0;
    if (progress < challenge.total) {
      return res.json({
        success: false, granted: false, reward: 0,
        progress: Math.min(progress, challenge.total), total: challenge.total,
        note: `Progress ${Math.min(progress, challenge.total)}/${challenge.total} — challenge not completed yet, no points credited.`,
      });
    }
    const updated = await User.findOneAndUpdate(
      {
        id: req.user.id,
        challengeClaims: { $not: { $elemMatch: { challengeId: challenge.id, period } } },
      },
      {
        $inc: { points: challenge.reward },
        $push: { challengeClaims: { $each: [{ challengeId: challenge.id, period, claimedAt: now }], $slice: -100 } },
      },
      { new: true }
    ).lean();
    if (!updated) {
      const exists = await User.findOne({ id: req.user.id }).select('points').lean();
      if (!exists) return res.status(404).json({ error: 'User not found' });
      return res.json({
        success: true, granted: false, alreadyClaimed: true, reward: 0,
        points: exists.points || 0,
        note: 'Already claimed for this period — no double credit.',
      });
    }
    const txId = `challenge_${req.user.id}_${challenge.id}_${period}`;
    await WalletTransaction.findOneAndUpdate(
      { id: txId },
      {
        $set: {
          id: txId, userId: req.user.id, type: 'reward', method: 'system',
          amount: challenge.reward, currency: 'points', status: 'completed',
          reference: `challenge:${challenge.id}`, balanceAfter: updated.points,
          note: `Challenge reward: ${challenge.title} (+${challenge.reward} points)`,
          createdAt: now,
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    ).catch(() => {});
    await recordXpEarned(req.user.id, challenge.reward, now);
    res.json({
      success: true, granted: true, reward: challenge.reward,
      rewardType: 'points', points: updated.points,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports._test = { CHALLENGES, periodFor, dhakaDay };
