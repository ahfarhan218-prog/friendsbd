// server/routes/ap.js
//
// M11 CANONICAL AP BALANCE — `ap` is the single source of truth for a user's
// Activity Points balance. The legacy `balance_ap` field is kept only as a
// mirror (always written to the same value as `ap`) because older client code
// still reads it; no logic should ever treat `balance_ap` as authoritative.
// `totalAp` is lifetime AP earned minus AP reversed when the earning
// content is deleted (2026-12-11 delete-reversal rule: a deletion deducts
// the exact grant from ap, totalAp and todayAp; weeklyAp is NOT touched
// by deductions). `weeklyAp` is the current-week AP earned (only ever
// increased).
// Every AP mutation must go through this route (or the claim-coin route,
// which grants its AP atomically with the coin) using atomic $inc — never by
// trusting a client-supplied balance.

const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { ApTransaction } = require('../models/ApTransaction');
const { authenticateToken } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');
const { isPremiumActive } = require('../utils/membership');
// Template Shop (2026-12-10): "Today Active Point" tracking — AP earned
// today (Dhaka day), reused from the existing grant paths.
const { recordApEarned, recordApDeducted } = require('../utils/apToday');
// XP (2026-12-13): +5 XP per hour online, granted in the SAME atomic
// hourly claim as the AP + Plusses (see server/utils/xp.js).
const { ONLINE_XP_PER_HOUR, xpGrantSet, notifyLevelUpAfterGrant } = require('../utils/xp');
const { grantEligibleBuckets } = require('../utils/hourlyOnlineReward');

