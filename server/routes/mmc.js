// Magic Mystery Castle API (2026-12-23). Server-authoritative: the
// client sends only the action (and, for unlock, the key the holder
// gave them). Timers, target, progress, holder choice and rewards are
// all decided in utils/magicMysteryCastle.js. The target is never in a
// payload before reveal; the key is never in any player payload, ever.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { authenticateToken } = require('../middleware/auth');
const User = require('../models/User');
const MmcSession = require('../models/MmcSession');
const MmcKeyLog = require('../models/MmcKeyLog');
const WalletTransaction = require('../models/WalletTransaction');
const mmc = require('../utils/magicMysteryCastle');

const router = express.Router();
const statusLimiter = rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false });
const actionLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false });
const unlockLimiter = rateLimit({ windowMs: 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false });

async function loadPlayer(req) {
  return User.findOne({ id: req.user.id })
    .select('id name username avatar ap plusses goldenCoins silverPoints goldenBalls reputation_points total_rp lastLoginIp deviceFingerprints isBanned')
    .lean();
}

// Today's session for the player, lazily expired if the day has closed
// (older incomplete leftovers are swept by the expiry interval).
async function loadSession(userId, now) {
  const { gameDate } = mmc.gameWindow(now);
  let session = await MmcSession.findOne({ userId, gameDate }).lean();
  if (session) session = await mmc.expireIfClosed(session, now);
  return session;
}

async function winnersToday(gameDate) {
  const rows = await MmcSession.find({ gameDate, status: 'COMPLETED' })
    .sort({ completedAt: -1 }).limit(10)
    .select('userId reward completedAt').lean();
  if (!rows.length) return [];
  const users = await User.find({ id: { $in: rows.map((r) => r.userId) } })
    .select('id name username avatar').lean();
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  return rows.map((r) => ({
    name: byId[r.userId]?.name || '',
    username: byId[r.userId]?.username || '',
    avatar: byId[r.userId]?.avatar || '',
    reward: r.reward || null,
    completedAt: r.completedAt || null,
  }));
}

// The status contract the frontend renders from. `extra` merges
// action results (message / balances / reward) alongside it.
async function statusPayload(userId, now, session, extra = {}) {
  const w = mmc.gameWindow(now);
  let holder = null;
  if (session && session.keyHolderId) {
    holder = await User.findOne({ id: session.keyHolderId })
      .select('id name username avatar').lean();
  }
  return {
    serverNow: now,
    gameDate: w.gameDate,
    open: w.open,
    opensAt: w.opensAt,
    closesAt: w.closesAt,
    warning: mmc.warningFor(now, session),
    session: mmc.publicSession(session, holder),
    winnersToday: await winnersToday(w.gameDate),
    ...extra,
  };
}

async function fail(res, status, userId, now, session, error, extra = {}) {
  return res.status(status).json(await statusPayload(userId, now, session, { error, ...extra }));
}

// CAS transition helper: applies only while (status, version) still
// match what we read. Returns the updated session or null on conflict.
async function transition(session, fromStatus, set, now) {
  return MmcSession.findOneAndUpdate(
    { _id: session._id, status: fromStatus, version: session.version },
    { $set: { ...set, updatedAt: now }, $inc: { version: 1 } },
    { new: true }
  ).lean();
}

