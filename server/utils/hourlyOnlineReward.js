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
const { ApTransaction } = require('../models/ApTransaction');
const { recordRewardBundle } = require('./rewardHistory');
const { isPremiumActive } = require('./membership');
const { recordApEarned } = require('./apToday');
const { dhakaWeekKey } = require('./periodKeys');
const { sendChatgirlInboxMessage } = require('./chatgirlMessage');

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
// District Conquest income activity: an interaction heartbeat opens or
// extends a five-minute earning window. Idle heartbeats do not extend
// it; explicit offline closes it at once. Windows are server-stamped
// here so income can settle later without backfilling idle/offline gaps.
const DISTRICT_INCOME_IDLE_MS = 5 * 60 * 1000;
function districtIncomeWindowsForHeartbeat(user, now, { offline = false, activeInteraction = false } = {}) {
  let windows = (Array.isArray(user && user.districtIncomeWindows) ? user.districtIncomeWindows : [])
    .map((w) => ({ from: Number(w && w.from), until: Number(w && w.until) }))
    .filter((w) => Number.isFinite(w.from) && Number.isFinite(w.until) && w.until > w.from && w.until > now - 14 * 24 * 60 * 60 * 1000)
    .sort((a, b) => a.from - b.from || a.until - b.until);
  if (offline) {
    windows = windows.map((w) => ({ from: w.from, until: Math.min(w.until, now) })).filter((w) => w.until > w.from);
  } else if (activeInteraction && !(user && user.isBot)) {
    windows.push({ from: now, until: now + DISTRICT_INCOME_IDLE_MS });
  }
  const merged = [];
  for (const w of windows.sort((a, b) => a.from - b.from || a.until - b.until)) {
    const last = merged[merged.length - 1];
    if (last && w.from <= last.until) last.until = Math.max(last.until, w.until);
    else merged.push({ ...w });
  }
  return merged.slice(-500);
}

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

// Chatgirl inbox message text — one combined message per grant event
// (catch-up buckets are summed, never one message per bucket).
// No balance shown. Chatgirl inbox message + inbox popup ONLY: no
// notification entry/alerts/push and no reward toast (2026-12-23).
function hourlyRewardMessage({ buckets, ap, plusses, xp }) {
  const duration = buckets === 1 ? '60 minutes' : `${buckets} hours`;
  return `⚡ Hourly online reward: You earned ${ap} AP + ${plusses} Plusses + ${xp} XP for ${duration} online today.`;
}

