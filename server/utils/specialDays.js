// ── Special Day auto-wish (2026-12-16) ─────────────────────────────────
// Bangladesh important days: on the day (Asia/Dhaka calendar) FriendsBD
// shows a Home banner all day, sends one notification to all members and
// posts one FriendsBD official shout — automatically, no admin action
// needed that day. Mourning/solemn days send a respect (shroddha)
// message, never a celebratory wish.
//
// Catalog: the user-approved 26-day list (preview
// special-day-message-preview). Fixed days recur every year on their
// month/day. Lunar/approx days (Eid, Ramadan, Puja, …) carry explicit
// approx start/end dates from the preview because the real date moves
// every year and is confirmed by moon sighting — an admin adjusts them
// in Admin Panel → Special Days. If an approx date passes without being
// updated, that day simply does not fire (fail-safe: never wish on a
// guessed date); the admin list flags it as needing a new date.
//
// Settings + dedupe live on the SiteConfig singleton (id 'site'), the
// same pattern as pushLastRun (utils/pushScheduler.js):
//   specialDayOverrides: { [dayId]: { enabled, kicker, title, bn,
//     message, channels: {banner, notification, shout}, start, end } }
//   specialDayClaims:    { [`${dayId}_${occurrenceStart}_${channel}`]:
//     { status: 'claimed'|'done', at, ... } }
// The catalog itself is code, so a fresh deploy ON a special day (e.g.
// 16 Dec Victory Day) shows the banner immediately with no DB seed, and
// the runner (startup + 60s interval in server/index.js, plus a lazy
// trigger from GET /api/special-days/today so a sleeping Render instance
// still sends on the first Home load of the day) claims and sends once.
//
// Dedupe is layered so restarts/sleep/overlapping runs cannot double-send:
//   1. Atomic per-channel claim on SiteConfig (findOneAndUpdate with a
//      filter that only matches when the claim is absent or stale).
//   2. Deterministic ids: notification `special_<dayId>_<occStart>_<userId>`
//      and shout `sh_special_<dayId>_<occStart>`, written with
//      $setOnInsert upserts — a retry after a partial failure fills in
//      only the missing rows and never resets a read notification or
//      duplicates the shout.
// A failed send releases its claim so the next interval retries; a claim
// stuck in 'claimed' (process died mid-send) can be reclaimed after
// CLAIM_STALE_MS. Banner is pull-based (GET today), so it needs no claim
// and always reflects the latest admin edits; notification/shout keep
// the text they were sent with.
const User = require('../models/User');
const Shout = require('../models/Shout');
const Notification = require('../models/Notification');
const SiteConfig = require('../models/SiteConfig');

const CLAIM_STALE_MS = 10 * 60 * 1000;

