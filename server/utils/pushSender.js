// Browser push sender — real web-push delivery (2026-12-10).
//
// Replaces the old raw-fetch stub: delivery goes through `web-push` with
// the VAPID pair from env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY — the
// public key is served by GET /api/push/vapid-public-key; the private key
// must NEVER be committed). Subject defaults to mailto:admin@friendsbd
// (VAPID_SUBJECT env overrides).
//
// Rules enforced here, in one place, for every caller:
//  - per-user prefs: pushPrefs.master + pushPrefs.types[type]; every type
//    defaults TRUE except `friend-online` (default FALSE — opt-in). The
//    legacy Settings notifPrefs keys (shoutReaction / shoutReply /
//    shoutMention) still gate the three shout types when no explicit
//    pushPrefs.types entry exists.
//  - quiet hours (pushQuietHours, default enabled 00:00–06:00 Asia/Dhaka):
//    suppresses EVERYTHING, including admin announcements — no bypass.
//  - 410/404 from web-push deletes that subscription (dead endpoint).
//  - missing VAPID env: log once and skip silently — the request path
//    that triggered the push must never crash or slow down because of it.
//  - every send from a request path goes through firePush* (fire-and-
//    forget, all errors caught). Never await a send in a user-facing
//    handler.
//
// Testability: web-push and the two models are injectable via
// __setWebPush / __setModels (used by server-push-harness.cjs, which
// runs with plain node, no MongoDB, no network). The harness exercises
// the REAL send path through these injections.
const PushSubscription = require('../models/PushSubscription');
const User = require('../models/User');
const { xpBadgeForPoints } = require('./xpBadge');

// ── Push types (25) ────────────────────────────────────────────────────
// Key + label. The client implements against exactly these keys.
const PUSH_TYPES = [
  { key: 'shout-reply', label: 'Shout replies' },
  { key: 'shout-reaction', label: 'Shout reactions' },
  { key: 'shout-mention', label: 'Shout mentions' },
  { key: 'shout-milestone', label: 'Shout milestones' },
  { key: 'inbox-message', label: 'Inbox messages' },
  { key: 'friend-request', label: 'Friend requests' },
  { key: 'new-follower', label: 'New followers' },
  { key: 'friend-online', label: 'Friend online' },
  { key: 'quiz-result', label: 'Quiz results' },
  { key: 'live-quiz', label: 'Live quiz starting' },
  { key: 'coin-drop', label: 'Coin drops' },
  { key: 'duel-challenge', label: 'Duel / challenge invites' },
  { key: 'level-up', label: 'New badges' },
  { key: 'streak-reminder', label: 'Daily streak reminders' },
  { key: 'birthday', label: 'Birthdays' },
  { key: 'daily-digest', label: 'Daily digest' },
  { key: 'weekly-summary', label: 'Weekly summary' },
  { key: 'memory', label: 'Memories' },
  { key: 'shop-offer', label: 'Shop offers' },
  { key: 'event-countdown', label: 'Event countdowns' },
  { key: 'poll', label: 'Polls' },
  { key: 'deposit', label: 'Deposit decisions' },
  { key: 'mod-alert', label: 'Moderation alerts' },
  { key: 'maintenance', label: 'Maintenance notices' },
  { key: 'announcement', label: 'Announcements' },
  { key: 'district-conquest', label: 'District Conquest alerts' },
];
const PUSH_TYPE_KEYS = PUSH_TYPES.map((t) => t.key);
const PUSH_TYPE_SET = new Set(PUSH_TYPE_KEYS);

// Legacy Settings notifPrefs key per shout push type.
const LEGACY_PREF_KEY = {
  'shout-reaction': 'shoutReaction',
  'shout-reply': 'shoutReply',
  'shout-mention': 'shoutMention',
};

const DEFAULT_QUIET_HOURS = { enabled: true, start: '00:00', end: '06:00' };
// Two Friends logo (Option B): colour icon + monochrome badge.
const PUSH_ICON = '/icon-192.png';
const PUSH_BADGE = '/badge-96.png';