// Flush pending Chatgirl messages stored on the user doc. Each entry
// carries a deterministic dedupe key, so a retry after a failed send
// can never duplicate the inbox message or its unread count. Sent
// entries are pulled; failures stay pending for the next heartbeat.
async function flushChatgirlPending(userId, pending, now = Date.now()) {
  const entries = Array.isArray(pending) ? pending.filter((e) => e && e.key && e.text) : [];
  if (!entries.length) return;
  const sentKeys = [];
  for (const entry of entries) {
    try {
      await sendChatgirlInboxMessage(userId, entry.text, entry.key, entry.createdAt || now);
      sentKeys.push(entry.key);
    } catch (_) { /* stays pending; the credit already landed */ }
  }
  if (sentKeys.length) {
    await User.updateOne(
      { id: userId },
      { $pull: { hourlyRewardChatgirlPending: { key: { $in: sentKeys } } } },
    ).catch(() => {});
  }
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
  if (delta <= 0) { await flushChatgirlPending(userId, user.hourlyRewardChatgirlPending, now); return { granted: 0, user, state: st }; }
  const rate = rateFor(user);
  const ap = rate.ap * delta, plusses = rate.plusses * delta, xp = rate.xp * delta;
  const weekKey = dhakaWeekKey(now);
  const round2 = (f, amt) => ({ $round: [{ $add: [{ $ifNull: [`$${f}`, 0] }, amt] }, 2] });
  const message = hourlyRewardMessage({ buckets: delta, ap, plusses, xp });
  const pendingEntry = {
    key: `hourly_${userId}_${st.day}_${st.grantsToday + 1}-${eligible}`,
    text: message, createdAt: now,
  };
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
    todayXp: { $cond: [{ $eq: ['$todayXpDate', st.day] }, { $add: [{ $ifNull: ['$todayXp', 0] }, xp] }, xp] }, todayXpDate: st.day,
    onlineHourGrantDay: st.day, onlineHourGrantsToday: eligible, lastOnlineHourGrantAt: now,
    hourlyRewardChatgirlPending: { $concatArrays: [{ $ifNull: ['$hourlyRewardChatgirlPending', []] }, [pendingEntry]] },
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
  await recordRewardBundle(userId, { plusses, xp }, { sourceType: 'hourly_online', sourceLabel: 'Hourly Online Reward', reason: `Hourly online reward (${delta} hour${delta===1?'':'s'})`, idempotencyKey: `hourly:${userId}:${st.day}:${st.grantsToday + 1}-${eligible}`, createdAt: now });
  const state = stateOf(updated, now);
  await flushChatgirlPending(userId, updated.hourlyRewardChatgirlPending, now);
  // No level-up push from the hourly grant either: the reward lands
  // in the Chatgirl inbox thread with the inbox popup, but no
  // notification entry/alerts/push (user rule 2026-12-23: "Pop-up
  // Jabe but notification Jabe na").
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
async function recordOnlineHeartbeat(userId, { now = Date.now(), offline = false, activeInteraction = false } = {}) {
  const day = dhakaDay(now);
  let updated = null;
  let credit = 0;
  // Layout (10s, interaction-aware), App/Home/Members (60s, idle) and
  // other tabs heartbeat concurrently. A lost CAS race must not drop
  // a real interaction stamp / District earning window: re-read and
  // retry, recomputing the capped online-time credit from the fresh
  // stamp so the same gap is never credited twice.
  for (let attempt = 0; attempt < 4 && !updated; attempt++) {
    const user = await User.findOne({ id: userId }).lean();
    if (!user) return null;
    // A heartbeat that started before a newer heartbeat/offline stamp
    // must never move stamps backwards or resurrect isOnline.
    if (Number.isFinite(user.lastOnlineHeartbeatAt) && user.lastOnlineHeartbeatAt > now) { updated = user; credit = 0; break; }
    const sameDay = user.lastOnlineDate === day;
    credit = offline || user.isBot ? 0 : creditSeconds(user.lastOnlineHeartbeatAt, now);
    const todaySeconds = (sameDay ? Math.max(0, user.todayOnlineTime || 0) : 0) + credit;
    // An active beat that started before a later explicit offline
    // stamp must not resurrect earning after that offline moment.
    const effectiveActive = activeInteraction && !offline
      && !(Number.isFinite(user.districtIncomeOfflineAt) && user.districtIncomeOfflineAt > now);
    const districtIncomeWindows = districtIncomeWindowsForHeartbeat(user, now, { offline, activeInteraction: effectiveActive });
    const stampFilter = Number.isFinite(user.lastOnlineHeartbeatAt)
      ? { lastOnlineHeartbeatAt: user.lastOnlineHeartbeatAt }
      : { $or: [{ lastOnlineHeartbeatAt: { $exists: false } }, { lastOnlineHeartbeatAt: null }] };
    updated = await User.findOneAndUpdate(
      { id: userId, ...stampFilter },
      [{ $set: {
        todayOnlineTime: todaySeconds,
        totalOnlineTime: { $add: [{ $ifNull: ['$totalOnlineTime', 0] }, credit] },
        lastOnlineDate: day, lastOnlineHeartbeatAt: now,
        lastActiveTime: now, isOnline: !offline,
        districtIncomeWindows,
        ...(offline ? { districtIncomeOfflineAt: now } : {}),
        ...(effectiveActive ? { lastInteractionAt: now } : {}),
      } }],
      { new: true },
    ).lean();
  }
  const current = updated || await User.findOne({ id: userId }).lean();
  if (!current) return null;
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
  grantEligibleBuckets, recordOnlineHeartbeat, hourlyRewardMessage, flushChatgirlPending, DISTRICT_INCOME_IDLE_MS, districtIncomeWindowsForHeartbeat,
};
