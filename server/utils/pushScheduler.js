// Scheduled browser pushes (2026-12-10).
//
// runDuePushes() is called every 60s from server/index.js (long-lived
// servers only — the same guard as runDueTasks / the live-quiz watcher;
// Vercel serverless cannot run timers) and on demand by
// POST /api/push/run-scheduled (admin JWT or x-push-cron-secret).
//
// Each daily job fires once per day: the claim is an atomic
// findOneAndUpdate on the SiteConfig singleton (id 'site',
// pushLastRun.<job> = Dhaka date) so two overlapping runs can never
// double-send. Event / coin jobs claim once per event id / spawn time.
//
// Times are Asia/Dhaka wall clock. Jobs:
//  - birthday 07:00 — one push to all subscribed users listing today's
//    birthdays (dateOfBirth month+day, same rule as GET /users/birthdays).
//  - memory 07:30 — per user, their own shouts/photos from this month/day
//    in a previous year (same rule as GET /memories/mine); nothing to
//    remember → no push.
//  - daily-digest 08:00 — per all users: today's birthdays count,
//    new-shout count, next Golden Coin drop time.
//  - weekly-summary Monday 08:00 — week recap via utils/digest.
//  - streak-reminder 21:00 — only users who have NOT checked in today
//    (lastCheckIn < start of today, Dhaka — the POST /rewards/check-in
//    +20/day marker).
//  - event-countdown — events starting within the next 1 hour, pushed to
//    their participants; no events → nothing sent.
//  - coin-drop — 5 min before a scheduled coin drop (Game.nextSpawnTime
//    from routes/games.js: golden 17:00–24:00, silver 10:00–15:00,
//    color 17:00–24:00); pushed to all subscribed users.
//
// Shop offers and polls are NOT scheduled here: there is no offer
// system and no poll system server-side (see trigger-only helpers in
// utils/pushSender.js).
//
// ── Render free-tier limitation ────────────────────────────────────────
// Render's free tier sleeps after inactivity, so the 60s interval (and
// therefore these pushes) can be delayed while the instance is asleep.
// POST /api/push/run-scheduled exists so an external cron (e.g.
// cron-job.org / UptimeRobot) can wake the service and trigger due
// pushes on schedule.
const User = require('../models/User');
const Shout = require('../models/Shout');
const Photo = require('../models/Photo');
const Event = require('../models/Event');
const Game = require('../models/Game');
const SiteConfig = require('../models/SiteConfig');
const PushSubscription = require('../models/PushSubscription');
const { computeDigest } = require('./digest');
const { dhakaParts, sendPushToUsers, sendPushToAllUsers } = require('./pushSender');

// ── Injectable models (harness only) ───────────────────────────────────
const modelOverrides = {};
function getModels() {
  return {
    User: modelOverrides.User || User,
    Shout: modelOverrides.Shout || Shout,
    Photo: modelOverrides.Photo || Photo,
    Event: modelOverrides.Event || Event,
    Game: modelOverrides.Game || Game,
    SiteConfig: modelOverrides.SiteConfig || SiteConfig,
    PushSubscription: modelOverrides.PushSubscription || PushSubscription,
  };
}
function __setModels(models) {
  if (!models) return;
  for (const k of ['User', 'Shout', 'Photo', 'Event', 'Game', 'SiteConfig', 'PushSubscription']) {
    if (models[k]) modelOverrides[k] = models[k];
  }
}

function startOfTodayDhaka(parts) {
  return Date.parse(`${parts.date}T00:00:00+06:00`);
}

function dhakaMonthDay(epochMs) {
  const s = new Date(Number(epochMs) || 0).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).split('-');
  return { month: Number(s[1]), day: Number(s[2]) };
}

// Atomic once-per-key claim on the SiteConfig singleton. Returns true
// when THIS caller won the claim (and may send); false when already done.
async function claimJob(jobKey, claimValue) {
  try {
    const { SiteConfig: Cfg } = getModels();
    const filter = { id: 'site' };
    filter[`pushLastRun.${jobKey}`] = { $ne: claimValue };
    const claimed = await Cfg.findOneAndUpdate(
      filter,
      { $set: { [`pushLastRun.${jobKey}`]: claimValue, updatedAt: Date.now() } },
      { upsert: true, new: true }
    ).lean();
    return !!claimed;
  } catch (err) {
    console.warn(`[pushScheduler] claim ${jobKey} failed:`, err.message);
    return false;
  }
}

