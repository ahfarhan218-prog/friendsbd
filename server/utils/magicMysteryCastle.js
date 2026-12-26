// ── Magic Mystery Castle (MMC) core logic (2026-12-23) ─────────────────
// Daily game, Asia/Dhaka, server-authoritative timers:
//   open 10:00, ticket buy until 19:29, close 20:00.
//   buy ticket → wait 15m → reveal hidden target (1 of 36) → progress
//   (AP / shout / online deltas counted ONLY after the reveal) →
//   board bus at 100% → wait 15m → generate key (sent to a random
//   ONLINE member, never to the player) → player asks the holder for
//   the 6-digit key → unlock → random reward + helper bonus.
// Auto RP here is the user's explicit exception to the manual-RP rule
// for this game's reward pool (spec decision 2026-12-23).
//
// Every state transition in routes/mmc.js is a CAS on (status, version)
// so concurrent taps / retries can never double-apply, double-charge
// the resend fee, or double-pay a reward.
const crypto = require('crypto');
const User = require('../models/User');
const MmcSession = require('../models/MmcSession');
const MmcKeyLog = require('../models/MmcKeyLog');
const Notification = require('../models/Notification');
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const WalletTransaction = require('../models/WalletTransaction');
const Activity = require('../models/Activity');
const { ApTransaction } = require('../models/ApTransaction');
const { recordRpHistory } = require('./rpHistory');
const { isOnlineNow, socketOnlineIds, isBotAccount } = require('./presence');

const SOURCE = 'Magic Mystery Castle';
const RESEND_COST_PLUSSES = 20;
const WAIT_MS = 15 * 60 * 1000;
const UNLOCK_MAX_ATTEMPTS = 5;
const UNLOCK_LOCK_MS = 5 * 60 * 1000;
const ONLINE_GAP_MAX_MS = 5 * 60 * 1000; // longer gap = was offline
const ONLINE_DELTA_CAP_MIN = 2; // max minutes one heartbeat can credit
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000; // Asia/Dhaka = UTC+6, no DST
const CHATGIRL_ID = 'bot_chatgirl';
const CHATGIRL_NAME = 'Chatgirl';
const { CHATGIRL_AVATAR } = require('./chatgirlAvatar');
const { buildInboxArrival, emitInboxArrival } = require('./inboxArrival');

const STATUSES = ['WAITING_FOR_TICKET', 'TICKET_WAITING_15M', 'TARGET_ACTIVE', 'ON_BUS_15M', 'WAITING_FOR_KEY', 'COMPLETED', 'EXPIRED'];
const INCOMPLETE_STATUSES = ['WAITING_FOR_TICKET', 'TICKET_WAITING_15M', 'TARGET_ACTIVE', 'ON_BUS_15M', 'WAITING_FOR_KEY'];

// ── Targets T01–T36 (exact spec list) ───────────────────────────────────
// requirements: { ap, shout, onlineMin } — 0 means not required.
function target(id, difficulty, ap, shout, onlineMin) {
  return { id, difficulty, requirements: { ap, shout, onlineMin } };
}
const TARGETS = [
  // AP only (7)
  target('T01', 'Easy', 10, 0, 0), target('T02', 'Easy', 15, 0, 0),
  target('T03', 'Medium', 20, 0, 0), target('T04', 'Medium', 25, 0, 0),
  target('T05', 'Hard', 30, 0, 0), target('T06', 'Hard', 40, 0, 0),
  target('T07', 'Expert', 50, 0, 0),
  // Shout only (7)
  target('T08', 'Easy', 0, 10, 0), target('T09', 'Easy', 0, 15, 0),
  target('T10', 'Medium', 0, 20, 0), target('T11', 'Medium', 0, 25, 0),
  target('T12', 'Hard', 0, 30, 0), target('T13', 'Hard', 0, 40, 0),
  target('T14', 'Expert', 0, 50, 0),
  // Online only (7): 30m / 45m / 1h / 1.5h / 2h / 2.5h / 3h
  target('T15', 'Easy', 0, 0, 30), target('T16', 'Easy', 0, 0, 45),
  target('T17', 'Medium', 0, 0, 60), target('T18', 'Medium', 0, 0, 90),
  target('T19', 'Hard', 0, 0, 120), target('T20', 'Hard', 0, 0, 150),
  target('T21', 'Expert', 0, 0, 180),
  // AP + Shout (3)
  target('T22', 'Medium', 10, 10, 0), target('T23', 'Hard', 15, 15, 0),
  target('T24', 'Expert', 20, 25, 0),
  // AP + Online (3)
  target('T25', 'Medium', 15, 0, 60), target('T26', 'Hard', 25, 0, 90),
  target('T27', 'Expert', 35, 0, 120),
  // Shout + Online (3)
  target('T28', 'Medium', 0, 15, 60), target('T29', 'Hard', 0, 20, 90),
  target('T30', 'Expert', 0, 30, 120),
  // Triple (5)
  target('T31', 'Medium', 10, 10, 45), target('T32', 'Hard', 15, 15, 60),
  target('T33', 'Hard', 20, 20, 90), target('T34', 'Expert', 25, 30, 120),
  target('T35', 'Expert', 35, 35, 150),
  // Micro (1)
  target('T36', 'Easy', 5, 5, 30),
];
const TARGET_BY_ID = Object.fromEntries(TARGETS.map((t) => [t.id, t]));

