// ── XP (points) rules added 2026-12-13 ─────────────────────────────────
// User order: "xp Online Thakleo Pabe Per hours 5 xp and forum post a
// 1 xp" — XP for being online (5 XP per hour) and 1 XP per forum post.
// XP is the `points` field on User (level = floor(points / 150) + 1).
//
// Both grants ride EXISTING atomic mechanisms, never a separate
// client-trusted credit:
//   • Online: the hourly ONLINE_TIME_PER_HOUR claim in routes/ap.js
//     (55-minute cooldown, max 12 grants per Asia/Dhaka day, atomic
//     claim filter on lastOnlineHourGrantAt / onlineHourGrantsToday).
//     The +5 lands in the SAME pipeline $set as the AP + Plusses, so a
//     reconnect/refresh/concurrent call can never double-grant it.
//     Elite and standard both get 5 XP (only AP/Plusses are Elite-
//     boosted). Ghost-mode users earn it too: ghost hides presence
//     (isOnline=false), it does not stop the hourly tracker, and the
//     existing hourly AP/Plusses already pay ghosts — XP follows.
//   • Forum: the forum AP award in routes/forum.js (thread +15 AP /
//     reply +2 AP, same rolling-24h cap gate, same lastClaimId
//     idempotency). +1 XP for a thread AND +1 XP for a reply, granted
//     only when that AP award actually lands (held/capped content
//     earns neither). The grant is recorded per item (xpAwarded on
//     ForumThread/ForumPost) so a delete reverses exactly it.
//
// dailyPoints / weeklyPoints are deliberately NOT touched: those
// counters double as the cap guards for activity XP (<20) and shout XP
// (<100), so adding hourly +5×12 there would silently block those
// other XP sources. Points-only is also the existing pattern for
// check-in / spin / referral XP. (Trade-off: the daily/weekly
// leaderboard counters do not include online/forum XP, same as
// check-in/spin/referral today.)

const User = require('../models/User');
const { maybeNotifyLevelUp } = require('./pushSender');
const { dhakaDay } = require('./periodKeys');

const ONLINE_XP_PER_HOUR = 5;
const FORUM_POST_XP = 1;

// Pipeline $set fragment granting `amount` XP. Merge into the caller's
// atomic $set stage so XP can never diverge from the grant it rides.
function todayXpSet(amount, now = Date.now()) {
  const day = dhakaDay(now);
  return {
    todayXp: { $cond: [{ $eq: ['$todayXpDate', day] }, { $add: [{ $ifNull: ['$todayXp', 0] }, amount] }, amount] },
    todayXpDate: day,
  };
}
function xpGrantSet(amount) {
  return { points: { $add: [{ $ifNull: ['$points', 0] }, amount] }, ...todayXpSet(amount) };
}
// For direct $inc points grants that cannot merge a pipeline fragment.
async function recordXpEarned(userId, amount, now = Date.now()) {
  if (!userId || !Number.isFinite(amount) || amount <= 0) return;
  try { await User.updateOne({ id: userId }, [{ $set: todayXpSet(amount, now) }]); }
  catch (e) { console.error('[xp] todayXp record failed', userId, e.message); }
}

// Fire the existing level-up push for a grant that just landed.
// `pointsAfter` is the post-grant balance from the atomic update's
// returned doc, so before = after - amount. Fire-and-forget, never
// throws (maybeNotifyLevelUp already swallows its own errors; the
// catch here is belt-and-braces for callers).
function notifyLevelUpAfterGrant(userId, pointsAfter, amount) {
  if (!userId || !Number.isFinite(pointsAfter) || !(amount > 0)) return;
  maybeNotifyLevelUp(userId, pointsAfter - amount, pointsAfter).catch(() => {});
}

// Reverse a recorded forum XP grant on delete (farm-delete loop guard,
// same rule as AP delete-reversal). Points clamp at 0 — XP already
// spent (e.g. username change) never drives the balance negative.
// Idempotency is the caller's per-item xpReversed atomic claim; there
// is no XP transaction log to check (none exists for any XP source).
// Returns { reversed, points } — points is the balance after reversal.
async function reverseXp({ userId, amount }) {
  if (!userId || !Number.isFinite(amount) || amount <= 0) {
    return { reversed: false, reason: 'no-grant' };
  }
  try {
    const updated = await User.findOneAndUpdate({ id: userId }, [{
      $set: {
        points: { $max: [{ $add: [{ $ifNull: ['$points', 0] }, -amount] }, 0] },
        todayXp: { $cond: [{ $eq: ['$todayXpDate', dhakaDay()] }, { $max: [{ $add: [{ $ifNull: ['$todayXp', 0] }, -amount] }, 0] }, { $ifNull: ['$todayXp', 0] }] },
      },
    }], { new: true }).lean();
    if (!updated) return { reversed: false, reason: 'user-not-found' };
    return { reversed: true, points: updated.points || 0 };
  } catch (err) {
    console.error('[xp] reversal failed for user', userId, err.message);
    return { reversed: false, reason: `error: ${err.message}` };
  }
}

module.exports = {
  ONLINE_XP_PER_HOUR,
  FORUM_POST_XP,
  xpGrantSet,
  todayXpSet,
  recordXpEarned,
  notifyLevelUpAfterGrant,
  reverseXp,
};