// ── Catalog (26 days, user-approved preview list) ──────────────────────
// fixed: { month, day } recurs yearly. approx: explicit { start, end }
// (YYYY-MM-DD, Asia/Dhaka) — admin-adjustable. mourning: respect message.
const SPECIAL_DAYS = [
  { id: 'new-year', name: 'New Year', category: 'International', mourning: false, approx: false,
    month: 1, day: 1, note: '1 January',
    kicker: '1 January · New Year', title: 'Happy New Year!', bn: 'শুভ নববর্ষ',
    message: 'Wishing all FriendsBD members a happy, healthy and successful New Year!' },
  { id: 'shab-e-barat', name: 'Shab-e-Barat', category: 'Religious', mourning: false, approx: true,
    start: '2027-01-24', end: '2027-01-24', note: "15 Sha'ban — approx date, confirm by moon sighting",
    kicker: 'Shab-e-Barat', title: 'Shab-e-Barat Mubarak', bn: 'শবে বরাত মোবারক',
    message: 'On this blessed night, may Allah forgive us and grant us mercy. Please keep everyone in your prayers.' },
  { id: 'saraswati-puja', name: 'Saraswati Puja', category: 'Religious', mourning: false, approx: true,
    start: '2027-02-11', end: '2027-02-11', note: 'Vasant Panchami — approx date',
    kicker: 'Saraswati Puja', title: 'Happy Saraswati Puja!', bn: 'শুভ সরস্বতী পূজা',
    message: 'Wishing everyone knowledge, wisdom and success on Saraswati Puja.' },
  { id: 'pahela-falgun', name: 'Pahela Falgun', category: 'National', mourning: false, approx: false,
    month: 2, day: 13, note: '13 February — first day of spring',
    kicker: '13 February · Pahela Falgun', title: 'Shubho Pahela Falgun!', bn: 'শুভ পহেলা ফাল্গুন',
    message: 'Spring has arrived! Wishing everyone a colorful and joyful Pahela Falgun.' },
  { id: 'ramadan-start', name: 'Ramadan Start', category: 'Religious', mourning: false, approx: true,
    start: '2027-02-18', end: '2027-02-18', note: '1 Ramadan — confirm by moon sighting',
    kicker: 'Ramadan Mubarak', title: 'Ramadan Mubarak!', bn: 'রমজান মোবারক',
    message: 'The holy month of Ramadan has begun. May Allah accept our fasting, prayers and good deeds.' },
  { id: 'shaheed-dibosh', name: 'Shaheed Dibosh · Mother Language Day', category: 'National', mourning: true, approx: false,
    month: 2, day: 21, note: '21 February — respect to the language martyrs',
    kicker: '21 February · Shaheed Dibosh', title: 'International Mother Language Day', bn: 'অমর একুশে ফেব্রুয়ারি',
    message: 'In memory of the language martyrs of 1952 who gave their lives for Bangla. Amar bhaiyer rokte rangano ekushey February.' },
  { id: 'historic-7-march', name: 'Historic 7 March', category: 'National', mourning: true, approx: false,
    month: 3, day: 7, note: '7 March — historic speech day',
    kicker: '7 March · Historic Speech Day', title: 'Historic 7 March', bn: 'ঐতিহাসিক ৭ই মার্চ',
    message: 'Remembering the historic 7 March speech of 1971 that inspired the nation towards independence.' },
  { id: 'womens-day', name: "International Women's Day", category: 'International', mourning: false, approx: false,
    month: 3, day: 8, note: "8 March — Women's Day",
    kicker: "8 March · Women's Day", title: "Happy Women's Day!", bn: 'শুভ নারী দিবস',
    message: "Respect and best wishes to all the women of our community on International Women's Day." },
  { id: 'lailatul-qadr', name: 'Lailatul Qadr (Shab-e-Qadr)', category: 'Religious', mourning: false, approx: true,
    start: '2027-03-16', end: '2027-03-16', note: '27 Ramadan — approx date',
    kicker: 'Lailatul Qadr', title: 'Lailatul Qadr Mubarak', bn: 'লাইলাতুল কদর মোবারক',
    message: 'The night better than a thousand months. May Allah accept our prayers and forgive our sins.' },
  { id: 'childrens-day', name: "National Children's Day", category: 'National', mourning: false, approx: false,
    month: 3, day: 17, note: "17 March — National Children's Day",
    kicker: "17 March · Children's Day", title: "Happy Children's Day!", bn: 'শুভ শিশু দিবস',
    message: "Best wishes to all the children — the future of Bangladesh — on National Children's Day." },
  { id: 'eid-ul-fitr', name: 'Eid-ul-Fitr', category: 'Religious', mourning: false, approx: true,
    start: '2027-03-20', end: '2027-03-22', note: '1 Shawwal — confirm by moon sighting',
    kicker: 'Eid Mubarak', title: 'Eid-ul-Fitr Mubarak!', bn: 'ঈদ মোবারক',
    message: 'Wishing you and your family a blessed Eid. May your days be filled with happiness and peace.' },
  { id: 'genocide-day', name: 'Genocide Day · Gonohotta Dibosh', category: 'National', mourning: true, approx: false,
    month: 3, day: 25, note: '25 March — respect to the martyrs of the dark night',
    kicker: '25 March · Genocide Day', title: 'Genocide Day', bn: 'গণহত্যা দিবস',
    message: 'Remembering the martyrs of the dark night of 25 March 1971 with deep respect. We will never forget.' },
  { id: 'independence-day', name: 'Independence Day · Shadhinota Dibosh', category: 'National', mourning: false, approx: false,
    month: 3, day: 26, note: '26 March — Independence Day (declared 1971)',
    kicker: '26 March · Independence Day', title: 'Happy Independence Day!', bn: 'শুভ স্বাধীনতা দিবস',
    message: 'On this day in 1971, the independence of Bangladesh was declared. Respect to all the martyrs of the Liberation War.' },
  { id: 'pohela-boishakh', name: 'Pohela Boishakh', category: 'National', mourning: false, approx: false,
    month: 4, day: 14, note: '14 April — Bangla New Year',
    kicker: '14 April · Pohela Boishakh', title: 'Shubho Noboborsho!', bn: 'শুভ নববর্ষ',
    message: 'Wishing everyone a happy and prosperous Bangla New Year from the FriendsBD family!' },
  { id: 'may-day', name: 'May Day · Labour Day', category: 'International', mourning: false, approx: false,
    month: 5, day: 1, note: '1 May — Labour Day',
    kicker: '1 May · May Day', title: 'Happy May Day!', bn: 'শুভ মে দিবস',
    message: 'Respect to all the hardworking people whose labour builds our country. Happy May Day!' },
  { id: 'buddha-purnima', name: 'Buddha Purnima', category: 'Religious', mourning: false, approx: true,
    start: '2027-05-20', end: '2027-05-20', note: 'Boishakhi Purnima — approx date',
    kicker: 'Buddha Purnima', title: 'Happy Buddha Purnima!', bn: 'শুভ বুদ্ধ পূর্ণিমা',
    message: 'Wishing everyone peace, compassion and happiness on Buddha Purnima.' },
  { id: 'eid-ul-adha', name: 'Eid-ul-Adha', category: 'Religious', mourning: false, approx: true,
    start: '2027-05-27', end: '2027-05-29', note: '10 Dhul Hijjah — confirm by moon sighting',
    kicker: 'Eid Mubarak', title: 'Eid-ul-Adha Mubarak!', bn: 'ঈদ মোবারক',
    message: 'Wishing you and your family a blessed Eid-ul-Adha. May Allah accept your sacrifice and prayers.' },
  { id: 'ashura', name: 'Ashura', category: 'Religious', mourning: true, approx: true,
    start: '2027-06-15', end: '2027-06-15', note: '10 Muharram — approx date',
    kicker: '10 Muharram · Ashura', title: 'Holy Ashura', bn: 'পবিত্র আশুরা',
    message: 'Remembering the sacrifice of Karbala with deep respect on the holy day of Ashura.' },
  { id: 'july-uprising-day', name: 'July Mass Uprising Day', category: 'National', mourning: true, approx: false,
    month: 8, day: 5, note: '5 August — July mass uprising day',
    kicker: '5 August · July Uprising Day', title: 'July Mass Uprising Day', bn: 'জুলাই গণঅভ্যুত্থান দিবস',
    message: 'Remembering the martyrs and heroes of the July mass uprising with deep respect.' },
  { id: 'eid-e-miladunnabi', name: 'Eid-e-Miladunnabi', category: 'Religious', mourning: false, approx: true,
    start: '2027-08-14', end: '2027-08-14', note: '12 Rabiul Awwal — approx date',
    kicker: 'Eid-e-Miladunnabi', title: 'Eid-e-Miladunnabi Mubarak', bn: 'ঈদে মিলাদুন্নবী মোবারক',
    message: 'On the birth anniversary of Prophet Muhammad (PBUH), may peace and blessings be upon everyone.' },
  { id: 'national-mourning-day', name: 'National Mourning Day', category: 'National', mourning: true, approx: false,
    month: 8, day: 15, note: '15 August — National Mourning Day',
    kicker: '15 August · National Mourning Day', title: 'National Mourning Day', bn: 'জাতীয় শোক দিবস',
    message: 'Remembering Bangabandhu Sheikh Mujibur Rahman and his family with deep respect on National Mourning Day.' },
  { id: 'janmashtami', name: 'Janmashtami', category: 'Religious', mourning: false, approx: true,
    start: '2027-09-04', end: '2027-09-04', note: 'Shri Krishna Janmashtami — approx date',
    kicker: 'Janmashtami', title: 'Happy Janmashtami!', bn: 'শুভ জন্মাষ্টমী',
    message: 'Wishing everyone joy and blessings on the auspicious occasion of Janmashtami.' },
  { id: 'durga-puja', name: 'Durga Puja', category: 'Religious', mourning: false, approx: true,
    start: '2027-10-06', end: '2027-10-09', note: 'Saptami to Bijoya Dashami — approx dates',
    kicker: 'Durga Puja', title: 'Shubho Durga Puja!', bn: 'শুভ দুর্গা পূজা',
    message: 'Wishing everyone a joyful and blessed Durga Puja. Shubho Bijoya!' },
  { id: 'martyred-intellectuals-day', name: 'Martyred Intellectuals Day', category: 'National', mourning: true, approx: false,
    month: 12, day: 14, note: '14 December — Martyred Intellectuals Day',
    kicker: '14 December · Martyred Intellectuals Day', title: 'Martyred Intellectuals Day', bn: 'শহীদ বুদ্ধিজীবী দিবস',
    message: 'Remembering the martyred intellectuals of 1971 with deep respect. The nation will never forget their sacrifice.' },
  { id: 'victory-day', name: 'Victory Day · Bijoy Dibosh', category: 'National', mourning: false, approx: false,
    month: 12, day: 16, note: '16 December — Victory Day (1971), not Independence Day',
    kicker: '16 December · Victory Day', title: 'Happy Victory Day!', bn: 'শুভ বিজয় দিবস',
    // Preview said "55th Victory Day" (correct for 2026); the ordinal is
    // dropped so the recurring message never goes stale — an admin can
    // add the year count back for a specific year via message edit.
    message: 'Victory Day of Bangladesh. Respect and gratitude to all the martyrs and freedom fighters of 1971. Joy Bangla!' },
  { id: 'christmas', name: 'Christmas Day', category: 'Religious', mourning: false, approx: false,
    month: 12, day: 25, note: '25 December — Christmas (Boro Din)',
    kicker: '25 December · Christmas', title: 'Merry Christmas!', bn: 'শুভ বড়দিন',
    message: 'Wishing everyone a Merry Christmas filled with love, peace and happiness.' },
];

