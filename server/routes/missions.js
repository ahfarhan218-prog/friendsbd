// server/routes/missions.js
// Daily + weekly missions, fully server-authoritative (economy B).
//
// History: AUDIT-B4 moved daily completion server-side (the client used
// to award itself and toast rewards that never landed). The Daily
// Missions page still showed a fake weekly tab (hardcoded progress),
// fake badges, a hardcoded 3-day streak and a bonus chest / claim-all
// button that credited nothing. This route now also serves REAL
// progress for daily + weekly missions (GET /) and pays weekly rewards
// (POST /weekly/:id/complete) from existing server records only:
// forum threads/posts, quiz submissions, referrals, profile bio+avatar.
// Missions with no server record (visit_forum, visit_profile,
// win-2-coin-games) are not in the catalog and cannot be claimed.
//
// C-3: reward amounts come from the server tables below — never from
// the request body — and every endpoint only touches the caller's own
// record (req.user.id from the JWT). Completion + reward is one atomic
// findOneAndUpdate filtered on "not yet completed this period", so
// concurrent claims cannot double-pay. Each paid reward also writes a
// deterministic-id WalletTransaction row.
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Message = require('../models/Message');
const QuizSubmission = require('../models/QuizSubmission');
const Referral = require('../models/Referral');
const WalletTransaction = require('../models/WalletTransaction');
const { ForumThread, ForumPost } = require('../models/Forum');
const { authenticateToken } = require('../middleware/auth');

// Server-side mission tables — the single source of truth for rewards.
// utils/missions.ts mirrors the daily list for display only.
const DAILY_MISSIONS = [
  { id: 'daily_login',   title: 'Daily Check-in',  description: 'Log in to the app today',                    rewardType: 'points',       rewardAmount: 50, target: 1 },
  { id: 'play_game',     title: 'Gamer',           description: 'Play any game (Golden Coin, Silver Rush) or submit a quiz today', rewardType: 'goldenCoins', rewardAmount: 2, target: 1 },
  { id: 'send_message',  title: 'Social Butterfly', description: 'Send a message to a friend today',          rewardType: 'silverPoints', rewardAmount: 15, target: 1 },
];
const WEEKLY_MISSIONS = [
  { id: 'w_post_5',  title: 'Active Poster',    description: 'Post 5 times in the community forum this week', rewardType: 'points',       rewardAmount: 200, target: 5 },
  { id: 'w_invite',  title: 'Social Butterfly', description: 'Invite 3 friends who join with your referral this week', rewardType: 'goldenCoins', rewardAmount: 10, target: 3 },
  { id: 'w_quiz',    title: 'Quiz Champion',    description: 'Complete 3 quiz sessions this week',            rewardType: 'silverPoints', rewardAmount: 50, target: 3 },
  { id: 'w_profile', title: 'Profile Polish',   description: 'Have a profile photo and a bio',                rewardType: 'points',       rewardAmount: 100, target: 1 },
];

const STRIP_FIELDS = ['passwordHash', 'verificationToken', 'verificationTokenExpiry', 'resetToken', 'resetTokenExpiry', 'sessionToken', 'sessionExpiry', 'tokenVersion', 'awardPointsDay', 'awardPointsToday', 'staffPin', 'email', 'lottoGiftKeys', 'challengeClaims'];
function sanitizeUser(user) {
  if (!user) return user;
  const safe = { ...user };
  for (const f of STRIP_FIELDS) delete safe[f];
  return safe;
}