// ── Jobs (each returns { sent, failed, ... }) ───────────────────────────
async function runBirthdayPush(now = Date.now()) {
  const { User: UserModel } = getModels();
  const parts = dhakaParts(now);
  const users = await UserModel.find({ dateOfBirth: { $ne: null } }).lean();
  const todays = (users || []).filter((u) => {
    if (!u.dateOfBirth) return false;
    const md = dhakaMonthDay(u.dateOfBirth);
    return md.month === parts.month && md.day === parts.day;
  });
  if (!todays.length) return { sent: 0, failed: 0, birthdays: 0 };
  const names = todays.map((u) => u.name || u.username || 'Someone');
  const shown = names.slice(0, 3).join(', ');
  const extra = names.length > 3 ? ` and ${names.length - 3} more` : '';
  const body = names.length === 1
    ? `🎂 Today is ${shown}'s birthday! Wish them a happy birthday.`
    : `🎂 Birthdays today: ${shown}${extra}. Wish them a happy birthday!`;
  const r = await sendPushToAllUsers('birthday', {
    title: '🎂 Birthday today!',
    body,
    url: '/members',
    tag: `friendsbd:birthday:${parts.date}`,
  });
  return { ...r, birthdays: todays.length };
}

async function runMemoryPush(now = Date.now()) {
  const { User: UserModel, Shout: ShoutModel, Photo: PhotoModel, PushSubscription: PushSubModel } = getModels();
  const parts = dhakaParts(now);
  // Subscribed users only — a memory push with no subscription is noise.
  let subUserIds = null;
  try {
    const subs = await PushSubModel.find({}).lean();
    subUserIds = Array.from(new Set((subs || []).map((s) => s.userId).filter(Boolean)));
  } catch (_) { subUserIds = null; }
  const users = subUserIds
    ? await UserModel.find({ id: { $in: subUserIds } }).lean()
    : await UserModel.find({}).lean();
  let sent = 0;
  let failed = 0;
  let withMemory = 0;
  for (const user of users || []) {
    const [shouts, photos] = await Promise.all([
      ShoutModel.find({ userId: user.id }).sort({ timestamp: -1 }).limit(500).lean().catch(() => []),
      PhotoModel.find({ uploadedBy: user.id }).sort({ timestamp: -1 }).limit(200).lean().catch(() => []),
    ]);
    const memories = [];
    for (const s of shouts || []) {
      const d = new Date(s.timestamp || 0);
      if (d.getMonth() + 1 === parts.month && d.getDate() === parts.day && d.getFullYear() < parts.year) {
        memories.push({ text: s.content, yearsAgo: parts.year - d.getFullYear(), at: s.timestamp });
      }
    }
    for (const p of photos || []) {
      const d = new Date(p.timestamp || 0);
      if (d.getMonth() + 1 === parts.month && d.getDate() === parts.day && d.getFullYear() < parts.year) {
        memories.push({ text: p.caption || 'A photo from this day', yearsAgo: parts.year - d.getFullYear(), at: p.timestamp });
      }
    }
    if (!memories.length) continue;
    memories.sort((a, b) => (b.at || 0) - (a.at || 0));
    const m = memories[0];
    withMemory += 1;
    const r = await sendPushToUsers([user.id], 'memory', {
      title: `📸 ${m.yearsAgo} year${m.yearsAgo === 1 ? '' : 's'} ago today`,
      body: String(m.text || '').slice(0, 200) || 'You posted on this day.',
      url: '/memories',
      tag: `friendsbd:memory:${parts.date}:${user.id}`,
    }).catch(() => ({ sent: 0, failed: 0 }));
    sent += r.sent || 0;
    failed += r.failed || 0;
  }
  return { sent, failed, withMemory };
}

async function runDailyDigestPush(now = Date.now()) {
  const { User: UserModel, Shout: ShoutModel, Game: GameModel } = getModels();
  const parts = dhakaParts(now);
  const startOfToday = startOfTodayDhaka(parts);
  const [users, newShouts, golden] = await Promise.all([
    UserModel.find({ dateOfBirth: { $ne: null } }).lean().catch(() => []),
    ShoutModel.countDocuments({ timestamp: { $gte: startOfToday } }).catch(() => 0),
    GameModel.findOne({ id: 'golden_coin' }).lean().catch(() => null),
  ]);
  const birthdaysToday = (users || []).filter((u) => {
    if (!u.dateOfBirth) return false;
    const md = dhakaMonthDay(u.dateOfBirth);
    return md.month === parts.month && md.day === parts.day;
  }).length;
  let coinLine = 'Golden Coin window opens 17:00';
  if (golden && golden.nextSpawnTime && golden.nextSpawnTime > now) {
    const t = dhakaParts(golden.nextSpawnTime);
    coinLine = `Next Golden Coin drop ${t.hhmm}`;
  } else if (golden && golden.active) {
    coinLine = 'A Golden Coin is live now!';
  }
  const r = await sendPushToAllUsers('daily-digest', {
    title: '☀️ Good morning, FriendsBD!',
    body: `Today: ${birthdaysToday} birthday${birthdaysToday === 1 ? '' : 's'}, ${newShouts} new shout${newShouts === 1 ? '' : 's'}. ${coinLine}.`,
    url: '/',
    tag: `friendsbd:digest:${parts.date}`,
  });
  return { ...r, birthdaysToday, newShouts };
}

