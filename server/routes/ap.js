// server/routes/ap.js
//
// M11 CANONICAL AP BALANCE — `ap` is the single source of truth for a user's
// Activity Points balance. The legacy `balance_ap` field is kept only as a
// mirror (always written to the same value as `ap`) because older client code
// still reads it; no logic should ever treat `balance_ap` as authoritative.
// `totalAp` is lifetime AP earned (only ever increased, never decreased by
// deductions) and `weeklyAp` is the current-week AP earned (same rule).
// Every AP mutation must go through this route (or the claim-coin route,
// which grants its AP atomically with the coin) using atomic $inc — never by
// trusting a client-supplied balance.

const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { ApTransaction } = require('../models/ApTransaction');
const { authenticateToken } = require('../middleware/auth');
// Template Shop (2026-12-10): "Today Active Point" tracking — AP earned
// today (Dhaka day), reused from the existing grant paths.
const { recordApEarned } = require('../utils/apToday');

// Server-side AP rule table. MUST be kept in sync with utils/apEconomyRules.ts
// (AP_RULES). The server never trusts a client-supplied amount: the delta is
// looked up here from the actionType alone.
const AP_RULES = {
  ONLINE_TIME_PER_HOUR: 10.0,
  SHOUT_POSTED: 0.3,
  SHOUT_DELETED: -0.3,
  QUIZ_TOPIC_POSTED: 2.0,
  QUIZ_TOPIC_DELETED: -2.0,
  MAIN_CHAT_POSTED: 0.1,
  MCG_COMPLETED: 15.0,
  SENDING_GIFT: 3.0,
  GOLDEN_COIN_EARNED: 10.0,
  SILVER_COIN_COLOR_BALL: 5.0,
  ARCHIVE_CREATED: 5.0, // Strict cooldown: 1 per 6 hours
  SUBSCRIBE_ROULETTE_SYSTEM: 5.0, // (GCRS, CBRS, SCRS)
  USER_FUN_UTILIZED: 2.0,
};
// H-3: PREMIUM_UPGRADE (+20) and RECHARGE_CARD_TICKET_BUY (+10) were
// REMOVED from the callable table — they are side effects of a verified
// payment (elite upgrade / recharge purchase), never something a client
// may call directly to mint AP. Any caller sending them now gets a 400.

// H-3: per-action cooldowns + daily caps, enforced server-side from the
// ApTransaction log (no client input involved). maxPerDay 0 = no cap
// (used for deductions, which must always be applicable). The ARCHIVE
// 6-hour rule below is kept as the authoritative check for that action;
// the table entry mirrors it.
const DAY_MS = 24 * 60 * 60 * 1000;
const AP_LIMITS = {
  ONLINE_TIME_PER_HOUR: { cooldownMs: 55 * 60 * 1000, maxPerDay: 12 },
  SHOUT_POSTED: { cooldownMs: 0, maxPerDay: 50 },
  SHOUT_DELETED: { cooldownMs: 0, maxPerDay: 0 },
  QUIZ_TOPIC_POSTED: { cooldownMs: 0, maxPerDay: 10 },
  QUIZ_TOPIC_DELETED: { cooldownMs: 0, maxPerDay: 0 },
  MAIN_CHAT_POSTED: { cooldownMs: 0, maxPerDay: 100 },
  MCG_COMPLETED: { cooldownMs: 10 * 60 * 1000, maxPerDay: 20 },
  SENDING_GIFT: { cooldownMs: 0, maxPerDay: 20 },
  GOLDEN_COIN_EARNED: { cooldownMs: 0, maxPerDay: 5 },
  SILVER_COIN_COLOR_BALL: { cooldownMs: 0, maxPerDay: 10 },
  ARCHIVE_CREATED: { cooldownMs: 6 * 60 * 60 * 1000, maxPerDay: 4 },
  SUBSCRIBE_ROULETTE_SYSTEM: { cooldownMs: 0, maxPerDay: 5 },
  USER_FUN_UTILIZED: { cooldownMs: 0, maxPerDay: 20 },
};

async function checkApLimits(userId, actionType) {
  const limit = AP_LIMITS[actionType];
  if (!limit) return { allowed: true };
  const now = Date.now();
  if (limit.cooldownMs > 0) {
    const last = await ApTransaction.findOne({ user_id: userId, action_type: actionType })
      .sort({ timestamp: -1 }).lean();
    if (last && now - Number(last.timestamp || 0) < limit.cooldownMs) {
      return { allowed: false, error: `Cooldown active for ${actionType}. Please wait before earning AP from this action again.` };
    }
  }
  if (limit.maxPerDay > 0) {
    const count = await ApTransaction.countDocuments({
      user_id: userId, action_type: actionType, timestamp: { $gte: now - DAY_MS }
    });
    if (count >= limit.maxPerDay) {
      return { allowed: false, error: `Daily limit reached for ${actionType} (${limit.maxPerDay}/day).` };
    }
  }
  return { allowed: true };
}

const ARCHIVE_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours

function parseTimestamp(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object' && typeof value.seconds === 'number') {
    return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1000000);
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