// Legacy level rule, kept only for internal compatibility exports.
// User-facing progression is the XP badge (utils/xpBadge, 2x from 300).
const XP_PER_LEVEL = 150;
function levelFromPoints(points) {
  return Math.max(1, Math.floor((Number(points) || 0) / XP_PER_LEVEL) + 1);
}

// ── Injectable deps (harness only) ─────────────────────────────────────
let webPushOverride = null;
const modelOverrides = {};
function getWebPush() {
  if (webPushOverride) return webPushOverride;
  try {
    return require('web-push');
  } catch (_) {
    return null;
  }
}
function getModels() {
  return {
    User: modelOverrides.User || User,
    PushSubscription: modelOverrides.PushSubscription || PushSubscription,
  };
}
function __setWebPush(wp) { webPushOverride = wp || null; }
function __setModels(models) {
  if (!models) return;
  if (models.User) modelOverrides.User = models.User;
  if (models.PushSubscription) modelOverrides.PushSubscription = models.PushSubscription;
}

// ── Dhaka wall-clock helpers ───────────────────────────────────────────
function dhakaParts(now = Date.now()) {
  const d = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));
  const pad = (n) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    weekday: d.getDay(), // 0 Sun … 6 Sat
    hhmm: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    minutes: d.getHours() * 60 + d.getMinutes(),
    hour: d.getHours(),
  };
}
function parseHHMM(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

// ── Prefs ──────────────────────────────────────────────────────────────
function defaultTypeValue(type) {
  return type !== 'friend-online'; // friend-online is opt-in only
}

// Full resolved prefs for a user doc: { master, types: {[key]: boolean} }.
// Explicit pushPrefs.types entries win; otherwise the legacy notifPrefs
// key gates the three shout types; otherwise the type default applies.
function resolvePushPrefs(user) {
  const stored = (user && user.pushPrefs) || {};
  const types = {};
  for (const key of PUSH_TYPE_KEYS) {
    if (stored.types && stored.types[key] !== undefined) {
      types[key] = stored.types[key] !== false;
    } else if (LEGACY_PREF_KEY[key] && user && user.notifPrefs && user.notifPrefs[LEGACY_PREF_KEY[key]] === false) {
      types[key] = false;
    } else {
      types[key] = defaultTypeValue(key);
    }
  }
  return { master: stored.master !== false, types };
}

function shouldPushFor(user, type) {
  if (!user) return false;
  if (!PUSH_TYPE_SET.has(type)) return false;
  const prefs = resolvePushPrefs(user);
  if (!prefs.master) return false;
  return prefs.types[type] === true;
}

// Quiet hours for a user doc at `now` (default enabled 00:00–06:00
// Dhaka). Overnight windows (start > end) wrap past midnight.
function isQuietHours(user, now = Date.now()) {
  const qh = (user && user.pushQuietHours) || DEFAULT_QUIET_HOURS;
  if (!qh || qh.enabled === false) return false;
  const start = parseHHMM(qh.start != null ? qh.start : DEFAULT_QUIET_HOURS.start);
  const end = parseHHMM(qh.end != null ? qh.end : DEFAULT_QUIET_HOURS.end);
  if (start == null || end == null) return false;
  const m = dhakaParts(now).minutes;
  if (start <= end) return m >= start && m < end;
  return m >= start || m < end;
}

// ── VAPID ──────────────────────────────────────────────────────────────
let vapidWarned = false;
let vapidConfigured = false;
function vapidDetails() {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return null;
  return { subject: process.env.VAPID_SUBJECT || 'mailto:admin@friendsbd', publicKey: pub, privateKey: priv };
}
function ensureVapid(webPush) {
  if (vapidConfigured) return true;
  const details = vapidDetails();
  if (!details) {
    if (!vapidWarned) {
      vapidWarned = true;
      console.warn('[push] VAPID keys not set (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) — browser push disabled until they are set in Render env.');
    }
    return false;
  }
  try {
    webPush.setVapidDetails(details.subject, details.publicKey, details.privateKey);
    vapidConfigured = true;
    return true;
  } catch (err) {
    if (!vapidWarned) {
      vapidWarned = true;
      console.warn('[push] setVapidDetails failed:', err.message);
    }
    return false;
  }
}

// ── Delivery ───────────────────────────────────────────────────────────
// Deliver one payload to one user's subscriptions (gates already passed
// by the caller). Returns { sent, failed }.
// A 410/404 from web-push means the endpoint is dead — delete it.
async function deliverToUser(user, subs, type, opts) {
  const { PushSubscription: SubModel } = getModels();
  const webPush = getWebPush();
  if (!webPush) return { sent: 0, failed: 0, skipped: 'no-web-push' };
  if (!ensureVapid(webPush)) return { sent: 0, failed: 0, skipped: 'no-vapid' };
  if (!subs || !subs.length) return { sent: 0, failed: 0 };
  const url = opts.url || '/';
  const payload = JSON.stringify({
    title: opts.title || 'FriendsBD',
    body: opts.body || '',
    icon: PUSH_ICON,
    badge: PUSH_BADGE,
    url,
    tag: opts.tag || `friendsbd:${type}`,
    type,
    actions: Array.isArray(opts.actions) ? opts.actions.slice(0, 2) : undefined,
    data: { url, replyUrl: opts.replyUrl || url },
  });
  let sent = 0;
  let failed = 0;
  for (const sub of subs) {
    if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) { failed += 1; continue; }
    try {
      await webPush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
        payload,
        { TTL: 24 * 60 * 60 }
      );
      sent += 1;
    } catch (err) {
      const code = err && (err.statusCode || err.status);
      if (code === 410 || code === 404) {
        // Dead endpoint — drop it so it never retries.
        try { await SubModel.deleteOne({ userId: user.id, endpoint: sub.endpoint }); } catch (_) { /* best-effort */ }
      }
      failed += 1;
    }
  }
  return { sent, failed };
}