// Dhaka calendar day / week (Monday start), same convention as the
// award-points / claim-coin routes.
function dhakaDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
function dhakaDayStartMs(day) {
  return Date.parse(`${day}T00:00:00+06:00`);
}
function dhakaWeekStartDay(now = Date.now()) {
  const day = dhakaDay(now);
  const d = new Date(`${day}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0 Sun .. 6 Sat, for the Dhaka date
  const sinceMonday = (dow + 6) % 7;
  d.setUTCDate(d.getUTCDate() - sinceMonday);
  return d.toISOString().slice(0, 10);
}

async function dailyProgress(user, bd) {
  const dayStart = dhakaDayStartMs(bd);
  const grabsToday = (user.dailyGrabs && user.dailyGrabs[bd]) || 0;
  const coinToday = grabsToday > 0 ||
    (user.lastDailyReset === bd && ((user.dailySilverPoints || 0) > 0 || (user.dailyColorBalls || 0) > 0));
  const [quizToday, messagesToday] = await Promise.all([
    QuizSubmission.countDocuments({ userId: user.id, timestamp: { $gte: dayStart } }),
    Message.countDocuments({ senderId: user.id, timestamp: { $gte: dayStart } }),
  ]);
  return {
    daily_login: 1, // the authenticated request itself is the proof
    play_game: (coinToday || quizToday > 0) ? 1 : 0,
    send_message: Math.min(1, messagesToday),
  };
}

async function weeklyProgress(user, weekStartDay) {
  const weekStart = dhakaDayStartMs(weekStartDay);
  const [threads, posts, invites, quizzes] = await Promise.all([
    ForumThread.countDocuments({ authorId: user.id, createdAt: { $gte: weekStart }, status: { $ne: 'pending' } }),
    ForumPost.countDocuments({
      authorId: user.id, timestamp: { $gte: weekStart },
      is_deleted: { $ne: true }, isHidden: { $ne: true }, isSystemPost: { $ne: true },
    }),
    Referral.countDocuments({ referrerId: user.id, createdAt: { $gte: weekStart } }),
    QuizSubmission.countDocuments({ userId: user.id, timestamp: { $gte: weekStart } }),
  ]);
  return {
    w_post_5: threads + posts,
    w_invite: invites,
    w_quiz: quizzes,
    w_profile: (user.avatar && user.bio && String(user.bio).trim()) ? 1 : 0,
  };
}

async function logRewardTx(userId, periodKey, mission, balanceAfter) {
  const id = `mission_${periodKey}_${userId}_${mission.id}`;
  await WalletTransaction.findOneAndUpdate(
    { id },
    {
      $set: {
        id, userId, type: 'reward', method: 'system',
        amount: mission.rewardAmount, currency: mission.rewardType,
        status: 'completed', reference: mission.id, balanceAfter,
        note: `Mission reward: ${mission.title} (+${mission.rewardAmount} ${mission.rewardType})`,
        createdAt: Date.now(),
      },
    },
    { upsert: true, setDefaultsOnInsert: true }
  ).catch(() => {});
}

// GET /api/missions — real daily + weekly progress for the caller.
router.get('/', authenticateToken, async (req, res) => {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    const bd = dhakaDay();
    const week = dhakaWeekStartDay();
    const [dProg, wProg] = await Promise.all([dailyProgress(user, bd), weeklyProgress(user, week)]);
    const dDone = user.dailyMissions && user.dailyMissions.date === bd ? (user.dailyMissions.completed || []) : [];
    const wDone = user.weeklyMissions && user.weeklyMissions.week === week ? (user.weeklyMissions.completed || []) : [];
    const shape = (m, progress, done) => ({
      ...m,
      progress: Math.min(progress || 0, m.target),
      completed: done.includes(m.id),
      claimable: !done.includes(m.id) && (progress || 0) >= m.target,
    });
    res.json({
      success: true,
      date: bd,
      weekStart: week,
      daily: DAILY_MISSIONS.map(m => shape(m, dProg[m.id], dDone)),
      weekly: WEEKLY_MISSIONS.map(m => shape(m, wProg[m.id], wDone)),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Shared claim: verify progress, then atomically mark + pay.
async function claimMission(req, res, { catalog, periodField, periodValue, progressFn }) {
  const mission = catalog.find(m => m.id === req.params.missionId);
  if (!mission) return res.status(404).json({ success: false, error: 'Unknown mission.' });
  const user = await User.findOne({ id: req.user.id }).lean();
  if (!user) return res.status(404).json({ success: false, error: 'User not found' });

  const stored = user[periodField] || {};
  const periodKey = periodField === 'dailyMissions' ? 'date' : 'week';
  if (stored[periodKey] === periodValue && (stored.completed || []).includes(mission.id)) {
    return res.json({ success: true, completed: true, alreadyCompleted: true, mission, user: sanitizeUser(user) });
  }

  const progress = (await progressFn(user))[mission.id] || 0;
  if (progress < mission.target) {
    return res.json({
      success: false, completed: false, verified: false, mission,
      progress: Math.min(progress, mission.target),
      reason: `Progress ${Math.min(progress, mission.target)}/${mission.target} — requirement not met yet.`,
    });
  }

  // Period rollover: reset the completed list first (atomic, idempotent).
  if (stored[periodKey] !== periodValue) {
    await User.findOneAndUpdate(
      { id: req.user.id, [`${periodField}.${periodKey}`]: { $ne: periodValue } },
      { $set: { [periodField]: { [periodKey]: periodValue, completed: [] } } }
    );
  }

  const inc = { [mission.rewardType]: mission.rewardAmount };
  const updated = await User.findOneAndUpdate(
    {
      id: req.user.id,
      [`${periodField}.${periodKey}`]: periodValue,
      [`${periodField}.completed`]: { $ne: mission.id },
    },
    { $inc: inc, $addToSet: { [`${periodField}.completed`]: mission.id } },
    { new: true }
  ).lean();
  if (!updated) {
    const fresh = await User.findOne({ id: req.user.id }).lean();
    return res.json({ success: true, completed: true, alreadyCompleted: true, mission, user: sanitizeUser(fresh) });
  }
  await logRewardTx(req.user.id, periodValue, mission, updated[mission.rewardType]);
  return res.json({ success: true, completed: true, alreadyCompleted: false, mission, user: sanitizeUser(updated) });
}

router.post('/:missionId/complete', authenticateToken, async (req, res) => {
  try {
    const bd = dhakaDay();
    await claimMission(req, res, {
      catalog: DAILY_MISSIONS, periodField: 'dailyMissions', periodValue: bd,
      progressFn: (user) => dailyProgress(user, bd),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/weekly/:missionId/complete', authenticateToken, async (req, res) => {
  try {
    const week = dhakaWeekStartDay();
    await claimMission(req, res, {
      catalog: WEEKLY_MISSIONS, periodField: 'weeklyMissions', periodValue: week,
      progressFn: (user) => weeklyProgress(user, week),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
module.exports._test = { DAILY_MISSIONS, WEEKLY_MISSIONS, dhakaDay, dhakaWeekStartDay };
