// ── Verified app (2026-12-13) ───────────────────────────────────────
// Blue Tick + Gold Tick. Rules (user-final):
//   Blue 50 RP / ৳30, Gold 100 RP / ৳50, bought ticks last 30 days.
//   Blue by application + Admin approval = NO expiry.
//   Gold holders: 50% off site purchases (server-side, utils/
//   verifiedTick.js goldDiscountedPrice) — small text in UI only.
//   Admin can remove a tick with a warning/reason; user is notified.
// NOTE: legacy User.isVerified (email verification + old verification
// approvals + seeds) is NOT the tick authority and is never touched here.
// Prices are server constants — the client sends only tick + currency.
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction, notifyUser } = require('../middleware/admin');
const vt = require('../utils/verifiedTick');
const { recordRpHistory } = require('../utils/rpHistory');

const adminName = (req) => (req.adminUser && (req.adminUser.name || req.adminUser.username)) || 'Admin';

// GET /api/verified/me — own tick status, application, prices, balances.
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    res.json(vt.tickStatus(me));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/verified/apply {reason} — apply for the Blue Tick.
router.post('/apply', authenticateToken, async (req, res) => {
  try {
    const reason = typeof (req.body && req.body.reason) === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 10) {
      return res.status(400).json({ error: 'Please write a short reason (at least 10 characters).' });
    }
    if (reason.length > 500) {
      return res.status(400).json({ error: 'Reason is too long (max 500 characters).' });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (me.verifiedBlueApplied) {
      return res.status(409).json({ error: 'You already have the Blue Tick from an approved application.' });
    }
    if (me.verifiedApplication && me.verifiedApplication.status === 'pending') {
      return res.status(409).json({ error: 'Your application is already pending review.' });
    }
    const now = Date.now();
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, verifiedBlueApplied: { $ne: true }, 'verifiedApplication.status': { $ne: 'pending' } },
      {
        $set: {
          verifiedApplication: { status: 'pending', reason, appliedAt: now },
        },
      },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Your application is already pending review.' });
    res.json({ success: true, ...vt.tickStatus(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/verified/buy {tick: 'blue'|'gold', currency: 'rp'|'taka'}
// Atomic debit + tick grant in ONE conditional update: the balance
// guard and the tick write land together, so a concurrent double-buy
// can never overdraft. Renewal extends from the current expiry of the
// same tick. Buying Blue while Gold is active is refused (Gold is the
// higher tick; an applied Blue underneath is preserved untouched).
router.post('/buy', authenticateToken, async (req, res) => {
  try {
    const tick = req.body && req.body.tick;
    const currency = req.body && req.body.currency;
    if (tick !== 'blue' && tick !== 'gold') {
      return res.status(400).json({ error: 'Choose a tick: blue or gold.' });
    }
    if (currency !== 'rp' && currency !== 'taka') {
      return res.status(400).json({ error: 'Choose a currency: rp or taka.' });
    }
    const price = vt.TICK_PRICES[tick][currency];
    const field = currency === 'rp' ? 'reputation_points' : 'balance_taka';
    const now = Date.now();

    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    const active = vt.boughtActive(me, now);
    if (tick === 'blue' && me.verifiedBlueApplied) {
      return res.status(409).json({ error: 'You already have the Blue Tick with no expiry — no need to buy it.' });
    }
    if (tick === 'blue' && active && active.type === 'gold') {
      return res.status(409).json({ error: 'Your Gold Tick is active — it is higher than Blue.' });
    }
    const base = active && active.type === tick ? Math.max(now, active.expiresAt) : now;
    const expiresAt = base + vt.TICK_DURATION_MS;
    const since = active && active.type === tick ? (active.since || now) : now;

    const updated = await User.findOneAndUpdate(
      { id: req.user.id, [field]: { $gte: price } },
      {
        $inc: { [field]: -price },
        $set: {
          verifiedBought: { type: tick, since, expiresAt },
        },
      },
      { new: true }
    ).lean();
    if (!updated) {
      return res.status(400).json({
        error: currency === 'rp'
          ? `Insufficient Reputation Points. This tick costs ${price} RP.`
          : `Insufficient Taka balance. This tick costs ৳${price}.`,
      });
    }
    if (currency === 'rp') {
      await recordRpHistory({
        userId: req.user.id, amount: -price, sourceType: 'verified_tick',
        reason: `${tick === 'gold' ? 'Gold' : 'Blue'} Tick purchase (30 days)`, actorName: 'System',
        balanceAfter: updated.reputation_points, referenceId: `verified:${tick}:${expiresAt}`,
        idempotencyKey: `verified:${req.user.id}:${tick}:${expiresAt}`,
      });
    }
    res.json({
      success: true,
      tick,
      currency,
      charged: price,
      expiresAt,
      ...vt.tickStatus(updated),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Admin ────────────────────────────────────────────────────────────
// GET /api/verified/admin/applications — pending Blue applications.
router.get('/admin/applications', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const users = await User.find({ 'verifiedApplication.status': 'pending' })
      .sort({ 'verifiedApplication.appliedAt': 1 })
      .select('id name username avatar userId role verifiedApplication verifiedBlueApplied verifiedBought createdAt')
      .lean();
    res.json(users.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      avatar: u.avatar,
      userId: u.userId,
      role: u.role,
      tick: vt.effectiveTick(u),
      reason: (u.verifiedApplication && u.verifiedApplication.reason) || '',
      appliedAt: (u.verifiedApplication && u.verifiedApplication.appliedAt) || null,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/verified/admin/applications/:userId/approve
router.post('/admin/applications/:userId/approve', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const targetId = req.params.userId;
    if (targetId === req.user.id) {
      return res.status(403).json({ error: 'You cannot approve your own application.' });
    }
    const now = Date.now();
    const updated = await User.findOneAndUpdate(
      { id: targetId, 'verifiedApplication.status': 'pending' },
      {
        $set: {
          verifiedBlueApplied: true,
          verifiedBlueSince: now,
          'verifiedApplication.status': 'approved',
          'verifiedApplication.reviewedBy': req.user.id,
          'verifiedApplication.reviewedAt': now,
          'verifiedApplication.rejectReason': '',
        },
      },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'No pending application for this user.' });
    await logAdminAction({
      byId: req.user.id, byName: adminName(req),
      action: 'Verified Blue Approved', targetId, targetType: 'user',
      details: 'Blue Tick application approved (no expiry)',
    });
    await notifyUser(targetId, '✔️ Your Blue Tick application was approved! Your Blue Tick has no expiry date.', '/verified');
    res.json({ success: true, userId: targetId, tick: vt.effectiveTick(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/verified/admin/applications/:userId/reject {reason}
router.post('/admin/applications/:userId/reject', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const targetId = req.params.userId;
    if (targetId === req.user.id) {
      return res.status(403).json({ error: 'You cannot review your own application.' });
    }
    const reason = typeof (req.body && req.body.reason) === 'string' ? req.body.reason.trim() : '';
    if (!reason) return res.status(400).json({ error: 'A reject reason is required.' });
    const now = Date.now();
    const updated = await User.findOneAndUpdate(
      { id: targetId, 'verifiedApplication.status': 'pending' },
      {
        $set: {
          'verifiedApplication.status': 'rejected',
          'verifiedApplication.reviewedBy': req.user.id,
          'verifiedApplication.reviewedAt': now,
          'verifiedApplication.rejectReason': reason.slice(0, 500),
        },
      },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'No pending application for this user.' });
    await logAdminAction({
      byId: req.user.id, byName: adminName(req),
      action: 'Verified Blue Rejected', targetId, targetType: 'user',
      details: reason.slice(0, 500),
    });
    await notifyUser(targetId, `Your Blue Tick application was rejected. Reason: ${reason.slice(0, 500)}`, '/verified');
    res.json({ success: true, userId: targetId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/verified/admin/holders — everyone with an effective tick,
// for the Admin Panel remove list.
router.get('/admin/holders', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const now = Date.now();
    const users = await User.find({
      $or: [
        { verifiedBlueApplied: true },
        { 'verifiedBought.expiresAt': { $gt: now } },
      ],
    }).select('id name username avatar userId role verifiedBlueApplied verifiedBlueSince verifiedBought').lean();
    res.json(users.map((u) => ({
      id: u.id,
      name: u.name,
      username: u.username,
      avatar: u.avatar,
      userId: u.userId,
      role: u.role,
      tick: vt.effectiveTick(u, now),
      blueApplied: !!u.verifiedBlueApplied,
      bought: u.verifiedBought && u.verifiedBought.expiresAt > now
        ? { type: u.verifiedBought.type, expiresAt: u.verifiedBought.expiresAt }
        : null,
    })).filter((u) => u.tick));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/verified/admin/remove/:userId {reason} — remove the tick
// (applied Blue AND any bought tick) with a warning to the user.
router.post('/admin/remove/:userId', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const targetId = req.params.userId;
    const reason = typeof (req.body && req.body.reason) === 'string' ? req.body.reason.trim() : '';
    if (!reason) return res.status(400).json({ error: 'A removal reason (warning) is required.' });
    const target = await User.findOne({ id: targetId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (!vt.effectiveTick(target)) {
      return res.status(409).json({ error: 'This user has no active tick to remove.' });
    }
    const now = Date.now();
    const updated = await User.findOneAndUpdate(
      { id: targetId },
      {
        $set: {
          verifiedBlueApplied: false,
          verifiedRemoved: { at: now, by: req.user.id, reason: reason.slice(0, 500) },
        },
        $unset: { verifiedBought: '', verifiedBlueSince: '' },
      },
      { new: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: adminName(req),
      action: 'Verified Tick Removed', targetId, targetType: 'user',
      details: reason.slice(0, 500),
    });
    await notifyUser(
      targetId,
      `⚠️ Warning: your Verified tick was removed by an Admin. Reason: ${reason.slice(0, 500)}`,
      '/verified'
    );
    res.json({ success: true, userId: targetId, tick: vt.effectiveTick(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
