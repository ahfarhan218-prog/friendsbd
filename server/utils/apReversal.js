// ── AP delete-reversal (2026-12-11) ─────────────────────────────────────
// User rule: "delete hole sei ap minus hobe" — deleting an AP-earning item
// deducts the exact AP it earned from ap, balance_ap, totalAp AND todayAp.
// The grant is recorded per item at creation time (ForumThread/ForumPost
// apAwarded, or a SHOUT_POSTED ApTransaction row carrying the shout id as
// sourceId); the delete endpoints reverse only a recorded grant, never a
// guess. Idempotency has two guards: the per-item apReversed claim (atomic
// findOneAndUpdate) in the delete handler, plus the reversal ApTransaction
// row (actionType + sourceId) checked here before any write.
// Clamp: Active Points never go below 0 — ap/balance_ap are $max-ed at 0,
// but totalAp/todayAp are still reversed by the FULL recorded amount, so a
// user who already spent the AP keeps the lifetime/today correction.
// weeklyAp is deliberately untouched: the rule names Active, Total, Today.

const User = require('../models/User');
const { ApTransaction } = require('../models/ApTransaction');
const { recordApDeducted } = require('./apToday');

// Reverse a recorded grant. Returns { reversed, clamped, reason }.
// `amount` is the exact amount recorded at grant time; `actionType` is the
// reversal label (e.g. 'SHOUT_DELETED'); `sourceId` is the content id.
async function reverseAp({ userId, amount, actionType, sourceId }) {
  if (!userId || !Number.isFinite(amount) || amount <= 0) {
    return { reversed: false, reason: 'no-grant' };
  }
  if (!actionType || !sourceId) {
    return { reversed: false, reason: 'missing-source' };
  }
  try {
    // Second idempotency guard (the per-item apReversed claim is first):
    // a reversal row for this exact item means it was already reversed.
    const already = await ApTransaction.findOne({
      user_id: userId, action_type: actionType, sourceId,
    }).lean();
    if (already) return { reversed: false, reason: 'already-reversed' };

    const user = await User.findOne({ id: userId }).lean();
    if (!user) return { reversed: false, reason: 'user-not-found' };
    const clamped = Number(user.ap || 0) < amount;

    // FIX-07-style atomic 2-decimal rounding, same as /api/ap/adjust.
    // ap/balance_ap clamp at 0; totalAp reverses the full amount (also
    // floored at 0 so a lifetime total can never go negative).
    const round2 = (field) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, -amount] }, 2] });
    const updated = await User.findOneAndUpdate({ id: userId }, [{
      $set: {
        ap: { $max: [round2('ap'), 0] },
        balance_ap: { $max: [round2('balance_ap'), 0] },
        totalAp: { $max: [round2('totalAp'), 0] },
      },
    }], { new: true }).lean();
    if (!updated) return { reversed: false, reason: 'user-not-found' };

    // The reversal row IS the idempotency record for this item.
    await ApTransaction.create({
      user_id: userId,
      amount_delta: -amount,
      action_type: actionType,
      sourceId,
      timestamp: Date.now(),
    });
    // Today AP: subtract the full amount (only when todayApDate is today;
    // a stale yesterday figure is left alone — today's earnings are 0).
    await recordApDeducted(userId, amount);
    return { reversed: true, clamped };
  } catch (err) {
    console.error('[apReversal] failed for user', userId, 'source', sourceId, err.message);
    return { reversed: false, reason: `error: ${err.message}` };
  }
}

module.exports = { reverseAp };
