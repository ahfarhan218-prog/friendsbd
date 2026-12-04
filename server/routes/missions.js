// server/routes/missions.js
// POST /api/missions/:missionId/complete — server-validated daily mission completion.
//
// AUDIT-B4: the old client-side checkMissionCompletion (utils/missions.ts)
// awarded itself the reward via mongoService.updateUser, but the self-update
// allow-list (server/routes/users.js PATCH /:userId, C-3) silently drops
// dailyMissions / goldenCoins / points / silverPoints — so the mission was
// never persisted and the reward never landed, yet the toast fired on every
// game visit ("Mission Completed — You earned 2 golden Coins!").
//
// The fix: the client only asks; this endpoint verifies the requirement
// against server-side records, awards the fixed reward atomically and marks
// the mission completed. The client toasts ONLY on a confirmed success.
//
// C-3: reward amounts come from the server-side table below — never from the
// request body — and the endpoint only ever touches the caller's own record
// (req.user.id from the JWT). Missions whose requirement has no server-side
// record are never awarded (see verifyRequirement).
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Message = require('../models/Message');
const QuizSubmission = require('../models/QuizSubmission');
const { authenticateToken } = require('../middleware/auth');

// Server-side mission table — the single source of truth for rewards.
// Must mirror utils/missions.ts DAILY_MISSIONS (display copy only);
// the client copy is never trusted for amounts.
const DAILY_MISSIONS = [
  { id: 'daily_login',   rewardType: 'points',       rewardAmount: 50 },
  { id: 'visit_forum',   rewardType: 'silverPoints', rewardAmount: 10 },
  { id: 'play_game',     rewardType: 'goldenCoins',  rewardAmount: 2  },
  { id: 'send_message',  rewardType: 'silverPoints', rewardAmount: 15 },
  { id: 'visit_profile', rewardType: 'points',       rewardAmount: 25 },
];

// Never leak sensitive fields in the returned user record (same list as
// server/routes/users.js SENSITIVE_FIELDS, plus email which is self-only).
const STRIP_FIELDS = ['passwordHash', 'verificationToken', 'verificationTokenExpiry', 'resetToken', 'resetTokenExpiry', 'sessionToken', 'sessionExpiry', 'tokenVersion', 'awardPointsDay', 'awardPointsToday', 'email'];
function sanitizeUser(user) {
  if (!user) return user;
  const safe = { ...user };
  for (const f of STRIP_FIELDS) delete safe[f];
  return safe;
}

// Dhaka calendar day, same convention as the award-points / claim-coin routes.
function dhakaDay() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
// Start of the current Dhaka day as a UTC ms timestamp (Message /
// QuizSubmission timestamps are ms since epoch).
function dhakaDayStartMs() {
  return Date.parse(`${dhakaDay()}T00:00:00+06:00`);
}

// Per-mission server-side verification. Returns { verified: true } or
// { verified: false, reason }. A mission whose requirement has no
// server-side record MUST NOT be awarded; the client must not toast.
async function verifyRequirement(missionId, user, bd) {
  switch (missionId) {
    case 'daily_login':
      // The authenticated request itself is the proof: the caller holds a
      // live JWT (1h) and is logged in right now, today.
      return { verified: true };
    case 'play_game': {
      // Proof of play today, from server-side records only: a coin claimed
      // today (claim-coin stamps dailyGrabs / dailySilverPoints /
      // dailyColorBalls on the user doc), or a quiz submitted today.
      const grabsToday = (user.dailyGrabs && user.dailyGrabs[bd]) || 0;
      const playedCoinToday =
        grabsToday > 0 ||
        (user.lastDailyReset === bd &&
          ((user.dailySilverPoints || 0) > 0 || (user.dailyColorBalls || 0) > 0));
      if (playedCoinToday) return { verified: true };
      const quizToday = await QuizSubmission.countDocuments({
        userId: user.id,
        timestamp: { $gte: dhakaDayStartMs() },
      });
      if (quizToday > 0) return { verified: true };
      return { verified: false, reason: 'No game played yet today (no coin claimed, no quiz submitted).' };
    }
    case 'send_message': {
      const sentToday = await Message.countDocuments({
        senderId: user.id,
        timestamp: { $gte: dhakaDayStartMs() },
      });
      return sentToday > 0
        ? { verified: true }
        : { verified: false, reason: 'No message sent yet today.' };
    }
    case 'visit_forum':
    case 'visit_profile':
      // No per-user server-side record of forum/profile visits exists
      // (forum thread `views` is an aggregate counter, not per-user;
      // profile visits are not tracked at all), so these can never be
      // verified. They stay unrewarded rather than trusting a client claim.
      return { verified: false, reason: 'This mission cannot be verified server-side yet, so no reward is granted.' };
    default:
      return { verified: false, reason: 'Unknown mission.' };
  }
}

router.post('/:missionId/complete', authenticateToken, async (req, res) => {
  try {
    const mission = DAILY_MISSIONS.find(m => m.id === req.params.missionId);
    if (!mission) return res.status(404).json({ success: false, error: 'Unknown mission.' });

    const bd = dhakaDay();
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });

    // Already completed today? Return the stored state — no second award, no toast.
    const stored = user.dailyMissions || {};
    if (stored.date === bd && (stored.completed || []).includes(mission.id)) {
      return res.json({ success: true, completed: true, alreadyCompleted: true, mission, user: sanitizeUser(user) });
    }

    const check = await verifyRequirement(mission.id, user, bd);
    if (!check.verified) {
      return res.json({ success: false, completed: false, verified: false, mission, reason: check.reason });
    }

    // Day rollover: reset the completed list first (atomic, idempotent —
    // concurrent calls set the same empty list), so $addToSet below never
    // carries yesterday's completions into today.
    if (stored.date !== bd) {
      await User.findOneAndUpdate(
        { id: req.user.id, 'dailyMissions.date': { $ne: bd } },
        { $set: { dailyMissions: { date: bd, completed: [] } } }
      );
    }

    // Atomic completion + fixed reward: the filter only matches while the
    // mission is still uncompleted for today, so concurrent calls cannot
    // double-award, and $addToSet cannot clobber another mission that
    // completed concurrently.
    const inc = {};
    inc[mission.rewardType] = mission.rewardAmount;
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, 'dailyMissions.date': bd, 'dailyMissions.completed': { $ne: mission.id } },
      { $inc: inc, $addToSet: { 'dailyMissions.completed': mission.id } },
      { new: true }
    ).lean();
    if (!updated) {
      // Lost the race: another request completed it first.
      const fresh = await User.findOne({ id: req.user.id }).lean();
      return res.json({ success: true, completed: true, alreadyCompleted: true, mission, user: sanitizeUser(fresh) });
    }
    res.json({ success: true, completed: true, alreadyCompleted: false, mission, user: sanitizeUser(updated) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