// ── Rewards (random 1 of 4; helper = the key holder) ────────────────────
function bundle(type, fields, label) {
  return {
    type,
    goldenCoins: fields.goldenCoins || 0,
    silverPoints: fields.silverPoints || 0,
    goldenBalls: fields.goldenBalls || 0,
    rp: fields.rp || 0,
    ap: fields.ap || 0,
    label,
  };
}
const REWARDS = [
  {
    reward: bundle('GOLDEN_COINS', { goldenCoins: 2, ap: 20 }, '2 Golden Coins + 20 AP'),
    helperBonus: bundle('GOLDEN_COINS', { goldenCoins: 1, ap: 10 }, '1 Golden Coin + 10 AP'),
  },
  {
    reward: bundle('SILVER', { silverPoints: 3, ap: 20 }, '3 Silver Coins + 20 AP'),
    helperBonus: bundle('SILVER', { silverPoints: 2, ap: 10 }, '2 Silver Coins + 10 AP'),
  },
  {
    reward: bundle('GOLDEN_BALL', { goldenBalls: 1, ap: 20 }, '1 Golden Ball + 20 AP'),
    helperBonus: bundle('AP', { ap: 10 }, '10 AP'),
  },
  {
    reward: bundle('RP', { rp: 2, ap: 20 }, '2 RP + 20 AP'),
    helperBonus: bundle('RP', { rp: 1, ap: 10 }, '1 RP + 10 AP'),
  },
];