const DAY_BY_ID = new Map(SPECIAL_DAYS.map((d) => [d.id, d]));

// ── Injectable models (harness only, same pattern as pushScheduler) ────
const modelOverrides = {};
function getModels() {
  return {
    User: modelOverrides.User || User,
    Shout: modelOverrides.Shout || Shout,
    Notification: modelOverrides.Notification || Notification,
    SiteConfig: modelOverrides.SiteConfig || SiteConfig,
  };
}
function __setModels(models) {
  if (!models) return;
  for (const k of ['User', 'Shout', 'Notification', 'SiteConfig']) {
    if (models[k]) modelOverrides[k] = models[k];
  }
}

// ── Dhaka calendar helpers (pure) ──────────────────────────────────────
// Asia/Dhaka YYYY-MM-DD for an epoch-ms instant. en-CA gives ISO order;
// same helper shape as utils/apToday.js dhakaDay.
function dhakaDate(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function isValidDateString(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Merge a catalog day with its admin override (if any). Defaults: enabled,
// all three channels on, catalog text/dates.
function effectiveDay(day, override) {
  const o = override && typeof override === 'object' ? override : {};
  const channels = o.channels && typeof o.channels === 'object' ? o.channels : {};
  const eff = {
    id: day.id,
    name: day.name,
    category: day.category,
    mourning: !!day.mourning,
    approx: !!day.approx,
    note: day.note || '',
    enabled: o.enabled !== false,
    kicker: typeof o.kicker === 'string' && o.kicker.trim() ? o.kicker : day.kicker,
    title: typeof o.title === 'string' && o.title.trim() ? o.title : day.title,
    bn: typeof o.bn === 'string' && o.bn.trim() ? o.bn : day.bn,
    message: typeof o.message === 'string' && o.message.trim() ? o.message : day.message,
    channels: {
      banner: channels.banner !== false,
      notification: channels.notification !== false,
      shout: channels.shout !== false,
    },
    customized: Object.keys(o).length > 0,
  };
  if (day.approx) {
    eff.start = isValidDateString(o.start) ? o.start : day.start;
    eff.end = isValidDateString(o.end) ? o.end : day.end;
    if (eff.end < eff.start) eff.end = eff.start;
  } else {
    eff.month = day.month;
    eff.day = day.day;
  }
  return eff;
}

// The occurrence of an effective day covering a Dhaka date, or null.
// Fixed days occur on their month/day every year; approx days occur over
// their explicit [start, end] range. occurrence.start is the dedupe key
// date: notification/shout fire once per occurrence (so a 3-day Eid gets
// one wish, on the first day the system sees it — deploying mid-range
// still sends that day), while the banner shows every day of the range.
function occurrenceFor(eff, dateStr) {
  if (!eff.enabled) return null;
  if (eff.approx) {
    if (dateStr >= eff.start && dateStr <= eff.end) return { start: eff.start, end: eff.end };
    return null;
  }
  const mm = Number(dateStr.slice(5, 7));
  const dd = Number(dateStr.slice(8, 10));
  if (mm === eff.month && dd === eff.day) return { start: dateStr, end: dateStr };
  return null;
}

// Next occurrence start on/after a Dhaka date (for the admin list), or
// null for an approx day whose date has passed (needs admin update).
function nextOccurrence(eff, dateStr) {
  if (eff.approx) {
    if (dateStr <= eff.end) return { start: eff.start, end: eff.end, active: dateStr >= eff.start };
    return null;
  }
  const year = Number(dateStr.slice(0, 4));
  const pad = (n) => String(n).padStart(2, '0');
  let start = `${year}-${pad(eff.month)}-${pad(eff.day)}`;
  if (start < dateStr) start = `${year + 1}-${pad(eff.month)}-${pad(eff.day)}`;
  return { start, end: start, active: start === dateStr };
}

function effectiveDays(overrides) {
  const o = overrides && typeof overrides === 'object' ? overrides : {};
  return SPECIAL_DAYS.map((d) => effectiveDay(d, o[d.id]));
}

// Active (enabled, occurring today in Dhaka) effective days + occurrence.
function activeDays(now = Date.now(), overrides) {
  const dateStr = dhakaDate(now);
  const out = [];
  for (const eff of effectiveDays(overrides)) {
    const occ = occurrenceFor(eff, dateStr);
    if (occ) out.push({ ...eff, occurrence: occ, date: dateStr });
  }
  return out;
}

// Public banner payload for one active day (no internal fields).
function bannerPayload(active) {
  return {
    id: active.id,
    name: active.name,
    category: active.category,
    mourning: active.mourning,
    kicker: active.kicker,
    title: active.title,
    bn: active.bn,
    message: active.message,
    date: active.date,
    occurrenceStart: active.occurrence.start,
    occurrenceEnd: active.occurrence.end,
  };
}

// Wish text for notification/shout. Mourning days get a dove and keep
// their respect message — never a celebratory mark; other days get a
// sparkle. Copy only: claims/channels/dedupe are untouched.
function wishText(eff) {
  const mark = eff.mourning ? '🕊️' : '✨';
  return `${mark} ${eff.title}\n${eff.bn} — ${eff.message}`;
}

// ── Claims (atomic, on the SiteConfig singleton) ───────────────────────
function claimKey(dayId, occurrenceStart, channel) {
  return `${dayId}_${occurrenceStart}_${channel}`;
}

async function ensureSiteConfig() {
  const { SiteConfig: Cfg } = getModels();
  await Cfg.findOneAndUpdate(
    { id: 'site' },
    { $setOnInsert: { id: 'site' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

// Returns true when THIS caller owns the send. The filter only matches
// when no claim exists yet, or a previous claim is stale (its process
// died mid-send) — so two overlapping runners can never both win.
async function claimChannel(key, now = Date.now()) {
  const { SiteConfig: Cfg } = getModels();
  await ensureSiteConfig();
  const path = `specialDayClaims.${key}`;
  const claimed = await Cfg.findOneAndUpdate(
    {
      id: 'site',
      $or: [
        { [path]: { $exists: false } },
        { [`${path}.status`]: 'claimed', [`${path}.at`]: { $lt: now - CLAIM_STALE_MS } },
      ],
    },
    { $set: { [path]: { status: 'claimed', at: now }, updatedAt: now } },
    { new: true }
  ).lean();
  return !!claimed;
}

async function finishClaim(key, details, now = Date.now()) {
  const { SiteConfig: Cfg } = getModels();
  await Cfg.findOneAndUpdate(
    { id: 'site' },
    { $set: { [`specialDayClaims.${key}`]: { status: 'done', at: now, ...(details || {}) }, updatedAt: now } },
    { new: true }
  );
}

// Release a claim after a failed send so the next run retries. Only the
// 'claimed' state is released — a finished claim is never undone.
async function releaseClaim(key) {
  const { SiteConfig: Cfg } = getModels();
  await Cfg.findOneAndUpdate(
    { id: 'site', [`specialDayClaims.${key}.status`]: 'claimed' },
    { $unset: { [`specialDayClaims.${key}`]: '' } },
    { new: true }
  ).catch(() => {});
}

// ── Senders ────────────────────────────────────────────────────────────
// Official author: there is no separate "FriendsBD" account, so the shout
// is authored by the System Admin account (admin_user, falling back to
// any admin, then the Chatgirl bot) but displayed as "FriendsBD" with an
// OFFICIAL badge (Shout.isOfficial). The profile link uses the author's
// real username, so it never points at a non-existent account.
async function officialAuthor() {
  const { User: UserModel } = getModels();
  const byId = await UserModel.findOne({ id: 'admin_user' }).lean().catch(() => null);
  if (byId) return byId;
  const admin = await UserModel.findOne({ role: 'admin' }).lean().catch(() => null);
  if (admin) return admin;
  return UserModel.findOne({ id: 'bot_chatgirl' }).lean().catch(() => null);
}

async function sendNotifications(active, now = Date.now()) {
  const { User: UserModel, Notification: NotifModel } = getModels();
  const author = await officialAuthor();
  const users = await UserModel.find({}).lean().select('id prefs isBanned isBot approvalStatus');
  // All members: skip bots, banned and not-yet-approved accounts, and
  // honour the existing mass-announcement opt-out (same rule as
  // POST /api/announcements/mass).
  const recipients = (users || []).filter((u) => u && u.id
    && !u.isBot && !u.isBanned
    && u.approvalStatus !== 'pending-approval' && u.approvalStatus !== 'rejected'
    && !(u.prefs && u.prefs.massAnnouncements === false));
  const message = wishText(active).slice(0, 1000);
  let created = 0;
  const CHUNK = 100;
  for (let i = 0; i < recipients.length; i += CHUNK) {
    const chunk = recipients.slice(i, i + CHUNK);
    const results = await Promise.all(chunk.map(async (u) => {
      const id = `special_${active.id}_${active.occurrence.start}_${u.id}`;
      // $setOnInsert only: a retry never duplicates the row and never
      // flips an already-read notification back to unread.
      const r = await NotifModel.updateOne(
        { userId: u.id, id },
        {
          $setOnInsert: {
            id,
            userId: u.id,
            senderId: 'system',
            senderName: 'FriendsBD',
            senderAvatar: author?.avatar || '',
            type: 'SYSTEM',
            message,
            timestamp: now,
            isRead: false,
            link: '/',
          },
        },
        { upsert: true }
      );
      return r && r.upsertedCount ? 1 : 0;
    }));
    created += results.reduce((a, b) => a + b, 0);
  }
  return { recipients: recipients.length, created };
}

async function sendShout(active, now = Date.now()) {
  const { Shout: ShoutModel } = getModels();
  const author = await officialAuthor();
  if (!author) throw new Error('No official author account (admin_user/admin/bot_chatgirl) found.');
  const shout = {
    id: `sh_special_${active.id}_${active.occurrence.start}`,
    userId: author.id,
    user: 'FriendsBD',
    username: author.username || author.name || 'admin',
    avatar: author.avatar || '',
    content: wishText(active).slice(0, 2000),
    timestamp: now,
    userReactions: {},
    replies: [],
    isPremium: false,
    isPinned: false,
    isClosed: false,
    status: 'live',
    isOfficial: true,
    specialDayId: active.id,
  };
  // $setOnInsert only: the deterministic id makes a retry a no-op, and an
  // admin edit/delete of the posted shout is never overwritten.
  const r = await ShoutModel.updateOne(
    { id: shout.id },
    { $setOnInsert: shout },
    { upsert: true }
  );
  const created = !!(r && r.upsertedCount);
  if (created && global.__socketEmitter && typeof global.__socketEmitter.emitToRoom === 'function') {
    try { global.__socketEmitter.emitToRoom('shouts', 'shout:updated', shout); } catch (_) {}
  }
  return { shoutId: shout.id, created, authorId: author.id };
}

// ── Runner ─────────────────────────────────────────────────────────────
// Sends due notification/shout for today's active days. Safe to call on
// startup, every 60s, and lazily from the public today endpoint: claims
// make every call after the first a no-op. Never throws.
async function runDueSpecialDays(now = Date.now()) {
  const summary = { date: dhakaDate(now), active: [], sent: [], skipped: [], errors: [] };
  try {
    const { SiteConfig: Cfg } = getModels();
    const cfg = await Cfg.findOne({ id: 'site' }).lean().catch(() => null);
    const actives = activeDays(now, cfg ? cfg.specialDayOverrides : undefined);
    const claims = (cfg && cfg.specialDayClaims) || {};
    summary.active = actives.map((a) => a.id);
    for (const active of actives) {
      for (const channel of ['notification', 'shout']) {
        if (!active.channels[channel]) { summary.skipped.push(`${active.id}:${channel}:off`); continue; }
        const key = claimKey(active.id, active.occurrence.start, channel);
        // Fast path: already done — stay read-only (the lazy GET /today
        // trigger calls this often). The atomic claim below still guards
        // every actual send against races.
        if (claims[key] && claims[key].status === 'done') { summary.skipped.push(`${active.id}:${channel}:done`); continue; }
        let won = false;
        try {
          won = await claimChannel(key, now);
          if (!won) { summary.skipped.push(`${active.id}:${channel}:claimed`); continue; }
          const result = channel === 'notification'
            ? await sendNotifications(active, now)
            : await sendShout(active, now);
          await finishClaim(key, result, now);
          summary.sent.push({ dayId: active.id, channel, ...result });
        } catch (err) {
          if (won) await releaseClaim(key);
          summary.errors.push(`${active.id}:${channel}: ${err.message}`);
          console.warn(`[specialDays] ${active.id} ${channel} failed (will retry):`, err.message);
        }
      }
    }
  } catch (err) {
    summary.errors.push(err.message);
    console.warn('[specialDays] run failed:', err.message);
  }
  return summary;
}

module.exports = {
  SPECIAL_DAYS,
  DAY_BY_ID,
  CLAIM_STALE_MS,
  dhakaDate,
  isValidDateString,
  effectiveDay,
  effectiveDays,
  occurrenceFor,
  nextOccurrence,
  activeDays,
  bannerPayload,
  wishText,
  claimKey,
  claimChannel,
  finishClaim,
  releaseClaim,
  sendNotifications,
  sendShout,
  runDueSpecialDays,
  __setModels,
};