async function runWeeklySummaryPush(now = Date.now()) {
  const parts = dhakaParts(now);
  const digest = await computeDigest(now);
  const top = (digest.topPosts || [])[0];
  const topLine = top ? ` Top post: "${String(top.content || '').slice(0, 80)}"` : '';
  const active = (digest.mostActiveUsers || [])[0];
  const activeLine = active ? ` Most active: ${active.username} (${active.shouts} shouts).` : '';
  const r = await sendPushToAllUsers('weekly-summary', {
    title: '📬 Your FriendsBD week in review',
    body: `This week: ${digest.newMembers || 0} new members, ${digest.reportsOpened || 0} reports opened.${topLine}${activeLine}`,
    url: '/',
    tag: `friendsbd:weekly:${parts.date}`,
  });
  return { ...r, newMembers: digest.newMembers || 0 };
}

async function runStreakReminderPush(now = Date.now()) {
  const { User: UserModel } = getModels();
  const parts = dhakaParts(now);
  const startOfToday = startOfTodayDhaka(parts);
  const users = await UserModel.find({}).lean();
  const pending = (users || []).filter((u) => !u.lastCheckIn || Number(u.lastCheckIn) < startOfToday);
  if (!pending.length) return { sent: 0, failed: 0, pending: 0 };
  const r = await sendPushToUsers(pending.map((u) => u.id), 'streak-reminder', {
    title: '🔥 Keep your streak alive!',
    body: 'You have not checked in today yet — claim your +20 daily bonus before midnight.',
    url: '/',
    tag: `friendsbd:streak:${parts.date}`,
  });
  return { ...r, pending: pending.length };
}

async function runEventCountdownPush(now = Date.now()) {
  const { Event: EventModel } = getModels();
  const events = await EventModel.find({
    date: { $gt: now, $lte: now + 60 * 60 * 1000 },
    status: { $ne: 'completed' },
  }).lean();
  let sent = 0;
  let failed = 0;
  let eventsPushed = 0;
  for (const ev of events || []) {
    if (!ev || !ev.id) continue;
    const claimed = await claimJob(`event:${ev.id}`, 'sent');
    if (!claimed) continue;
    const minutes = Math.max(1, Math.round(((ev.date || now) - now) / 60000));
    const audience = Array.from(new Set([...(ev.participants || []), ...((ev.tickets || []).map((t) => t.userId))].filter(Boolean)));
    if (!audience.length) continue;
    eventsPushed += 1;
    const r = await sendPushToUsers(audience, 'event-countdown', {
      title: `⏰ Starting in ${minutes} min: ${ev.title || 'Event'}`,
      body: `${ev.title || 'An event'} starts soon${ev.prize ? ` — prize: ${ev.prize}` : ''}. Don't miss it!`,
      url: '/events',
      tag: `friendsbd:event:${ev.id}`,
    }).catch(() => ({ sent: 0, failed: 0 }));
    sent += r.sent || 0;
    failed += r.failed || 0;
  }
  return { sent, failed, events: eventsPushed };
}

const COIN_LABELS = {
  golden_coin: 'Golden Coin',
  silver_coin: 'Silver Coin',
  color_ball: 'Color Ball',
};
const COIN_EMOJI = {
  golden_coin: '🪙',
  silver_coin: '🥈',
  color_ball: '🌈',
};

async function runCoinDropPush(now = Date.now()) {
  const { Game: GameModel } = getModels();
  const games = await GameModel.find({ id: { $in: Object.keys(COIN_LABELS) } }).lean();
  let sent = 0;
  let failed = 0;
  let drops = 0;
  for (const game of games || []) {
    if (!game || !game.nextSpawnTime) continue;
    const ms = Number(game.nextSpawnTime) - now;
    if (ms <= 0 || ms > 5 * 60 * 1000) continue;
    const claimed = await claimJob(`coin:${game.id}:${game.nextSpawnTime}`, 'sent');
    if (!claimed) continue;
    drops += 1;
    const t = dhakaParts(game.nextSpawnTime);
    const coinLabel = COIN_LABELS[game.id] || game.id;
    const r = await sendPushToAllUsers('coin-drop', {
      title: `${COIN_EMOJI[game.id] || '🪙'} ${coinLabel} is dropping soon!`,
      body: `Get ready, friend! The ${coinLabel} drops at ${t.hhmm} (Dhaka time) — be quick and grab yours before it's gone. 💛`,
      url: '/games',
      tag: `friendsbd:coin:${game.id}:${game.nextSpawnTime}`,
    }).catch(() => ({ sent: 0, failed: 0 }));
    sent += r.sent || 0;
    failed += r.failed || 0;
  }
  return { sent, failed, drops };
}