router.get('/status', authenticateToken, statusLimiter, async (req, res) => {
  try {
    const now = Date.now();
    let session = await loadSession(req.user.id, now);
    if (session && session.status === 'COMPLETED') {
      // Finish a half-done reward credit if an earlier unlock died midway.
      session = await mmc.ensureRewardCredits(session, now).catch(() => session);
    }
    res.json(await statusPayload(req.user.id, now, session));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/buy-ticket', authenticateToken, actionLimiter, async (req, res) => {
  try {
    const now = Date.now();
    const w = mmc.gameWindow(now);
    const existing = await loadSession(req.user.id, now);
    if (existing) {
      return fail(res, 409, req.user.id, now, existing,
        existing.status === 'COMPLETED'
          ? 'You already completed Magic Mystery Castle today. Come back tomorrow!'
          : 'You already have a Magic Mystery Castle ticket for today.');
    }
    if (!w.canBuyTicket) {
      return fail(res, 403, req.user.id, now, null,
        now < w.opensAt
          ? 'Magic Mystery Castle opens at 10:00 AM (Dhaka time).'
          : 'Ticket sales are closed for today (last ticket 7:29 PM). Come back tomorrow at 10:00 AM.');
    }
    const targetDef = mmc.pickTarget(); // hidden until reveal
    let session;
    try {
      session = (await MmcSession.create({
        userId: req.user.id,
        gameDate: w.gameDate,
        status: 'TICKET_WAITING_15M',
        version: 0,
        ticketBoughtAt: now,
        ticketReadyAt: now + mmc.WAIT_MS,
        targetId: targetDef.id,
        progress: { ap: 0, shout: 0, onlineMin: 0 },
        createdAt: now, updatedAt: now,
      })).toObject();
    } catch (err) {
      if (err && err.code === 11000) { // concurrent buy won the unique index
        const winner = await loadSession(req.user.id, now);
        return fail(res, 409, req.user.id, now, winner, 'You already have a Magic Mystery Castle ticket for today.');
      }
      throw err;
    }
    res.json(await statusPayload(req.user.id, now, session, {
      success: true,
      message: 'Ticket bought! Your mystery target will be revealed in 15 minutes.',
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/reveal-target', authenticateToken, actionLimiter, async (req, res) => {
  try {
    const now = Date.now();
    const session = await loadSession(req.user.id, now);
    if (!session) return fail(res, 404, req.user.id, now, null, 'Buy a ticket first.');
    if (session.status === 'TARGET_ACTIVE') {
      return res.json(await statusPayload(req.user.id, now, session, { success: true }));
    }
    if (session.status !== 'TICKET_WAITING_15M') {
      return fail(res, 409, req.user.id, now, session, 'Your target cannot be revealed right now.');
    }
    if (now < session.ticketReadyAt) {
      return fail(res, 409, req.user.id, now, session, 'Your target is still a mystery. Wait for the 15 minutes to finish.');
    }
    if (now >= mmc.closesAtFor(session.gameDate)) {
      return fail(res, 403, req.user.id, now, session, 'Magic Mystery Castle is closed for today.');
    }
    const updated = await transition(session, 'TICKET_WAITING_15M', {
      status: 'TARGET_ACTIVE',
      targetRevealedAt: now,
      progress: { ap: 0, shout: 0, onlineMin: 0 },
      progressShoutIds: [],
      lastOnlineHeartbeatAt: now, // online baseline: only time after reveal counts
    }, now);
    if (!updated) {
      const fresh = await loadSession(req.user.id, now);
      return res.json(await statusPayload(req.user.id, now, fresh, { success: true }));
    }
    res.json(await statusPayload(req.user.id, now, updated, {
      success: true, message: 'Your mystery target is revealed. Good luck!',
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/board-bus', authenticateToken, actionLimiter, async (req, res) => {
  try {
    const now = Date.now();
    const session = await loadSession(req.user.id, now);
    if (!session) return fail(res, 404, req.user.id, now, null, 'Buy a ticket first.');
    if (session.status === 'ON_BUS_15M' || session.status === 'WAITING_FOR_KEY') {
      return res.json(await statusPayload(req.user.id, now, session, { success: true }));
    }
    if (session.status !== 'TARGET_ACTIVE') {
      return fail(res, 409, req.user.id, now, session, 'You cannot board the bus right now.');
    }
    if (now >= mmc.closesAtFor(session.gameDate)) {
      return fail(res, 403, req.user.id, now, session, 'Magic Mystery Castle is closed for today.');
    }
    const targetDef = mmc.TARGET_BY_ID[session.targetId];
    if (!mmc.isTargetComplete(targetDef, session.progress || {})) {
      return fail(res, 409, req.user.id, now, session, 'Complete your target 100% before boarding the bus.');
    }
    const updated = await transition(session, 'TARGET_ACTIVE', {
      status: 'ON_BUS_15M', busBoardedAt: now, busReadyAt: now + mmc.WAIT_MS,
    }, now);
    if (!updated) {
      const fresh = await loadSession(req.user.id, now);
      return res.json(await statusPayload(req.user.id, now, fresh, { success: true }));
    }
    res.json(await statusPayload(req.user.id, now, updated, {
      success: true, message: 'You boarded the castle bus. The ride takes 15 minutes.',
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/generate-key', authenticateToken, actionLimiter, async (req, res) => {
  try {
    const now = Date.now();
    const session = await loadSession(req.user.id, now);
    if (!session) return fail(res, 404, req.user.id, now, null, 'Buy a ticket first.');
    if (session.status === 'WAITING_FOR_KEY') {
      return res.json(await statusPayload(req.user.id, now, session, { success: true }));
    }
    if (session.status !== 'ON_BUS_15M') {
      return fail(res, 409, req.user.id, now, session, 'The key can only be generated after your bus ride.');
    }
    if (now < session.busReadyAt) {
      return fail(res, 409, req.user.id, now, session, 'Your bus is still on the way. Wait for the 15 minutes to finish.');
    }
    if (now >= mmc.closesAtFor(session.gameDate)) {
      return fail(res, 403, req.user.id, now, session, 'Magic Mystery Castle is closed for today.');
    }
    const player = await loadPlayer(req);
    const candidates = await mmc.onlineCandidates(req.user.id, now);
    const holder = mmc.selectHolder(candidates, player, { mode: 'initial' });
    if (!holder) {
      return fail(res, 409, req.user.id, now, session,
        'No other member is online right now to hold your key. Please try again in a few minutes.');
    }
    const key = mmc.generateKey();
    const updated = await transition(session, 'ON_BUS_15M', {
      status: 'WAITING_FOR_KEY',
      keyHash: mmc.hashKey(String(session._id), key),
      keyHolderId: holder.id,
      keyHolderName: holder.name || '',
      keyHolderUsername: holder.username || '',
      keyHolderAvatar: holder.avatar || '',
      keyGeneratedAt: now,
      unlockAttempts: 0,
      unlockLockedUntil: null,
    }, now);
    if (!updated) {
      const fresh = await loadSession(req.user.id, now);
      return res.json(await statusPayload(req.user.id, now, fresh, { success: true }));
    }
    await MmcKeyLog.create({
      sessionId: String(session._id), userId: req.user.id, holderId: holder.id,
      type: 'INITIAL', resendCount: 0, createdAt: now,
    }).catch(() => {});
    // Plaintext key goes ONLY to the holder (inbox + notification).
    await mmc.notifyKeyHolder({ holder, player, key, now })
      .catch((e) => console.warn('[mmc] key notify failed:', e.message));
    res.json(await statusPayload(req.user.id, now, updated, {
      success: true,
      message: `Your castle key was sent to ${holder.username ? '@' + holder.username : holder.name}. Ask them for the key!`,
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/resend-key', authenticateToken, actionLimiter, async (req, res) => {
  try {
    const now = Date.now();
    const session = await loadSession(req.user.id, now);
    if (!session) return fail(res, 404, req.user.id, now, null, 'Buy a ticket first.');
    if (session.status !== 'WAITING_FOR_KEY') {
      return fail(res, 409, req.user.id, now, session, 'There is no active key to resend right now.');
    }
    if (now >= mmc.closesAtFor(session.gameDate)) {
      return fail(res, 403, req.user.id, now, session, 'Magic Mystery Castle is closed for today.');
    }
    const player = await loadPlayer(req);
    if (!player || (player.plusses || 0) < mmc.RESEND_COST_PLUSSES) {
      return fail(res, 400, req.user.id, now, session,
        `Resending the key costs ${mmc.RESEND_COST_PLUSSES} Plusses. You do not have enough Plusses.`,
        { balances: mmc.balancesOf(player) });
    }
    const candidates = await mmc.onlineCandidates(req.user.id, now);
    const holder = mmc.selectHolder(candidates, player, {
      mode: 'resend', previousHolderId: session.keyHolderId,
    });
    if (!holder) {
      return fail(res, 409, req.user.id, now, session,
        'No other member is online right now to hold your key. Please try again in a few minutes.');
    }
    const key = mmc.generateKey();
    const newResendCount = (session.resendCount || 0) + 1;
    // 1) CAS the session to the new key/holder (old key dies here).
    const updated = await transition(session, 'WAITING_FOR_KEY', {
      keyHash: mmc.hashKey(String(session._id), key),
      keyHolderId: holder.id,
      keyHolderName: holder.name || '',
      keyHolderUsername: holder.username || '',
      keyHolderAvatar: holder.avatar || '',
      keyGeneratedAt: now,
      resendCount: newResendCount,
      unlockAttempts: 0,
      unlockLockedUntil: null,
    }, now);
    if (!updated) {
      return fail(res, 409, req.user.id, now, await loadSession(req.user.id, now),
        'The key just changed. Please check the current key holder.');
    }
    // 2) Charge 20 Plusses atomically; roll the session back if the
    //    balance no longer covers it (concurrent spend).
    const charged = await User.findOneAndUpdate(
      { id: req.user.id, plusses: { $gte: mmc.RESEND_COST_PLUSSES } },
      { $inc: { plusses: -mmc.RESEND_COST_PLUSSES } },
      { new: true }
    ).lean();
    if (!charged) {
      await MmcSession.findOneAndUpdate(
        { _id: session._id, version: updated.version },
        {
          $set: {
            keyHash: session.keyHash, keyHolderId: session.keyHolderId,
            keyHolderName: session.keyHolderName, keyHolderUsername: session.keyHolderUsername,
            keyHolderAvatar: session.keyHolderAvatar, keyGeneratedAt: session.keyGeneratedAt,
            resendCount: session.resendCount || 0, updatedAt: Date.now(),
          },
          $inc: { version: 1 },
        }
      ).catch(() => {});
      return fail(res, 400, req.user.id, now, await loadSession(req.user.id, now),
        `Resending the key costs ${mmc.RESEND_COST_PLUSSES} Plusses. You do not have enough Plusses.`);
    }
    const txId = `mmc_resend_${String(session._id)}_${newResendCount}`;
    await WalletTransaction.findOneAndUpdate(
      { id: txId },
      {
        $setOnInsert: {
          id: txId, userId: req.user.id, type: 'purchase', method: 'system',
          amount: -mmc.RESEND_COST_PLUSSES, currency: 'plusses', status: 'completed',
          reference: String(session._id), senderName: mmc.SOURCE,
          note: 'Magic Mystery Castle key resend', createdAt: now,
        },
      },
      { upsert: true, setDefaultsOnInsert: true }
    ).catch((e) => console.warn('[mmc] resend wallet log failed (non-fatal):', e.message));
    await MmcKeyLog.create({
      sessionId: String(session._id), userId: req.user.id, holderId: session.keyHolderId,
      type: 'INVALIDATED', resendCount: newResendCount, createdAt: now,
    }).catch(() => {});
    await MmcKeyLog.create({
      sessionId: String(session._id), userId: req.user.id, holderId: holder.id,
      type: 'RESEND', resendCount: newResendCount, createdAt: now,
    }).catch(() => {});
    await mmc.notifyKeyHolder({ holder, player, key, resend: true, now })
      .catch((e) => console.warn('[mmc] resend key notify failed:', e.message));
    res.json(await statusPayload(req.user.id, now, updated, {
      success: true,
      message: `A new key was sent to ${holder.username ? '@' + holder.username : holder.name}. The old key no longer works.`,
      balances: mmc.balancesOf(charged),
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/unlock-reward', authenticateToken, unlockLimiter, async (req, res) => {
  try {
    const now = Date.now();
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    let session = await loadSession(req.user.id, now);
    if (!session) return fail(res, 404, req.user.id, now, null, 'Buy a ticket first.');
    if (session.status === 'COMPLETED') {
      session = await mmc.ensureRewardCredits(session, now).catch(() => session);
      const player = await loadPlayer(req);
      return res.json(await statusPayload(req.user.id, now, session, {
        success: true, message: 'You already unlocked the castle today.',
        reward: session.reward, helperBonus: session.helperBonus,
        balances: mmc.balancesOf(player),
      }));
    }
    if (session.status !== 'WAITING_FOR_KEY') {
      return fail(res, 409, req.user.id, now, session, 'There is no castle key to unlock right now.');
    }
    if (now >= mmc.closesAtFor(session.gameDate)) {
      return fail(res, 403, req.user.id, now, session, 'Magic Mystery Castle is closed for today.');
    }
    if (!/^\d{6}$/.test(key)) {
      return fail(res, 400, req.user.id, now, session, 'Enter the 6-digit key your key holder gave you.');
    }
    if (session.unlockLockedUntil && session.unlockLockedUntil > now) {
      return fail(res, 429, req.user.id, now, session,
        'Too many wrong keys. Unlock is locked for a few minutes. Please wait and try again.');
    }
    // A lock that has expired resets the attempt counter.
    const attemptsSoFar = session.unlockLockedUntil && session.unlockLockedUntil <= now
      ? 0 : (session.unlockAttempts || 0);

    if (!mmc.verifyKey(String(session._id), key, session.keyHash)) {
      const attempts = attemptsSoFar + 1;
      const locked = attempts >= mmc.UNLOCK_MAX_ATTEMPTS;
      const updated = await transition(session, 'WAITING_FOR_KEY', {
        unlockAttempts: locked ? 0 : attempts,
        unlockLockedUntil: locked ? now + mmc.UNLOCK_LOCK_MS : null,
      }, now);
      return fail(res, locked ? 429 : 400, req.user.id, now, updated || session,
        locked
          ? 'Too many wrong keys. Unlock is locked for 5 minutes.'
          : `Wrong key. ${mmc.UNLOCK_MAX_ATTEMPTS - attempts} attempt${mmc.UNLOCK_MAX_ATTEMPTS - attempts === 1 ? '' : 's'} left before a 5-minute lock.`,
        { attemptsLeft: locked ? 0 : mmc.UNLOCK_MAX_ATTEMPTS - attempts });
    }

    const { reward, helperBonus } = mmc.pickReward();
    // Atomic CAS to COMPLETED: exactly one unlock can ever win, so the
    // reward can never be paid twice.
    const completed = await transition(session, 'WAITING_FOR_KEY', {
      status: 'COMPLETED',
      completedAt: now,
      reward, helperBonus,
      helperId: session.keyHolderId,
      unlockAttempts: 0,
      unlockLockedUntil: null,
    }, now);
    if (!completed) {
      const fresh = await loadSession(req.user.id, now);
      if (fresh && fresh.status === 'COMPLETED') {
        const done = await mmc.ensureRewardCredits(fresh, now).catch(() => fresh);
        const player = await loadPlayer(req);
        return res.json(await statusPayload(req.user.id, now, done, {
          success: true, message: 'You already unlocked the castle today.',
          reward: done.reward, helperBonus: done.helperBonus,
          balances: mmc.balancesOf(player),
        }));
      }
      return fail(res, 409, req.user.id, now, fresh, 'The key just changed. Please try again.');
    }
    await MmcKeyLog.create({
      sessionId: String(session._id), userId: req.user.id, holderId: session.keyHolderId,
      type: 'UNLOCKED', resendCount: session.resendCount || 0, createdAt: now,
    }).catch(() => {});
    const credited = await mmc.ensureRewardCredits(completed, now);
    const player = await loadPlayer(req);
    res.json(await statusPayload(req.user.id, now, credited, {
      success: true,
      message: `Castle unlocked! You won ${reward.label}. Your key holder earned ${helperBonus.label}.`,
      reward, helperBonus,
      balances: mmc.balancesOf(player),
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
