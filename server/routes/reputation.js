const express = require('express');
const router = express.Router();
const User = require('../models/User');
const ReputationLog = require('../models/ReputationLog');
const { authenticateToken } = require('../middleware/auth');
const { checkStaffPinUnlock } = require('../utils/staffPin');

const REPUTATION_RULES = {
  shout_like:     { points: 1,  desc: 'Received a like on shout' },
  forum_post:     { points: 2,  desc: 'Created a forum post' },
  quiz_perfect:   { points: 5,  desc: 'Perfect quiz score' },
  game_win:       { points: 3,  desc: 'Won a game' },
  referral:       { points: 10, desc: 'Referred a new user' },
  daily_login:    { points: 1,  desc: 'Daily login bonus' },
};

// GET /api/reputation/:userId - Get reputation history for a user
router.get('/:userId', async (req, res) => {
  try {
    const logs = await ReputationLog.find({ userId: req.params.userId })
      .sort({ createdAt: -1 }).limit(50);
    const user = await User.findOne({ id: req.params.userId }).select('reputation_points total_rp');
    res.json({ logs, reputation_points: user?.reputation_points || 0, total_rp: user?.total_rp || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reputation/award - Award reputation points. ADMIN ONLY.
//
// Security: `sourceId` was never verified against a real event, so the
// old self-award path was self-farmable (invent sourceIds, collect RP)
// — closed 2026-12-13 under the manual-RP rule. Now only a DB-role
// admin may call this, only to award ANOTHER user (never themselves);
// dedupe by (userId, action, sourceId) is kept. There is no client
// caller; server-side events award through their own routes.
router.post('/award', authenticateToken, async (req, res) => {
  try {
    const { userId, action, source, sourceId } = req.body;
    if (!userId || typeof userId !== 'string') return res.status(400).json({ error: 'userId required.' });
    if (!action) return res.status(400).json({ error: 'action required.' });
    if (!sourceId || typeof sourceId !== 'string') {
      return res.status(400).json({ error: 'sourceId is required: awards must reference the verifiable event that earned them.' });
    }

    const rule = REPUTATION_RULES[action];
    if (!rule) return res.status(400).json({ error: 'Unknown reputation action.' });

    if (userId === req.user.id) {
      return res.status(403).json({ error: 'You cannot award reputation to yourself.' });
    }
    const caller = await User.findOne({ id: req.user.id }).lean();
    if (!caller || caller.role !== 'admin') {
      return res.status(403).json({ error: 'Only an admin can award reputation.' });
    }
    const pinCheck = checkStaffPinUnlock(req, caller);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });


    // Dedupe by (userId, action, sourceId): one award per source event.
    const exists = await ReputationLog.findOne({ userId, action, sourceId });
    if (exists) return res.json({ success: true, alreadyAwarded: true, log: exists });

    const credited = await User.findOneAndUpdate(
      { id: userId },
      { $inc: { reputation_points: rule.points, total_rp: rule.points } },
      { new: true }
    ).lean();
    if (!credited) return res.status(404).json({ error: 'User not found.' });

    const log = new ReputationLog({
      userId,
      action,
      points: rule.points,
      source: source || action,
      sourceId,
      description: rule.desc,
      actorId: req.user.id,
      actorName: caller.name || caller.username || 'Admin',
      balanceAfter: credited.reputation_points,
      referenceId: sourceId,
      idempotencyKey: `reputation-award:${userId}:${action}:${sourceId}`,
    });
    try {
      await log.save();
    } catch (logErr) {
      // Concurrent duplicate award: history row already exists, so
      // roll this credit back — RP and history stay exactly once.
      await User.findOneAndUpdate(
        { id: userId },
        { $inc: { reputation_points: -rule.points, total_rp: -rule.points } }
      );
      if (logErr && logErr.code === 11000) {
        return res.json({ success: true, alreadyAwarded: true });
      }
      throw logErr;
    }

    res.json({ success: true, alreadyAwarded: false, points: rule.points, log });
  } catch (err) {
    // A duplicate-key error from a concurrent duplicate award is the same
    // "already awarded" outcome, not a 500.
    if (err && err.code === 11000) {
      return res.json({ success: true, alreadyAwarded: true });
    }
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