// ── Due-runner ─────────────────────────────────────────────────────────
const DAILY_JOBS = [
  { job: 'birthday', atMinutes: 7 * 60, run: runBirthdayPush },
  { job: 'memory', atMinutes: 7 * 60 + 30, run: runMemoryPush },
  { job: 'daily-digest', atMinutes: 8 * 60, run: runDailyDigestPush },
  { job: 'weekly-summary', atMinutes: 8 * 60, weekday: 1, run: runWeeklySummaryPush },
  { job: 'streak-reminder', atMinutes: 21 * 60, run: runStreakReminderPush },
];

const JOB_RUNNERS = {
  birthday: runBirthdayPush,
  memory: runMemoryPush,
  'daily-digest': runDailyDigestPush,
  'weekly-summary': runWeeklySummaryPush,
  'streak-reminder': runStreakReminderPush,
  'event-countdown': runEventCountdownPush,
  'coin-drop': runCoinDropPush,
};

// Runs every job that is due at `now`. opts.forceJobs: [job, ...] runs
// those jobs immediately regardless of their time window (used by
// POST /api/push/run-scheduled). Returns { ran: [{job, sent, ...}] }.
// Never throws — one failing job never blocks the others.
async function runDuePushes(now = Date.now(), opts = {}) {
  const parts = dhakaParts(now);
  const ran = [];
  const forced = new Set(Array.isArray(opts.forceJobs) ? opts.forceJobs : []);

  for (const def of DAILY_JOBS) {
    const isDue = parts.minutes >= def.atMinutes && parts.minutes < def.atMinutes + 60
      && (def.weekday === undefined || parts.weekday === def.weekday);
    const isForced = forced.has(def.job);
    if (!isDue && !isForced) continue;
    // Weekly summary claims the Monday of this week, so a Monday 08:00
    // run and a forced re-run later the same week do not double-send.
    let claimValue = parts.date;
    if (def.job === 'weekly-summary') {
      const monday = new Date(startOfTodayDhaka(parts) - (((parts.weekday + 6) % 7) * 24 * 3600 * 1000));
      claimValue = monday.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    }
    if (!(await claimJob(def.job, claimValue))) continue;
    try {
      const r = await def.run(now);
      ran.push({ job: def.job, ...r });
    } catch (err) {
      console.warn(`[pushScheduler] ${def.job} failed:`, err.message);
      ran.push({ job: def.job, sent: 0, failed: 0, error: err.message });
    }
  }

  // Continuous jobs (no time window): events + coin drops.
  for (const job of ['event-countdown', 'coin-drop']) {
    if (forced.has(job)) {
      // A forced run still goes through the per-event / per-spawn claim,
      // so forcing the same event twice cannot double-send.
    }
    try {
      const r = await JOB_RUNNERS[job](now);
      if ((r.events || r.drops || r.sent) > 0) ran.push({ job, ...r });
      else if (forced.has(job)) ran.push({ job, ...r });
    } catch (err) {
      console.warn(`[pushScheduler] ${job} failed:`, err.message);
      ran.push({ job, sent: 0, failed: 0, error: err.message });
    }
  }

  // Forced jobs that are not daily/continuous (unknown names are ignored).
  for (const job of forced) {
    if (DAILY_JOBS.some((d) => d.job === job) || job === 'event-countdown' || job === 'coin-drop') continue;
    if (!JOB_RUNNERS[job]) { ran.push({ job, sent: 0, failed: 0, error: `Unknown job: ${job}` }); continue; }
    try {
      const r = await JOB_RUNNERS[job](now);
      ran.push({ job, ...r });
    } catch (err) {
      ran.push({ job, sent: 0, failed: 0, error: err.message });
    }
  }
  return { ran };
}

module.exports = {
  runDuePushes,
  runBirthdayPush,
  runMemoryPush,
  runDailyDigestPush,
  runWeeklySummaryPush,
  runStreakReminderPush,
  runEventCountdownPush,
  runCoinDropPush,
  claimJob,
  __setModels,
};