// ── Dhaka clock ──────────────────────────────────────────────────────────
// Pure offset math (UTC+6, no DST) so timers are identical on any host TZ.
function dhakaDateString(now = Date.now()) {
  return new Date(now + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}
function dayStartMs(gameDate) {
  const [y, m, d] = String(gameDate).split('-').map(Number);
  return Date.UTC(y, m - 1, d) - DHAKA_OFFSET_MS; // 00:00 Dhaka as epoch ms
}
function gameWindow(now = Date.now()) {
  const gameDate = dhakaDateString(now);
  const start = dayStartMs(gameDate);
  const opensAt = start + 10 * 60 * 60 * 1000; // 10:00 Dhaka
  const closesAt = start + 20 * 60 * 60 * 1000; // 20:00 Dhaka
  const ticketClosesAt = start + (19 * 60 + 30) * 60 * 1000; // buy < 19:30 (i.e. until 19:29)
  return {
    gameDate, opensAt, closesAt, ticketClosesAt,
    open: now >= opensAt && now < closesAt,
    canBuyTicket: now >= opensAt && now < ticketClosesAt,
  };
}
function closesAtFor(gameDate) {
  return dayStartMs(gameDate) + 20 * 60 * 60 * 1000;
}

// Warning text for the status payload (null when nothing to warn about).
function warningFor(now, session) {
  const w = gameWindow(now);
  const status = session ? session.status : 'WAITING_FOR_TICKET';
  if (status === 'COMPLETED' || status === 'EXPIRED') return null;
  if (now < w.opensAt) return 'Magic Mystery Castle opens at 10:00 AM (Dhaka time).';
  if (now >= w.closesAt) return 'Magic Mystery Castle is closed for today. It opens again tomorrow at 10:00 AM.';
  const minsLeft = Math.floor((w.closesAt - now) / 60000);
  if (status === 'ON_BUS_15M' && session.busReadyAt && session.busReadyAt >= w.closesAt) {
    return 'Warning: your bus arrives after the castle closes at 8:00 PM, so this run may expire.';
  }
  if (status === 'WAITING_FOR_TICKET' && now >= w.ticketClosesAt) {
    return 'Ticket sales are closed for today (last ticket 7:29 PM). Come back tomorrow at 10:00 AM.';
  }
  if (minsLeft < 30) {
    return `Warning: only ${minsLeft} minute${minsLeft === 1 ? '' : 's'} left before the castle closes at 8:00 PM.`;
  }
  if (status === 'WAITING_FOR_TICKET' && minsLeft < 60) {
    return `Warning: only ${minsLeft} minutes left today. The ticket wait and bus ride need at least 30 minutes, plus your target time.`;
  }
  if (status === 'TICKET_WAITING_15M' && minsLeft < 45) {
    return `Warning: only ${minsLeft} minutes left today, and the bus ride still needs 15 minutes after your target.`;
  }
  return null;
}

// ── Progress math ────────────────────────────────────────────────────────
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
function overallPercent(targetDef, progress) {
  if (!targetDef) return 0;
  const req = targetDef.requirements;
  const parts = [];
  if (req.ap > 0) parts.push(Math.min(1, (Number(progress.ap) || 0) / req.ap));
  if (req.shout > 0) parts.push(Math.min(1, (Number(progress.shout) || 0) / req.shout));
  if (req.onlineMin > 0) parts.push(Math.min(1, (Number(progress.onlineMin) || 0) / req.onlineMin));
  if (!parts.length) return 100;
  const pct = (parts.reduce((a, b) => a + b, 0) / parts.length) * 100;
  return pct >= 100 ? 100 : Math.floor(pct * 10) / 10; // never show 100 early
}
function isTargetComplete(targetDef, progress) {
  if (!targetDef) return false;
  const req = targetDef.requirements;
  return (Number(progress.ap) || 0) >= req.ap
    && (Number(progress.shout) || 0) >= req.shout
    && (Number(progress.onlineMin) || 0) >= req.onlineMin;
}
// Minutes one heartbeat may credit: the real gap, capped; a gap over
// 5 minutes means the member was away, so it credits nothing.
function onlineDeltaMinutes(lastAt, now) {
  if (!lastAt || !Number.isFinite(lastAt)) return 0;
  const gap = now - lastAt;
  if (gap <= 0 || gap > ONLINE_GAP_MAX_MS) return 0;
  return Math.min(gap / 60000, ONLINE_DELTA_CAP_MIN);
}

// ── Random picks + key ───────────────────────────────────────────────────
function pickTarget(randInt = crypto.randomInt) {
  return TARGETS[randInt(TARGETS.length)];
}
function pickReward(randInt = crypto.randomInt) {
  const picked = REWARDS[randInt(REWARDS.length)];
  return { reward: { ...picked.reward }, helperBonus: { ...picked.helperBonus } };
}
function generateKey(randInt = crypto.randomInt) {
  return String(randInt(1000000)).padStart(6, '0');
}
function hashKey(sessionId, key) {
  return crypto.createHash('sha256').update(`${sessionId}:${key}`).digest('hex');
}
function verifyKey(sessionId, key, storedHash) {
  if (!storedHash || typeof key !== 'string' || !/^\d{6}$/.test(key)) return false;
  const a = Buffer.from(hashKey(sessionId, key));
  const b = Buffer.from(String(storedHash));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Holder choice (pure). Candidates are lean user docs already filtered
// to online, non-bot, non-banned, not the player.
//   initial: random, preferring a different IP/device than the player.
//   resend:  the most recently active, preferring to exclude the
//            previous holder and same IP/device.
function sameNetwork(candidate, player) {
  if (!player) return false;
  if (player.lastLoginIp && candidate.lastLoginIp && candidate.lastLoginIp === player.lastLoginIp) return true;
  const mine = new Set(player.deviceFingerprints || []);
  return (candidate.deviceFingerprints || []).some((d) => mine.has(d));
}
function selectHolder(candidates, player, { mode = 'initial', previousHolderId = null, randInt = crypto.randomInt } = {}) {
  const pool = (candidates || []).filter((c) => c && c.id && (!player || c.id !== player.id) && !isBotAccount(c) && !c.isBanned);
  if (!pool.length) return null;
  if (mode === 'resend') {
    const byRecent = [...pool].sort((a, b) => (Number(b.lastActiveTime) || 0) - (Number(a.lastActiveTime) || 0));
    const tiers = [
      byRecent.filter((c) => c.id !== previousHolderId && !sameNetwork(c, player)),
      byRecent.filter((c) => c.id !== previousHolderId),
      byRecent.filter((c) => !sameNetwork(c, player)),
      byRecent,
    ];
    for (const tier of tiers) if (tier.length) return tier[0];
    return null;
  }
  const different = pool.filter((c) => !sameNetwork(c, player));
  const from = different.length ? different : pool;
  return from[randInt(from.length)];
}

// Online candidates for key holding: strict Online presence (<5m
// since last interaction; Idle 5–30m does not count), minus player.
async function onlineCandidates(playerId, now = Date.now()) {
  const socketIds = socketOnlineIds();
  const query = {
    id: { $ne: playerId },
    isBot: { $ne: true },
    isBanned: { $ne: true },
    $or: [
      { lastInteractionAt: { $gte: now - 5 * 60 * 1000 } },
      { lastInteractionAt: { $exists: false }, lastActiveTime: { $gte: now - 5 * 60 * 1000 } },
      ...(socketIds.size ? [{ id: { $in: [...socketIds] } }] : []),
    ],
  };
  const users = await User.find(query)
    .select('id name username avatar isOnline isBot isBanned lastActiveTime lastInteractionAt lastLoginIp deviceFingerprints')
    .lean();
  return users.filter((u) => u.id !== playerId && isOnlineNow(u, socketIds, now));
}

// ── Public serialisation (the frontend contract) ─────────────────────────
// NEVER includes the target before reveal, and never the key/hash.
function publicSession(session, holderUser = null) {
  if (!session) {
    return {
      status: 'WAITING_FOR_TICKET',
      ticketBoughtAt: null, ticketReadyAt: null,
      target: null,
      progress: { ap: 0, shout: 0, onlineMin: 0 },
      overallPercent: 0,
      targetRevealedAt: null, busBoardedAt: null, busReadyAt: null,
      keyHolder: null, resendCount: 0,
      reward: null, helperBonus: null, completedAt: null,
      unlockLockedUntil: null,
    };
  }
  const revealed = !!session.targetRevealedAt;
  const targetDef = revealed ? (TARGET_BY_ID[session.targetId] || null) : null;
  const progress = {
    ap: round2(session.progress?.ap),
    shout: Math.max(0, Math.floor(Number(session.progress?.shout) || 0)),
    onlineMin: round2(session.progress?.onlineMin),
  };
  const showHolder = session.keyHolderId
    && (session.status === 'WAITING_FOR_KEY' || session.status === 'COMPLETED');
  return {
    status: session.status,
    ticketBoughtAt: session.ticketBoughtAt || null,
    ticketReadyAt: session.ticketReadyAt || null,
    target: targetDef
      ? { id: targetDef.id, difficulty: targetDef.difficulty, requirements: { ...targetDef.requirements } }
      : null,
    progress,
    overallPercent: targetDef ? overallPercent(targetDef, progress) : 0,
    targetRevealedAt: session.targetRevealedAt || null,
    busBoardedAt: session.busBoardedAt || null,
    busReadyAt: session.busReadyAt || null,
    keyHolder: showHolder ? {
      id: session.keyHolderId,
      name: holderUser?.name || session.keyHolderName || '',
      username: holderUser?.username || session.keyHolderUsername || '',
      avatar: holderUser?.avatar || session.keyHolderAvatar || '',
    } : null,
    resendCount: session.resendCount || 0,
    reward: session.status === 'COMPLETED' ? (session.reward || null) : null,
    helperBonus: session.status === 'COMPLETED' ? (session.helperBonus || null) : null,
    completedAt: session.completedAt || null,
    unlockLockedUntil: session.unlockLockedUntil && session.unlockLockedUntil > Date.now()
      ? session.unlockLockedUntil : null,
  };
}

function balancesOf(user) {
  if (!user) return null;
  return {
    ap: round2(user.ap),
    plusses: user.plusses || 0,
    goldenCoins: user.goldenCoins || 0,
    silverPoints: user.silverPoints || 0,
    goldenBalls: user.goldenBalls || 0,
    reputation_points: user.reputation_points || 0,
    total_rp: user.total_rp || 0,
  };
}

// ── Expiry (lazy + interval) ─────────────────────────────────────────────
async function expireSession(session, now = Date.now()) {
  const updated = await MmcSession.findOneAndUpdate(
    { _id: session._id, status: { $in: INCOMPLETE_STATUSES }, version: session.version },
    { $set: { status: 'EXPIRED', expiredAt: now, updatedAt: now }, $inc: { version: 1 } },
    { new: true }
  ).lean();
  if (updated && session.status === 'WAITING_FOR_KEY' && session.keyHolderId) {
    await MmcKeyLog.create({
      sessionId: String(session._id), userId: session.userId,
      holderId: session.keyHolderId, type: 'INVALIDATED',
      resendCount: session.resendCount || 0, createdAt: now,
    }).catch(() => {});
  }
  return updated;
}
// Expire every incomplete session whose game day has closed. Safe to
// run on an interval and lazily from the routes.
async function expireMmcSessions(now = Date.now()) {
  const today = dhakaDateString(now);
  const filter = now >= closesAtFor(today)
    ? { status: { $in: INCOMPLETE_STATUSES }, gameDate: { $lte: today } }
    : { status: { $in: INCOMPLETE_STATUSES }, gameDate: { $lt: today } };
  const stale = await MmcSession.find(filter).limit(500).lean();
  let expired = 0;
  for (const session of stale) {
    if (await expireSession(session, now)) expired += 1;
  }
  return expired;
}
// Lazy expiry for one player's session (today's or an older leftover).
async function expireIfClosed(session, now = Date.now()) {
  if (!session || !INCOMPLETE_STATUSES.includes(session.status)) return session;
  if (now < closesAtFor(session.gameDate)) return session;
  return (await expireSession(session, now)) || session;
}

// ── Progress hooks ───────────────────────────────────────────────────────
// All hooks are best-effort (never throw into the AP/shout/heartbeat
// path), only count while TARGET_ACTIVE on today's game date, and only
// for deltas after the reveal (the status itself guarantees that).
function hookWindowOpen(now) {
  const w = gameWindow(now);
  return now >= w.opensAt && now < w.closesAt ? w : null;
}
async function recordMmcApDelta(userId, delta, now = Date.now()) {
  try {
    const amount = Number(delta);
    if (!userId || !Number.isFinite(amount) || amount === 0) return;
    const w = hookWindowOpen(now);
    if (!w) return;
    await MmcSession.updateOne(
      { userId, gameDate: w.gameDate, status: 'TARGET_ACTIVE' },
      [{
        $set: {
          'progress.ap': { $max: [{ $round: [{ $add: [{ $ifNull: ['$progress.ap', 0] }, amount] }, 2] }, 0] },
          updatedAt: now,
        },
      }]
    );
  } catch (err) {
    console.warn('[mmc] AP progress hook failed (non-fatal):', err.message);
  }
}
async function recordMmcShoutCreated(userId, shoutId, now = Date.now()) {
  try {
    if (!userId || !shoutId) return;
    const w = hookWindowOpen(now);
    if (!w) return;
    // Count each shout once: the $ne guard makes a replayed create a no-op.
    await MmcSession.updateOne(
      { userId, gameDate: w.gameDate, status: 'TARGET_ACTIVE', progressShoutIds: { $ne: shoutId } },
      { $inc: { 'progress.shout': 1 }, $addToSet: { progressShoutIds: shoutId }, $set: { updatedAt: now } }
    );
  } catch (err) {
    console.warn('[mmc] shout progress hook failed (non-fatal):', err.message);
  }
}
async function recordMmcShoutDeleted(userId, shoutId, now = Date.now()) {
  try {
    if (!userId || !shoutId) return;
    const w = hookWindowOpen(now);
    if (!w) return;
    // Only a shout that actually counted can decrement progress.
    await MmcSession.updateOne(
      { userId, gameDate: w.gameDate, status: 'TARGET_ACTIVE', progressShoutIds: shoutId },
      [{
        $set: {
          'progress.shout': { $max: [{ $subtract: [{ $ifNull: ['$progress.shout', 0] }, 1] }, 0] },
          progressShoutIds: { $filter: { input: { $ifNull: ['$progressShoutIds', []] }, cond: { $ne: ['$$this', shoutId] } } },
          updatedAt: now,
        },
      }]
    );
  } catch (err) {
    console.warn('[mmc] shout-delete progress hook failed (non-fatal):', err.message);
  }
}
async function recordMmcOnlineHeartbeat(userId, now = Date.now()) {
  try {
    if (!userId) return;
    const w = hookWindowOpen(now);
    if (!w) return;
    const session = await MmcSession.findOne(
      { userId, gameDate: w.gameDate, status: 'TARGET_ACTIVE' }
    ).select('lastOnlineHeartbeatAt').lean();
    if (!session) return;
    const deltaMin = onlineDeltaMinutes(session.lastOnlineHeartbeatAt, now);
    // CAS on the previous heartbeat stamp: concurrent heartbeats credit
    // the gap exactly once; the loser re-reads a fresh stamp next time.
    await MmcSession.updateOne(
      { _id: session._id, status: 'TARGET_ACTIVE', lastOnlineHeartbeatAt: session.lastOnlineHeartbeatAt ?? null },
      [{
        $set: {
          'progress.onlineMin': { $round: [{ $add: [{ $ifNull: ['$progress.onlineMin', 0] }, deltaMin] }, 2] },
          lastOnlineHeartbeatAt: now,
          updatedAt: now,
        },
      }]
    );
  } catch (err) {
    console.warn('[mmc] online progress hook failed (non-fatal):', err.message);
  }
}

// ── Holder / reward messaging (Chatgirl inbox + notification) ────────────
// With a dedupeKey the message/notification ids are deterministic and
// written $setOnInsert, so a retry (status poll after a failed send)
// can never duplicate the inbox message, the notification, or the
// unread counter. Without one (key delivery) ids stay unique per send.
async function sendChatgirlMessage(userId, text, now = Date.now(), { dedupeKey = null, type = 'GAME_ALERT' } = {}) {
  const rand = crypto.randomBytes(4).toString('hex');
  const convId = `pm_${[CHATGIRL_ID, userId].sort().join('_')}`;
  const messageId = dedupeKey ? `M_mmc_${dedupeKey}` : `M_mmc_${now}_${rand}`;
  const notificationId = dedupeKey ? `sys_mmc_${dedupeKey}` : `sys_mmc_${now}_${rand}`;
  if (dedupeKey) {
    const existing = await Message.exists({ convId, id: messageId });
    if (existing) return { convId, messageId, notificationId, deduped: true };
  }
  await Conversation.findOneAndUpdate(
    { id: convId },
    {
      $setOnInsert: { id: convId, participantIds: [CHATGIRL_ID, userId], isGroup: false },
      $set: { lastMessage: text.slice(0, 200), lastTimestamp: now, lastSenderId: CHATGIRL_ID },
      $inc: { [`unread_${userId}`]: 1 },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await Message.findOneAndUpdate(
    { convId, id: messageId },
    {
      $setOnInsert: {
        id: messageId, convId, senderId: CHATGIRL_ID, senderName: CHATGIRL_NAME,
        senderAvatar: CHATGIRL_AVATAR, text, timestamp: now, isRead: false,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await Notification.findOneAndUpdate(
    { userId, id: notificationId },
    {
      $setOnInsert: {
        id: notificationId, userId, senderId: CHATGIRL_ID, senderName: CHATGIRL_NAME,
        senderAvatar: CHATGIRL_AVATAR, type, message: text,
        timestamp: now, isRead: false, link: `/inbox?userId=${CHATGIRL_ID}`, convId,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  emitInboxArrival(userId, buildInboxArrival({
    messageId,
    senderId: CHATGIRL_ID,
    senderName: CHATGIRL_NAME,
    senderAvatar: CHATGIRL_AVATAR,
    convId,
    timestamp: now,
    text,
    systemKind: 'chatgirl',
  }));
  return { convId, messageId, notificationId };
}

// ── Reward message texts (winner + helper + Recent Activity) ────────────
// Public-safe display name only (name, else @username).
function displayName(user, fallback = 'A member') {
  if (!user) return fallback;
  return user.name || (user.username ? `@${user.username}` : fallback);
}
// Separate winner/helper texts; each goes to that user as both the
// Chatgirl inbox message and notification. No balance shown.
function winnerNotificationText({ reward, helper }) {
  const rewardLabel = reward?.label || 'a reward';
  return `🏰 Magic Mystery Castle: Castle unlocked! You won ${rewardLabel}. `
    + `${displayName(helper, 'The key holder')} helped you with the Castle Key and earned a helper bonus.`;
}
function helperNotificationText({ helperBonus, player }) {
  const bonusLabel = helperBonus?.label || 'a bonus';
  return `🏰 Magic Mystery Castle: ${displayName(player)} unlocked the castle with your key. `
    + `You earned a helper bonus: ${bonusLabel}. Thank you for helping!`;
}
// Recent Activity feed renders "<username> <msg>", so msg carries the
// rest of the sentence: "X helped Y with the Castle Key …".
function winnerShoutText({ player, helper }) {
  return `🏆 Winner: ${displayName(player)} won the Magic Mystery Castle reward! ${displayName(helper, 'The key holder')} helped with the Castle Key.`;
}
function activityMessageText({ player }) {
  return `helped ${displayName(player)} with the Castle Key in Magic Mystery Castle 🏰🔑`;
}

// The ONLY place the plaintext key leaves the server: to the holder.
async function notifyKeyHolder({ holder, player, key, resend = false, now = Date.now() }) {
  const playerLabel = player.username ? `@${player.username}` : (player.name || 'A member');
  const text = `Magic Mystery Castle: you are holding the castle key for ${playerLabel}. `
    + `The key is ${key}. ${playerLabel} will ask you for it — share it with them to earn a helper bonus. `
    + 'Do not share it with anyone else.';
  return sendChatgirlMessage(holder.id, text, now);
}

// ── Reward crediting ─────────────────────────────────────────────────────
const WALLET_CURRENCY = {
  goldenCoins: 'goldenCoins', silverPoints: 'silverPoints',
  goldenBalls: 'goldenBalls', rp: 'reputation_points', ap: 'ap',
};
async function creditBundle(userId, bundleFields, session, kind, now = Date.now()) {
  const inc = {};
  if (bundleFields.goldenCoins) inc.goldenCoins = bundleFields.goldenCoins;
  if (bundleFields.silverPoints) inc.silverPoints = bundleFields.silverPoints;
  if (bundleFields.goldenBalls) inc.goldenBalls = bundleFields.goldenBalls;
  if (bundleFields.rp) { inc.reputation_points = bundleFields.rp; inc.total_rp = bundleFields.rp; }
  const ap = Number(bundleFields.ap) || 0;
  const roundField = (field, delta) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, delta] }, 2] });
  const setStage = {};
  for (const [field, delta] of Object.entries(inc)) setStage[field] = roundField(field, delta);
  if (ap) {
    // Canonical AP fields, same shape as routes/ap.js grants.
    setStage.ap = roundField('ap', ap);
    setStage.balance_ap = roundField('balance_ap', ap);
    setStage.totalAp = roundField('totalAp', ap);
  }
  const updated = await User.findOneAndUpdate({ id: userId }, [{ $set: setStage }], { new: true }).lean();
  if (!updated) throw new Error(`MMC credit: user ${userId} not found`);

  const sessionId = String(session._id);
  const note = kind === 'helper' ? `${SOURCE} helper bonus` : `${SOURCE} reward`;
  // Wallet history rows (deterministic ids — a retry upserts, never dupes).
  for (const [field, currency] of Object.entries(WALLET_CURRENCY)) {
    const amount = Number(bundleFields[field]) || 0;
    if (!amount) continue;
    const id = `mmc_${sessionId}_${kind}_${currency}`;
    await WalletTransaction.findOneAndUpdate(
      { id },
      {
        $setOnInsert: {
          id, userId, type: 'reward', method: 'system', amount, currency,
          status: 'completed', reference: sessionId, senderName: SOURCE,
          note, createdAt: now,
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    ).catch((e) => console.warn('[mmc] wallet log failed (non-fatal):', e.message));
  }
  if (ap) {
    await ApTransaction.create({
      user_id: userId, amount_delta: ap,
      action_type: kind === 'helper' ? 'MMC_HELPER_REWARD' : 'MMC_REWARD',
      sourceId: sessionId, timestamp: now,
    }).catch((e) => console.warn('[mmc] AP log failed (non-fatal):', e.message));
    // todayAp tracking (lazy require: apToday hooks back into this file).
    try { await require('./apToday').recordApEarned(userId, ap, now); } catch (_) { /* best-effort */ }
  }
  if (bundleFields.rp) {
    await recordRpHistory({
      userId, amount: bundleFields.rp, sourceType: 'magic_mystery_castle',
      sourceLabel: SOURCE,
      reason: kind === 'helper' ? 'Magic Mystery Castle helper bonus' : 'Magic Mystery Castle reward',
      actorName: 'System', balanceAfter: updated.reputation_points,
      referenceId: sessionId, idempotencyKey: `mmc:${sessionId}:${kind}`,
      createdAt: now,
    });
  }
  return updated;
}

// Credit player + helper exactly once each (claim → credit → stamp).
// Safe to call from unlock and again from status polls after a failure.
async function ensureRewardCredits(session, now = Date.now()) {
  if (!session || session.status !== 'COMPLETED') return session;
  let current = session;
  const jobs = [
    { kind: 'player', userId: session.userId, fields: session.reward, claim: 'rewardCreditClaimedAt', done: 'rewardCreditedAt', notified: 'rewardNotifiedAt' },
    { kind: 'helper', userId: session.helperId, fields: session.helperBonus, claim: 'helperCreditClaimedAt', done: 'helperCreditedAt', notified: 'helperNotifiedAt' },
  ];
  for (const job of jobs) {
    if (!job.userId || !job.fields || current[job.done]) continue;
    const claimed = await MmcSession.findOneAndUpdate(
      {
        _id: session._id, status: 'COMPLETED', [job.done]: { $exists: false },
        $or: [{ [job.claim]: { $exists: false } }, { [job.claim]: { $lt: now - 2 * 60 * 1000 } }],
      },
      { $set: { [job.claim]: now, updatedAt: now } },
      { new: true }
    ).lean();
    if (!claimed) continue; // another request is crediting, or already done
    current = claimed;
    const creditedUser = await creditBundle(job.userId, job.fields, claimed, job.kind, now);
    const stamped = await MmcSession.findOneAndUpdate(
      { _id: session._id },
      { $set: { [job.done]: Date.now(), updatedAt: Date.now() } },
      { new: true }
    ).lean();
    if (stamped) current = stamped;
    void creditedUser;
  }

  // ── Notify winner + helper, post Recent Activity (idempotent) ──────
  // Runs on unlock and on every later status poll until stamped, so a
  // failed send is retried; deterministic ids make retries no-ops.
  const sessionId = String(session._id);
  const needsNotify = jobs.some((j) => j.userId && current[j.done] && !current[j.notified]);
  const needsActivity = current.helperCreditedAt && !current.activityPostedAt;
  if (needsNotify || needsActivity) {
    const users = await User.find({ id: { $in: [session.userId, session.helperId].filter(Boolean) } })
      .select('id name username avatar')
      .lean().catch(() => []);
    const byId = Object.fromEntries(users.map((u) => [u.id, u]));
    const player = byId[session.userId] || { id: session.userId };
    const helper = byId[session.helperId]
      || { id: session.helperId, name: session.keyHolderName, username: session.keyHolderUsername };

    // Separate exact texts for winner and helper (notification + Chatgirl).
    const texts = {
      player: winnerNotificationText({ reward: session.reward, helper }),
      helper: helperNotificationText({ helperBonus: session.helperBonus, player }),
    };
    for (const job of jobs) {
      if (!job.userId || !current[job.done] || current[job.notified]) continue;
      try {
        await sendChatgirlMessage(job.userId, texts[job.kind], now, {
          dedupeKey: `${sessionId}_${job.kind}_reward`, type: 'REWARD',
        });
        const stamped = await MmcSession.findOneAndUpdate(
          { _id: session._id },
          { $set: { [job.notified]: Date.now(), updatedAt: Date.now() } },
          { new: true }
        ).lean();
        if (stamped) current = stamped;
      } catch (e) {
        console.warn(`[mmc] ${job.kind} reward notify failed (will retry):`, e.message);
      }
    }

    if (needsActivity && session.helperId) {
      try {
        const actId = `act_mmc_${sessionId}`;
        const act = {
          id: actId,
          time: new Date(now).toLocaleTimeString('en-US', {
            timeZone: 'Asia/Dhaka', hour12: true, hour: '2-digit', minute: '2-digit',
          }),
          username: helper.username || helper.name || 'A member',
          msg: activityMessageText({ player }),
          isTopic: false,
          topicTitle: '',
          link: '/magic-mystery-castle',
          timestamp: now,
        };
        // Winner-list system shout (Chatgirl author, excluded from
        // Top Shouter counts), deterministic id — retry-safe.
        try {
          const { postSystemShout } = require('./systemShout');
          await postSystemShout({
            content: winnerShoutText({ player, helper }),
            source: 'winner', subjectId: session.userId,
            dedupeKey: `winner:mmc:${sessionId}`,
          });
        } catch (e) { console.warn('[mmc] winner shout failed (non-fatal):', e.message); }
        const existed = await Activity.exists({ id: actId });
        if (!existed) {
          await Activity.findOneAndUpdate(
            { id: actId },
            { $setOnInsert: act },
            { upsert: true, new: true, setDefaultsOnInsert: true }
          );
          try {
            if (global.__socketEmitter) {
              global.__socketEmitter.emitToRoom('activities', 'activity:updated', act);
            }
          } catch (_) { /* live feed push is best-effort */ }
        }
        const stamped = await MmcSession.findOneAndUpdate(
          { _id: session._id },
          { $set: { activityPostedAt: Date.now(), updatedAt: Date.now() } },
          { new: true }
        ).lean();
        if (stamped) current = stamped;
      } catch (e) {
        console.warn('[mmc] activity post failed (will retry):', e.message);
      }
    }
  }
  return current;
}

module.exports = {
  SOURCE, RESEND_COST_PLUSSES, WAIT_MS, UNLOCK_MAX_ATTEMPTS, UNLOCK_LOCK_MS,
  ONLINE_DELTA_CAP_MIN, STATUSES, INCOMPLETE_STATUSES,
  TARGETS, TARGET_BY_ID, REWARDS,
  dhakaDateString, gameWindow, closesAtFor, warningFor,
  overallPercent, isTargetComplete, onlineDeltaMinutes,
  pickTarget, pickReward, generateKey, hashKey, verifyKey,
  sameNetwork, selectHolder, onlineCandidates,
  publicSession, balancesOf,
  expireSession, expireMmcSessions, expireIfClosed,
  recordMmcApDelta, recordMmcShoutCreated, recordMmcShoutDeleted, recordMmcOnlineHeartbeat,
  sendChatgirlMessage, notifyKeyHolder, creditBundle, ensureRewardCredits,
  displayName, winnerNotificationText, helperNotificationText, activityMessageText, winnerShoutText,
};