// POST /api/ap/adjust — atomically adjust the CALLER's AP balance.
// The user is derived from the auth token and the delta from AP_RULES.
// Client-supplied userId / amountDelta / currentBalance / cooldownCheck are
// deliberately ignored.
router.post('/adjust', authenticateToken, async (req, res) => {
  try {
    const { actionType } = req.body;

    if (!actionType || !Object.prototype.hasOwnProperty.call(AP_RULES, actionType)) {
      return res.status(400).json({ error: 'Invalid or missing actionType.' });
    }
    const amountDelta = AP_RULES[actionType];
    const userId = req.user.id;

    // H-3: per-action cooldown + daily cap (checked before any credit).
    // Deductions (negative deltas) are exempt from caps by design.
    if (amountDelta > 0) {
      const limitCheck = await checkApLimits(userId, actionType);
      if (!limitCheck.allowed) {
        return res.status(429).json({ error: limitCheck.error });
      }
    }

    // Server-side cooldown for ARCHIVE_CREATED (1 per 6 hours).
    let archiveSet = null;
    if (actionType === 'ARCHIVE_CREATED') {
      const user = await User.findOne({ id: userId }).lean();
      if (!user) return res.status(404).json({ error: 'User not found' });
      const lastArchive = parseTimestamp(user.last_archive_created_at);
      if (lastArchive && Date.now() - lastArchive < ARCHIVE_COOLDOWN_MS) {
        return res.status(429).json({ error: 'Cooldown active. You can create only 1 archive every 6 hours.' });
      }
      archiveSet = { last_archive_created_at: Date.now() };
    }

    // Atomic update on the canonical `ap` balance (mirrored to
    // `balance_ap`). A deduction can never push the balance below zero:
    // the query filter refuses the update when the balance is
    // insufficient.
    // FIX-07: AP deltas are fractional (SHOUT_POSTED +0.3,
    // MAIN_CHAT_POSTED +0.1), and repeated binary-float $inc produced
    // stored values like 15.700000000000001. The update is an
    // aggregation pipeline so every touched balance is $round-ed to 2
    // decimals ATOMICALLY in the same write — no read-modify-write race,
    // and no raw float ever lands in the DB (display formatting alone
    // would only hide the residue, not heal it).
    const filter = { id: userId };
    if (amountDelta < 0) filter.ap = { $gte: -amountDelta };

    const round2 = (field) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, amountDelta] }, 2] });
    const setStage = {
      ap: round2('ap'),
      balance_ap: round2('balance_ap'),
    };
    if (amountDelta > 0) {
      setStage.totalAp = round2('totalAp');
      // Wallet audit E14: weeklyAp resets on week rollover (Monday,
      // Dhaka day) — otherwise it accumulates forever. The pipeline
      // $cond derives the reset from the stored lastWeeklyReset at
      // write time, so concurrent grants cannot lose the reset.
      const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
      setStage.weeklyAp = { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, round2('weeklyAp'), amountDelta] };
      setStage.lastWeeklyReset = weekKey;
    }
    if (archiveSet) Object.assign(setStage, archiveSet);

    const updated = await User.findOneAndUpdate(filter, [{ $set: setStage }], { new: true }).lean();

    if (!updated) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found' });
      return res.status(400).json({ error: 'Insufficient AP balance for this action.' });
    }

    // Log transaction
    await ApTransaction.create({
      user_id: userId,
      amount_delta: amountDelta,
      action_type: actionType,
      timestamp: Date.now()
    });

    // Template Shop: track AP earned today (Dhaka day) for the identity
    // card's "Today Active Point" box. Positive grants only; best-effort.
    if (amountDelta > 0) await recordApEarned(userId, amountDelta);

    res.json({ success: true, newBalance: updated.ap });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/ap/adjust-target — admin/moderator-only AP adjustment for ANOTHER
// user (e.g. deducting AP from a shout/quiz author when their content is
// deleted by a moderator). The caller must be admin or moderator; the target
// is validated server-side and the delta comes from AP_RULES only.
router.post('/adjust-target', authenticateToken, async (req, res) => {
  try {
    const { targetUserId, actionType } = req.body;
    if (!targetUserId || typeof targetUserId !== 'string') {
      return res.status(400).json({ error: 'targetUserId is required.' });
    }
    if (!actionType || !Object.prototype.hasOwnProperty.call(AP_RULES, actionType)) {
      return res.status(400).json({ error: 'Invalid or missing actionType.' });
    }
    const caller = await User.findOne({ id: req.user.id }).lean();
    if (!caller || (caller.role !== 'admin' && caller.role !== 'moderator')) {
      return res.status(403).json({ error: 'Only admins and moderators can adjust another user\'s AP.' });
    }
    const amountDelta = AP_RULES[actionType];
    const filter = { id: targetUserId };
    if (amountDelta < 0) filter.ap = { $gte: -amountDelta };
    // FIX-07: same atomic 2-decimal rounding as /adjust above — a
    // fractional delta must never leave a raw float in the DB.
    const round2 = (field) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, amountDelta] }, 2] });
    const setStage = { ap: round2('ap'), balance_ap: round2('balance_ap') };
    if (amountDelta > 0) {
      setStage.totalAp = round2('totalAp');
      // Wallet audit E14: weeklyAp resets on week rollover (same rule
      // as /adjust above).
      const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
      setStage.weeklyAp = { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, round2('weeklyAp'), amountDelta] };
      setStage.lastWeeklyReset = weekKey;
    }
    const updated = await User.findOneAndUpdate(filter, [{ $set: setStage }], { new: true }).lean();
    if (!updated) {
      const exists = await User.findOne({ id: targetUserId }).lean();
      if (!exists) return res.status(404).json({ error: 'Target user not found' });
      return res.status(400).json({ error: 'Insufficient AP balance for this action.' });
    }
    await ApTransaction.create({
      user_id: targetUserId,
      amount_delta: amountDelta,
      action_type: actionType,
      timestamp: Date.now()
    });
    // Template Shop: same "Today Active Point" tracking as /adjust —
    // a positive grant to the TARGET counts toward the target's today.
    if (amountDelta > 0) await recordApEarned(targetUserId, amountDelta);
    res.json({ success: true, newBalance: updated.ap });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