// Server-side AP rule table. MUST be kept in sync with utils/apEconomyRules.ts
// (AP_RULES). The server never trusts a client-supplied amount: the delta is
// looked up here from the actionType alone.
//
// ONLINE_TIME_PER_HOUR is the exception to "one action = one amount":
// the entry below (10.0) is the STANDARD (non-Elite) rate. The effective
// grant is Elite-dependent — Elite 15 AP + 15 Plusses, others 10 AP +
// 10 Plusses — resolved per grant from the caller's server-side User doc
// via isPremiumActive() (server/utils/membership.js, the same check the
// claim-coin route uses; isPremium + unexpired, incl. the VIP day pass).
// See hourlyGrantFor() below. The client mirror
// (utils/apEconomyRules.ts ONLINE_TIME_REWARD) carries both rates; the
// server is always authoritative.
const ONLINE_TIME_AP = { STANDARD: 10, ELITE: 15 };
const ONLINE_TIME_PLUSSES = { STANDARD: 10, ELITE: 15 };
const AP_RULES = {
  ONLINE_TIME_PER_HOUR: ONLINE_TIME_AP.STANDARD,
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
// Hourly online reward limits (single source of truth — AP_LIMITS below
// and the atomic claim filter both read these; do not hardcode 55/12
// anywhere else).
const ONLINE_TIME_COOLDOWN_MS = 55 * 60 * 1000;
const ONLINE_TIME_MAX_PER_DAY = 12;
const AP_LIMITS = {
  ONLINE_TIME_PER_HOUR: { cooldownMs: ONLINE_TIME_COOLDOWN_MS, maxPerDay: ONLINE_TIME_MAX_PER_DAY },
  SHOUT_POSTED: { cooldownMs: 0, maxPerDay: 0 }, // no daily cap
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

// ── Hourly online reward (Elite-aware, 2026-12-10) ─────────────────────
// One hour online grants Elite 15 AP + 15 Plusses, others 10 AP +
// 10 Plusses. Elite is read from the server-side User doc only — never
// from any client-sent flag — via the shared isPremiumActive() helper.
// Plusses land in the SAME atomic findOneAndUpdate pipeline as the AP
// (same $set stage as ap / balance_ap / totalAp / weeklyAp), so the two
// can never diverge; there is no client-side Plusses grant anywhere
// (the old fake localStorage one was deleted by PR #115).
//
// Concurrency: checkApLimits() above is a friendly pre-check only (it
// reads the ApTransaction log and can race). The AUTHORITY is the atomic
// claim filter in hourlyClaimFilter(): the update applies only while the
// stored lastOnlineHourGrantAt is older than the 55-minute cooldown AND
// today's Dhaka-day grant count is still below 12. Two concurrent calls
// therefore cannot both succeed — the loser's filter no longer matches
// once the winner's write lands — and the winner also stamps the claim
// fields in the same write (hourlyClaimSet), so the next call sees it.
// The ApTransaction log is still written after a successful grant, so
// the pre-check and the claim fields stay in agreement.
function dhakaDayString(now = Date.now()) {
  return new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

// Effective hourly grant for a server-side user doc.
function hourlyGrantFor(userDoc) {
  const isElite = isPremiumActive(userDoc);
  return {
    isElite,
    ap: isElite ? ONLINE_TIME_AP.ELITE : ONLINE_TIME_AP.STANDARD,
    plusses: isElite ? ONLINE_TIME_PLUSSES.ELITE : ONLINE_TIME_PLUSSES.STANDARD,
    // XP is flat: Elite and standard both earn 5 XP/hour (only the
    // AP/Plusses rates are Elite-boosted).
    xp: ONLINE_XP_PER_HOUR,
  };
}

// Atomic claim filter: cooldown + daily cap, evaluated at write time.
// `today` is the Asia/Dhaka YYYY-MM-DD of the grant.
function hourlyClaimFilter(userId, now, today) {
  return {
    id: userId,
    $and: [
      { $or: [
        { lastOnlineHourGrantAt: { $exists: false } },
        { lastOnlineHourGrantAt: null },
        { lastOnlineHourGrantAt: { $lt: now - ONLINE_TIME_COOLDOWN_MS } },
      ] },
      { $or: [
        { onlineHourGrantDay: { $ne: today } },
        { onlineHourGrantsToday: { $exists: false } },
        { onlineHourGrantsToday: null },
        { onlineHourGrantsToday: { $lt: ONLINE_TIME_MAX_PER_DAY } },
      ] },
    ],
  };
}

// Pipeline $set additions for an hourly grant: Plusses (+ lifetime
// total_plusses mirror, same as totalAp is for AP) and the claim stamp
// (last grant time + today counter, resetting on a new Dhaka day).
// Merged into the same $set stage as the AP fields — one atomic write.
function hourlyClaimSet(now, today, plussesDelta, xpDelta = ONLINE_XP_PER_HOUR) {
  return {
    // +5 XP in the same atomic write — the claim filter above is what
    // makes it idempotent (cooldown + 12/day cap at write time).
    ...xpGrantSet(xpDelta),
    plusses: { $add: [{ $ifNull: ['$plusses', 0] }, plussesDelta] },
    total_plusses: { $add: [{ $ifNull: ['$total_plusses', 0] }, plussesDelta] },
    lastOnlineHourGrantAt: now,
    onlineHourGrantDay: today,
    onlineHourGrantsToday: {
      $cond: [
        { $eq: ['$onlineHourGrantDay', today] },
        { $add: [{ $ifNull: ['$onlineHourGrantsToday', 0] }, 1] },
        1,
      ],
    },
  };
}

// Why an hourly grant was refused by the atomic filter, from the stored
// claim fields (authoritative). Returns the 429 message, or null if the
// stored state looks grantable (caller then falls back to the log check).
function hourlyRefusalReason(userDoc, now, today) {
  if (!userDoc) return null;
  const last = userDoc.lastOnlineHourGrantAt;
  if (typeof last === 'number' && now - last < ONLINE_TIME_COOLDOWN_MS) {
    return 'Cooldown active for ONLINE_TIME_PER_HOUR. Please wait before earning AP from this action again.';
  }
  if (userDoc.onlineHourGrantDay === today
    && typeof userDoc.onlineHourGrantsToday === 'number'
    && userDoc.onlineHourGrantsToday >= ONLINE_TIME_MAX_PER_DAY) {
    return `Daily limit reached for ONLINE_TIME_PER_HOUR (${ONLINE_TIME_MAX_PER_DAY}/day).`;
  }
  return null;
}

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
    // AP delete-reversal (2026-12-11): optional sourceId labels the
    // transaction row with the content id (shout id for SHOUT_POSTED), so
    // a later delete can tie its deduction to this exact grant. It never
    // influences the amount — the delta still comes from AP_RULES alone.
    const sourceId = typeof req.body.sourceId === 'string' && req.body.sourceId.length > 0 && req.body.sourceId.length <= 128
      ? req.body.sourceId
      : undefined;

    if (!actionType || !Object.prototype.hasOwnProperty.call(AP_RULES, actionType)) {
      return res.status(400).json({ error: 'Invalid or missing actionType.' });
    }
    const userId = req.user.id;
    const isHourly = actionType === 'ONLINE_TIME_PER_HOUR';
    if (isHourly) {
      // Bucket claim only: pays unpaid full hours of today's server
      // online time. No client timer/cooldown can mint a reward.
      const g = await grantEligibleBuckets(userId);
      if (!g.user) return res.status(404).json({ error: 'User not found' });
      if (!g.granted) return res.status(429).json({ error: g.state.capped ? 'Daily hourly online reward limit reached (12/day).' : `Hourly online reward progress: ${g.state.progressMinutes}/60m today.`, hourly: g.state });
      return res.json({ success: true, ...g.reward, hourly: g.state });
    }
    // Hourly grant: Elite-dependent amounts, read from the server-side
    // user doc (never a client flag). Non-hourly actions keep the flat
    // AP_RULES amount. The doc read also feeds the failure diagnosis
    // below if the atomic claim filter refuses the update.
    let amountDelta = AP_RULES[actionType];
    let plussesDelta = 0;
    let xpDelta = 0;
    let isElite = false;
    let hourlyNow = 0;
    let hourlyToday = '';
    if (isHourly) {
      const grantUser = await User.findOne({ id: userId }).lean();
      if (!grantUser) return res.status(404).json({ error: 'User not found' });
      const grant = hourlyGrantFor(grantUser);
      amountDelta = grant.ap;
      plussesDelta = grant.plusses;
      xpDelta = grant.xp;
      isElite = grant.isElite;
      hourlyNow = Date.now();
      hourlyToday = dhakaDayString(hourlyNow);
    }

    // H-3: per-action cooldown + daily cap (checked before any credit).
    // Deductions (negative deltas) are exempt from caps by design.
    // For the hourly grant this is only the friendly pre-check — the
    // atomic claim filter on the update below is the authority.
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
    // `balance_ap`). AP delete-reversal (2026-12-11): a deduction no
    // longer refuses the update when the balance is insufficient — ap /
    // balance_ap clamp at 0 in the pipeline below, and totalAp / todayAp
    // are still reversed by the FULL amount, so a user who already spent
    // the AP keeps the lifetime/today correction.
    // FIX-07: AP deltas are fractional (SHOUT_POSTED +0.3,
    // MAIN_CHAT_POSTED +0.1), and repeated binary-float $inc produced
    // stored values like 15.700000000000001. The update is an
    // aggregation pipeline so every touched balance is $round-ed to 2
    // decimals ATOMICALLY in the same write — no read-modify-write race,
    // and no raw float ever lands in the DB (display formatting alone
    // would only hide the residue, not heal it).
    const filter = isHourly
      ? hourlyClaimFilter(userId, hourlyNow, hourlyToday)
      : { id: userId };

    const round2 = (field) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, amountDelta] }, 2] });
    // Deductions reverse totalAp too (floored at 0); ap/balance_ap clamp
    // at 0 instead of the old $gte filter refusing the whole update.
    const clamp0 = (expr) => ({ $max: [expr, 0] });
    const setStage = amountDelta < 0
      ? { ap: clamp0(round2('ap')), balance_ap: clamp0(round2('balance_ap')), totalAp: clamp0(round2('totalAp')) }
      : { ap: round2('ap'), balance_ap: round2('balance_ap') };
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
    // Hourly grant: Plusses + claim stamp in the SAME pipeline $set as
    // the AP fields — one atomic write, never a separate update.
    if (isHourly) Object.assign(setStage, hourlyClaimSet(hourlyNow, hourlyToday, plussesDelta, xpDelta));

    const updated = await User.findOneAndUpdate(filter, [{ $set: setStage }], { new: true }).lean();

    if (!updated) {
      const exists = await User.findOne({ id: userId }).lean();
      if (!exists) return res.status(404).json({ error: 'User not found' });
      if (isHourly) {
        // The atomic claim filter refused: cooldown hit (incl. a
        // concurrent grant landing first) or the 12/day cap. Diagnose
        // from the stored claim fields; fall back to the log check.
        const reason = hourlyRefusalReason(exists, Date.now(), dhakaDayString())
          || (await checkApLimits(userId, actionType)).error
          || `Cooldown active for ${actionType}. Please wait before earning AP from this action again.`;
        return res.status(429).json({ error: reason });
      }
      return res.status(400).json({ error: 'Insufficient AP balance for this action.' });
    }

    // Log transaction (sourceId labels the grant so a later delete can
    // tie its reversal to this exact item).
    await ApTransaction.create({
      user_id: userId,
      amount_delta: amountDelta,
      action_type: actionType,
      ...(sourceId ? { sourceId } : {}),
      timestamp: Date.now()
    });

    // Template Shop: track AP earned today (Dhaka day) for the identity
    // card's "Today Active Point" box. Positive grants only; best-effort.
    // Delete-reversal: a deduction subtracts the same amount from todayAp.
    if (amountDelta > 0) await recordApEarned(userId, amountDelta);
    if (amountDelta < 0) await recordApDeducted(userId, -amountDelta);

    // Hourly grant: return the server-decided amounts so the client can
    // sync Plusses (and display the real award) without guessing.
    if (isHourly) {
      // Level-up push via the existing path (fire-and-forget).
      notifyLevelUpAfterGrant(userId, updated.points || 0, xpDelta);
      return res.json({
        success: true,
        newBalance: updated.ap,
        newPlusses: updated.plusses || 0,
        newPoints: updated.points || 0,
        apAwarded: amountDelta,
        plussesAwarded: plussesDelta,
        xpAwarded: xpDelta,
        isElite,
      });
    }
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
    // Same sourceId labelling as /adjust (see above): the content id this
    // adjustment belongs to, for delete-reversal lookup. Never affects
    // the amount.
    const sourceId = typeof req.body.sourceId === 'string' && req.body.sourceId.length > 0 && req.body.sourceId.length <= 128
      ? req.body.sourceId
      : undefined;
    const caller = await User.findOne({ id: req.user.id }).lean();
    if (!caller || (caller.role !== 'admin' && caller.role !== 'moderator')) {
      return res.status(403).json({ error: 'Only admins and moderators can adjust another user\'s AP.' });
    }
    const pinCheck = checkStaffPinUnlock(req, caller);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });

    const isHourly = actionType === 'ONLINE_TIME_PER_HOUR';
    if (isHourly) {
      const g = await grantEligibleBuckets(targetUserId);
      if (!g.user) return res.status(404).json({ error: 'Target user not found' });
      if (!g.granted) return res.status(429).json({ error: g.state.capped ? 'Daily hourly online reward limit reached (12/day).' : `Hourly online reward progress: ${g.state.progressMinutes}/60m today.`, hourly: g.state });
      return res.json({ success: true, ...g.reward, hourly: g.state });
    }
    // Hourly grant to the TARGET: same Elite-aware amounts as /adjust,
    // read from the target's server-side doc, with the same cooldown /
    // daily cap (the pre-check + atomic claim filter). Other actions
    // keep the flat AP_RULES amount, as before.
    let amountDelta = AP_RULES[actionType];
    let plussesDelta = 0;
    let xpDelta = 0;
    let isElite = false;
    let hourlyNow = 0;
    let hourlyToday = '';
    if (isHourly) {
      const target = await User.findOne({ id: targetUserId }).lean();
      if (!target) return res.status(404).json({ error: 'Target user not found' });
      const grant = hourlyGrantFor(target);
      amountDelta = grant.ap;
      plussesDelta = grant.plusses;
      xpDelta = grant.xp;
      isElite = grant.isElite;
      hourlyNow = Date.now();
      hourlyToday = dhakaDayString(hourlyNow);
      const limitCheck = await checkApLimits(targetUserId, actionType);
      if (!limitCheck.allowed) {
        return res.status(429).json({ error: limitCheck.error });
      }
    }
    const filter = isHourly
      ? hourlyClaimFilter(targetUserId, hourlyNow, hourlyToday)
      : { id: targetUserId };
    // AP delete-reversal (2026-12-11): no $gte refusal on deductions —
    // ap/balance_ap clamp at 0 in the pipeline below, totalAp/todayAp
    // still reverse the full amount (see /adjust above).
    // FIX-07: same atomic 2-decimal rounding as /adjust above — a
    // fractional delta must never leave a raw float in the DB.
    const round2 = (field) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, amountDelta] }, 2] });
    const clamp0 = (expr) => ({ $max: [expr, 0] });
    const setStage = amountDelta < 0
      ? { ap: clamp0(round2('ap')), balance_ap: clamp0(round2('balance_ap')), totalAp: clamp0(round2('totalAp')) }
      : { ap: round2('ap'), balance_ap: round2('balance_ap') };
    if (amountDelta > 0) {
      setStage.totalAp = round2('totalAp');
      // Wallet audit E14: weeklyAp resets on week rollover (same rule
      // as /adjust above).
      const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
      setStage.weeklyAp = { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, round2('weeklyAp'), amountDelta] };
      setStage.lastWeeklyReset = weekKey;
    }
    // Hourly grant: Plusses + claim stamp in the SAME pipeline $set as
    // the AP fields — one atomic write, never a separate update.
    if (isHourly) Object.assign(setStage, hourlyClaimSet(hourlyNow, hourlyToday, plussesDelta, xpDelta));
    const updated = await User.findOneAndUpdate(filter, [{ $set: setStage }], { new: true }).lean();
    if (!updated) {
      const exists = await User.findOne({ id: targetUserId }).lean();
      if (!exists) return res.status(404).json({ error: 'Target user not found' });
      if (isHourly) {
        const reason = hourlyRefusalReason(exists, Date.now(), dhakaDayString())
          || (await checkApLimits(targetUserId, actionType)).error
          || `Cooldown active for ${actionType}. Please wait before earning AP from this action again.`;
        return res.status(429).json({ error: reason });
      }
      return res.status(400).json({ error: 'Insufficient AP balance for this action.' });
    }
    await ApTransaction.create({
      user_id: targetUserId,
      amount_delta: amountDelta,
      action_type: actionType,
      ...(sourceId ? { sourceId } : {}),
      timestamp: Date.now()
    });
    // Template Shop: same "Today Active Point" tracking as /adjust —
    // a positive grant to the TARGET counts toward the target's today;
    // a deduction subtracts from it.
    if (amountDelta > 0) await recordApEarned(targetUserId, amountDelta);
    if (amountDelta < 0) await recordApDeducted(targetUserId, -amountDelta);
    if (isHourly) {
      notifyLevelUpAfterGrant(targetUserId, updated.points || 0, xpDelta);
      return res.json({
        success: true,
        newBalance: updated.ap,
        newPlusses: updated.plusses || 0,
        newPoints: updated.points || 0,
        apAwarded: amountDelta,
        plussesAwarded: plussesDelta,
        xpAwarded: xpDelta,
        isElite,
      });
    }
    res.json({ success: true, newBalance: updated.ap });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

// Test hooks (harness only): the pure hourly helpers, so the harness can
// unit-check the Elite amounts and the claim filter/set without a DB.
// No route behaviour reads these exports.
module.exports._hourly = {
  hourlyGrantFor,
  hourlyClaimFilter,
  hourlyClaimSet,
  hourlyRefusalReason,
  dhakaDayString,
  ONLINE_TIME_AP,
  ONLINE_TIME_PLUSSES,
  ONLINE_XP_PER_HOUR,
  ONLINE_TIME_COOLDOWN_MS,
  ONLINE_TIME_MAX_PER_DAY,
};
