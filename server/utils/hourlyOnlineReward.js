// Hourly online reward — server-authoritative, driven by the displayed
// per-day online time (todayOnlineTime, Asia/Dhaka day).
//
// Old bug: App.tsx kept a localStorage 10s tick, document.hidden stopped
// it, and it reset the counter at 3600s BEFORE the server grant — idle /
// background members never reached an hour, and a refused grant lost the
// hour. Now the heartbeat itself accumulates online seconds on the server
// (elapsed since the previous heartbeat, capped per beat so a long
// absence cannot mint time), and every full 60 minutes of today's online
// time pays one bucket, catch-up included, atomically once per bucket.
//
// Rates (unchanged): normal 10 AP + 10 Plusses + 5 XP, Elite 15/15/5.
// Cap: 12 buckets per Dhaka day. Ghosts earn (existing rule); bots do not.
const User = require('../models/User');
const Notification = require('../models/Notification');
const { ApTransaction } = require('../models/ApTransaction');
const { isPremiumActive } = require('./membership');
const { recordApEarned } = require('./apToday');
const { notifyLevelUpAfterGrant } = require('./xp');

const HOUR_SECONDS = 3600;
const MAX_BUCKETS_PER_DAY = 12;
// Heartbeats arrive every 10s (Layout activity), 60s (Home/Members) or
// ~60s throttled in a background tab. Credit the real elapsed gap up to
// 3 minutes per beat: background throttling is covered, a closed app /
// screen-off gap earns at most 3 minutes on return, never the absence.
const HEARTBEAT_CREDIT_CAP_SECONDS = 180;
const RATES = {
  standard: { ap: 10, plusses: 10, xp: 5 },
  elite: { ap: 15, plusses: 15, xp: 5 },
};

