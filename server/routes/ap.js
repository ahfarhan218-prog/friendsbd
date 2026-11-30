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
  RECHARGE_CARD_TICKET_BUY: 10.0,
  PREMIUM_UPGRADE: 20.0,
  SUBSCRIBE_ROULETTE_SYSTEM: 5.0, // (GCRS, CBRS, SCRS)
  USER_FUN_UTILIZED: 2.0,
};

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

    // Atomic $inc on the canonical `ap` balance (mirrored to `balance_ap`).
    // A deduction can never push the balance below zero: the query filter
    // refuses the update when the balance is insufficient.
    const filter = { id: userId };
    if (amountDelta < 0) filter.ap = { $gte: -amountDelta };

    const inc = { ap: amountDelta, balance_ap: amountDelta };
    if (amountDelta > 0) {
      inc.totalAp = amountDelta;
      inc.weeklyAp = amountDelta;
    }

    const update = { $inc: inc };
    if (archiveSet) update.$set = archiveSet;

    const updated = await User.findOneAndUpdate(filter, update, { new: true }).lean();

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
    const inc = { ap: amountDelta, balance_ap: amountDelta };
    if (amountDelta > 0) { inc.totalAp = amountDelta; inc.weeklyAp = amountDelta; }
    const updated = await User.findOneAndUpdate(filter, { $inc: inc }, { new: true }).lean();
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
    res.json({ success: true, newBalance: updated.ap });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