// Send a push to one user. Gates: prefs + quiet hours (announcements do
// NOT bypass quiet hours). Never throws — returns a result object.
async function sendPushToUser(userId, type, opts = {}) {
  try {
    if (!userId || !PUSH_TYPE_SET.has(type)) return { sent: 0, failed: 0, skipped: 'unknown-type' };
    const { User: UserModel, PushSubscription: SubModel } = getModels();
    const user = await UserModel.findOne({ id: userId }).lean();
    if (!user) return { sent: 0, failed: 0, skipped: 'no-user' };
    if (!shouldPushFor(user, type)) return { sent: 0, failed: 0, skipped: 'muted' };
    if (isQuietHours(user)) return { sent: 0, failed: 0, skipped: 'quiet-hours' };
    const subs = await SubModel.find({ userId }).lean();
    if (!subs.length) return { sent: 0, failed: 0, skipped: 'no-subscription' };
    return deliverToUser(user, subs, type, opts);
  } catch (err) {
    console.warn('[push] sendPushToUser failed:', err.message);
    return { sent: 0, failed: 0, skipped: 'error' };
  }
}

// Send the same push to many users (deduped). Never throws.
async function sendPushToUsers(userIds, type, opts = {}) {
  const ids = Array.from(new Set((userIds || []).filter(Boolean)));
  let sent = 0;
  let failed = 0;
  for (const id of ids) {
    const r = await sendPushToUser(id, type, opts).catch(() => ({ sent: 0, failed: 0 }));
    sent += r.sent || 0;
    failed += r.failed || 0;
  }
  return { sent, failed, recipients: ids.length };
}

// Send to EVERY subscribed user (announcements, maintenance, coin drops,
// scheduled digests). Per-user prefs + quiet hours still apply.
async function sendPushToAllUsers(type, opts = {}) {
  try {
    const { PushSubscription: SubModel } = getModels();
    const subs = await SubModel.find({}).lean();
    const userIds = Array.from(new Set((subs || []).map((s) => s && s.userId).filter(Boolean)));
    return sendPushToUsers(userIds, type, opts);
  } catch (err) {
    console.warn('[push] sendPushToAllUsers failed:', err.message);
    return { sent: 0, failed: 0, recipients: 0 };
  }
}