function dhakaDay(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
function creditSeconds(prevAt, now) {
  if (!Number.isFinite(prevAt) || prevAt <= 0 || now <= prevAt) return 0;
  return Math.min(Math.floor((now - prevAt) / 1000), HEARTBEAT_CREDIT_CAP_SECONDS);
}
function eligibleBuckets(todaySeconds) {
  return Math.min(MAX_BUCKETS_PER_DAY, Math.floor(Math.max(0, todaySeconds || 0) / HOUR_SECONDS));
}
function rewardProgress(todaySeconds, grantsToday) {
  const grants = Math.min(MAX_BUCKETS_PER_DAY, Math.max(0, grantsToday || 0));
  const capped = grants >= MAX_BUCKETS_PER_DAY;
  const intoHour = capped ? HOUR_SECONDS : Math.max(0, (todaySeconds || 0) - grants * HOUR_SECONDS);
  return {
    grantsToday: grants,
    maxPerDay: MAX_BUCKETS_PER_DAY,
    capped,
    progressSeconds: Math.min(HOUR_SECONDS, intoHour),
    progressMinutes: Math.min(60, Math.floor(Math.min(HOUR_SECONDS, intoHour) / 60)),
    nextRewardInMinutes: capped ? 0 : Math.max(0, 60 - Math.floor(Math.min(HOUR_SECONDS, intoHour) / 60)),
  };
}
function rateFor(user) {
  const isElite = isPremiumActive(user || {});
  return { isElite, ...(isElite ? RATES.elite : RATES.standard) };
}
function stateOf(user, now = Date.now()) {
  const day = dhakaDay(now);
  const sameDay = !!user && user.lastOnlineDate === day;
  const todaySeconds = sameDay ? Math.max(0, user.todayOnlineTime || 0) : 0;
  const grantsToday = user && user.onlineHourGrantDay === day ? Math.max(0, user.onlineHourGrantsToday || 0) : 0;
  return { day, todaySeconds, ...rewardProgress(todaySeconds, grantsToday) };
}

async function notifyReward(userId, message) {
  try {
    const id = `sys_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await Notification.findOneAndUpdate({ id }, { $set: {
      id, userId, senderId: 'system', senderName: 'System',
      senderAvatar: 'https://picsum.photos/seed/admin/200', type: 'REWARD',
      message, timestamp: Date.now(), isRead: false, link: '/wallet',
    } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  } catch (_) { /* notification is best-effort; the grant already landed */ }
}

// Pay every unpaid full-hour bucket of today's online time, once.
// Atomic: the filter pins the exact grant count/day read, so concurrent
// heartbeats/tabs/devices cannot both pay the same bucket — the loser
// matches nothing and re-reads the paid state.
async function grantEligibleBuckets(userId, now = Date.now()) {
  const user = await User.findOne({ id: userId }).lean();
  if (!user || user.isBot) return { granted: 0, user: user || null, state: stateOf(user, now) };
  const st = stateOf(user, now);
  const eligible = eligibleBuckets(st.todaySeconds);
  const delta = eligible - st.grantsToday;
  if (delta <= 0) return { granted: 0, user, state: st };
  const rate = rateFor(user);
  const ap = rate.ap * delta, plusses = rate.plusses * delta, xp = rate.xp * delta;
  const weekKey = (() => { const d = new Date(now); const dow = d.getDay(); const diff = d.getDate() - dow + (dow === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
  const round2 = (f, amt) => ({ $round: [{ $add: [{ $ifNull: [`$${f}`, 0] }, amt] }, 2] });
  const filter = {
    id: userId,
    lastOnlineDate: st.day,
    todayOnlineTime: { $gte: eligible * HOUR_SECONDS },
    $or: st.grantsToday > 0
      ? [{ onlineHourGrantDay: st.day, onlineHourGrantsToday: st.grantsToday }]
      : [{ onlineHourGrantDay: { $ne: st.day } }, { onlineHourGrantsToday: { $in: [0, null] } }, { onlineHourGrantsToday: { $exists: false } }],
  };
  const updated = await User.findOneAndUpdate(filter, [{ $set: {
    ap: round2('ap', ap), balance_ap: round2('balance_ap', ap), totalAp: round2('totalAp', ap),
    weeklyAp: { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, round2('weeklyAp', ap), ap] },
    lastWeeklyReset: weekKey,
    plusses: { $add: [{ $ifNull: ['$plusses', 0] }, plusses] },
    total_plusses: { $add: [{ $ifNull: ['$total_plusses', 0] }, plusses] },
    points: { $add: [{ $ifNull: ['$points', 0] }, xp] },
    onlineHourGrantDay: st.day, onlineHourGrantsToday: eligible, lastOnlineHourGrantAt: now,
  } }], { new: true }).lean();
  if (!updated) {
    const fresh = await User.findOne({ id: userId }).lean();
    return { granted: 0, user: fresh, state: stateOf(fresh, now) };
  }
  await ApTransaction.create({
    user_id: userId, amount_delta: ap, action_type: 'ONLINE_TIME_PER_HOUR',
    sourceId: `online-hour:${st.day}:${st.grantsToday + 1}-${eligible}`, timestamp: now,
  }).catch(() => {});
  await recordApEarned(userId, ap, now);
  const state = stateOf(updated, now);
  const message = `Hourly online reward: +${ap} AP + ${plusses} Plusses + ${xp} XP. Balance: ${updated.ap} AP, ${updated.plusses || 0} Plusses. ${state.capped ? 'Daily hourly reward limit reached (12/12).' : `Next reward at ${state.progressMinutes}/60m online.`}`;
  await notifyReward(userId, message);
  notifyLevelUpAfterGrant(userId, updated.points || 0, xp);
  return {
    granted: delta, user: updated, state,
    reward: { buckets: delta, apAwarded: ap, plussesAwarded: plusses, xpAwarded: xp, isElite: rate.isElite,
      newBalance: updated.ap, newPlusses: updated.plusses || 0, newPoints: updated.points || 0, message },
  };
}

// One heartbeat: credit capped elapsed seconds into today/total online
// time (CAS on the previous heartbeat stamp — multi-tab beats credit
// once), then pay any newly eligible buckets incl. migration catch-up
// for todayOnlineTime earned before this fix. Client-sent seconds/date
// are never read.
async function recordOnlineHeartbeat(userId, { now = Date.now(), offline = false } = {}) {
  const user = await User.findOne({ id: userId }).lean();
  if (!user) return null;
  const day = dhakaDay(now);
  const sameDay = user.lastOnlineDate === day;
  const credit = offline || user.isBot ? 0 : creditSeconds(user.lastOnlineHeartbeatAt, now);
  const todaySeconds = (sameDay ? Math.max(0, user.todayOnlineTime || 0) : 0) + credit;
  const stampFilter = Number.isFinite(user.lastOnlineHeartbeatAt)
    ? { lastOnlineHeartbeatAt: user.lastOnlineHeartbeatAt }
    : { $or: [{ lastOnlineHeartbeatAt: { $exists: false } }, { lastOnlineHeartbeatAt: null }] };
  const updated = await User.findOneAndUpdate(
    { id: userId, ...stampFilter },
    [{ $set: {
      todayOnlineTime: todaySeconds,
      totalOnlineTime: { $add: [{ $ifNull: ['$totalOnlineTime', 0] }, credit] },
      lastOnlineDate: day, lastOnlineHeartbeatAt: now,
      lastActiveTime: now, isOnline: !offline,
    } }],
    { new: true },
  ).lean();
  // Lost the CAS race: another tab/device just credited this gap.
  const current = updated || await User.findOne({ id: userId }).lean();
  const grant = offline ? { granted: 0, reward: null } : await grantEligibleBuckets(userId, now);
  const finalUser = grant.user || current;
  return {
    creditedSeconds: updated ? credit : 0,
    todayOnlineTime: stateOf(finalUser, now).todaySeconds,
    totalOnlineTime: finalUser.totalOnlineTime || 0,
    lastOnlineDate: day,
    hourlyReward: grant.reward || null,
    hourly: stateOf(finalUser, now),
    balances: { ap: finalUser.ap || 0, plusses: finalUser.plusses || 0, points: finalUser.points || 0 },
  };
}

module.exports = {
  HOUR_SECONDS, MAX_BUCKETS_PER_DAY, HEARTBEAT_CREDIT_CAP_SECONDS, RATES,
  dhakaDay, creditSeconds, eligibleBuckets, rewardProgress, rateFor, stateOf,
  grantEligibleBuckets, recordOnlineHeartbeat,
};