// Test push (POST /api/push/test): the caller asked for it, so prefs and
// quiet hours are bypassed — it only proves the subscription works.
async function sendTestPush(userId) {
  try {
    const { User: UserModel, PushSubscription: SubModel } = getModels();
    const user = await UserModel.findOne({ id: userId }).lean();
    if (!user) return { sent: 0, failed: 0 };
    const subs = await SubModel.find({ userId }).lean();
    if (!subs.length) return { sent: 0, failed: 0 };
    return deliverToUser(user, subs, 'announcement', {
      title: '💙 FriendsBD notifications are on!',
      body: 'This is a test — coin drops, new messages and mentions will reach you right here.',
      url: '/',
      tag: 'friendsbd:test',
    });
  } catch (err) {
    console.warn('[push] sendTestPush failed:', err.message);
    return { sent: 0, failed: 0 };
  }
}

// ── Fire-and-forget wrappers (use these from request paths) ────────────
function firePush(userId, type, opts) {
  sendPushToUser(userId, type, opts).catch(() => {});
}
function firePushToUsers(userIds, type, opts) {
  sendPushToUsers(userIds, type, opts).catch(() => {});
}
function firePushToAll(type, opts) {
  sendPushToAllUsers(type, opts).catch(() => {});
}

// ── Badge-up ───────────────────────────────────────────────────────────
// Call with the user's points before/after a credit. Fires a badge-up
// push ONLY on crossing into a new XP badge (2x thresholds from 300),
// once per badge — lastPushBadge is the watermark. Never throws.
// (Function/type key names keep 'level-up' for compatibility.)
async function maybeNotifyLevelUp(userId, beforePoints, afterPoints) {
  try {
    const { User: UserModel } = getModels();
    const beforeBadge = xpBadgeForPoints(beforePoints);
    const afterBadge = xpBadgeForPoints(afterPoints);
    const user = await UserModel.findOne({ id: userId }).lean();
    if (!user) return { fired: false };
    const last = Number.isFinite(Number(user.lastPushBadge)) ? Number(user.lastPushBadge) : -1;
    const newLast = Math.max(last, afterBadge.index);
    if (newLast !== last) {
      await UserModel.findOneAndUpdate({ id: userId }, { $set: { lastPushBadge: newLast } }).catch(() => {});
    }
    if (afterBadge.index > beforeBadge.index && afterBadge.index > last) {
      firePush(userId, 'level-up', {
        title: `🎉 New badge: ${afterBadge.name}!`,
        body: `${user.name || user.username || 'You'} earned the ${afterBadge.name} badge. Keep going!`,
        url: '/profile',
        tag: `friendsbd:badge-up:${afterBadge.index}`,
      });
      return { fired: true, badge: afterBadge.name, badgeIndex: afterBadge.index };
    }
    return { fired: false };
  } catch (err) {
    console.warn('[push] maybeNotifyLevelUp failed:', err.message);
    return { fired: false };
  }
}

// ── Friend-online ──────────────────────────────────────────────────────
// Notify the actor's followers that they came online. Called on the
// offline → online transition (socket connect + REST heartbeat). The
// friend-online type defaults OFF, so only followers who opted in get
// it. Ghost-mode actors never trigger it. Never throws.
async function notifyFollowersOnline(userId) {
  try {
    const { User: UserModel } = getModels();
    const actor = await UserModel.findOne({ id: userId }).lean();
    if (!actor || actor.ghostMode) return { notified: 0 };
    const followers = Array.from(new Set(actor.followers || [])).filter((f) => f && f !== userId);
    if (!followers.length) return { notified: 0 };
    const name = actor.name || actor.username || 'A friend';
    const r = await sendPushToUsers(followers, 'friend-online', {
      title: `${name} is online`,
      body: `${name} just came online on FriendsBD.`,
      url: '/members',
      tag: `friendsbd:online:${userId}`,
    });
    return { notified: r.sent };
  } catch (err) {
    console.warn('[push] notifyFollowersOnline failed:', err.message);
    return { notified: 0 };
  }
}

// ── Mod alert (staff only) ─────────────────────────────────────────────
// A new mod-queue item / report / appeal was filed — push admins +
// moderators. Never throws.
async function sendModAlert({ title, body, url }) {
  try {
    const { User: UserModel } = getModels();
    const staff = await UserModel.find({ role: { $in: ['admin', 'moderator'] } }).lean();
    const ids = (staff || []).map((u) => u.id).filter(Boolean);
    if (!ids.length) return { sent: 0, failed: 0, recipients: 0 };
    const r = await sendPushToUsers(ids, 'mod-alert', {
      title: title || 'Moderation alert',
      body: body || 'A new item needs review.',
      url: url || '/mod-queue',
      tag: 'friendsbd:mod-alert',
    });
    return { ...r, recipients: ids.length };
  } catch (err) {
    console.warn('[push] sendModAlert failed:', err.message);
    return { sent: 0, failed: 0, recipients: 0 };
  }
}

// ── Trigger-only helpers ───────────────────────────────────────────────
// These types have NO server-side creation flow today, so there is
// nothing to wire them into — the helpers exist so the flow can call
// them the moment it exists. Calling them now would send a push for an
// event that never happened, so no route or scheduler calls them yet.
//
// friend-request: friend requests are created client-side only
// (pages/Requests.tsx / UserProfile follow); there is no server
// friend-request endpoint. Call from the server flow when one exists.
// shop-offer: the shop has a fixed catalog (routes/shop.js) and no
// discount/offer system — only the fixed 10% Elite discount. Call
// sendShopOfferPush(offer) from wherever a discount is set.
// poll: no poll system exists anywhere server-side (no Poll model, no
// room-poll routes). Call sendPollPush(poll) from a poll flow if one
// is ever built.
function sendFriendRequestPush(targetUserId, fromName) {
  firePush(targetUserId, 'friend-request', {
    title: '🤝 New friend request',
    body: `${fromName || 'Someone'} wants to be your friend on FriendsBD. Tap to respond.`,
    url: '/requests',
    tag: 'friendsbd:friend-request',
  });
}
function sendShopOfferPush(offer) {
  if (!offer || !offer.title) return;
  firePushToAll('shop-offer', {
    title: offer.title,
    body: offer.body || 'A new shop offer is live.',
    url: offer.url || '/shop',
    tag: `friendsbd:shop-offer:${offer.id || 'offer'}`,
  });
}
function sendPollPush(poll, audienceUserIds) {
  if (!poll || !poll.title) return;
  const opts = {
    title: poll.title,
    body: poll.body || 'A new poll is open — cast your vote.',
    url: poll.url || '/',
    tag: `friendsbd:poll:${poll.id || 'poll'}`,
  };
  if (Array.isArray(audienceUserIds) && audienceUserIds.length) firePushToUsers(audienceUserIds, 'poll', opts);
  else firePushToAll('poll', opts);
}

module.exports = {
  PUSH_TYPES,
  PUSH_TYPE_KEYS,
  DEFAULT_QUIET_HOURS,
  XP_PER_LEVEL,
  levelFromPoints,
  dhakaParts,
  parseHHMM,
  resolvePushPrefs,
  shouldPushFor,
  isQuietHours,
  sendPushToUser,
  sendPushToUsers,
  sendPushToAllUsers,
  sendTestPush,
  firePush,
  firePushToUsers,
  firePushToAll,
  maybeNotifyLevelUp,
  notifyFollowersOnline,
  sendModAlert,
  sendFriendRequestPush,
  sendShopOfferPush,
  sendPollPush,
  __setWebPush,
  __setModels,
};
