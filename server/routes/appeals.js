// Ban appeals (Phase 1, 2026-12-01).
// POST is open to BANNED users: authenticateToken rejects banned
// accounts, so this route verifies the JWT + tokenVersion itself (same
// revocation rule) but does NOT reject isBanned — otherwise a banned user
// could never appeal. Only currently-banned users may file, and only one
// pending appeal per user. GET/PATCH are admin-only; approving unbans the
// user and resets strikes to 0 (and revokes their old sessions via a
// tokenVersion bump, so they must log in again).
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const Appeal = require('../models/Appeal');
const User = require('../models/User');
const { authenticateToken, JWT_SECRET } = require('../middleware/auth');
const { requireModTool, logAdminAction, notifyUser } = require('../middleware/admin');
const { isPremiumActive } = require('../utils/membership');
const { queueModItem } = require('../utils/moderation');

// Like authenticateToken, minus the isBanned rejection.
function authenticateTokenAllowBanned(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Authentication required. Please log in.' });
  jwt.verify(token, JWT_SECRET, async (err, decoded) => {
    if (err) return res.status(403).json({ error: 'Invalid authentication token.' });
    if (decoded.purpose && decoded.purpose !== 'ban-appeal') {
      return res.status(403).json({ error: 'Invalid authentication token.' });
    }
    try {
      const dbUser = await User.findOne({ id: decoded.id }).lean();
      if (!dbUser) return res.status(401).json({ error: 'Account no longer exists. Please log in again.' });
      if ((decoded.tv ?? 0) !== (dbUser.tokenVersion ?? 0)) {
        return res.status(401).json({ error: 'Session revoked. Please log in again.', code: 'SESSION_REVOKED' });
      }
      req.user = decoded;
      req.dbUser = dbUser;
      next();
    } catch (dbErr) {
      return res.status(500).json({ error: 'Authentication check failed. Please try again.' });
    }
  });
}

// POST /api/appeals — banned user files an appeal. { reason }
router.post('/', authenticateTokenAllowBanned, async (req, res) => {
  try {
    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'reason is required.' });
    }
    const user = req.dbUser;
    if (!user.isBanned) {
      return res.status(400).json({ error: 'Only banned users can file an appeal.' });
    }
    const pending = await Appeal.findOne({ userId: req.user.id, status: 'pending' }).lean();
    if (pending) {
      return res.status(409).json({ error: 'You already have a pending appeal.', appeal: pending });
    }
    // findOneAndUpdate upsert — Appeal.create() (which calls save()
    // internally) does not work with this model's {_id: false} schema,
    // so every appeal POST threw a 500 and the appeal was never saved.
    // Same proven pattern as Activity (PR #48) and Shout.
    //
    // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────
    // Priority: an appeal filed by an ACTIVE Elite member is flagged
    // priority=true on the appeal AND queued into the mod queue (which
    // sorts priority first). Derived from the appellant's live Elite
    // status — never from the request body.
    const appealDoc = {
      id: `apl_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId: req.user.id,
      username: user.username || user.name || '',
      reason: reason.trim(),
      priority: isPremiumActive(user),
      status: 'pending',
    };
    const appeal = await Appeal.findOneAndUpdate(
      { id: appealDoc.id },
      { $set: appealDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    // Queue the appeal for moderator review (kind 'appeal' — the
    // mod-queue action handler already approves/rejects it).
    await queueModItem('appeal', appealDoc.id, `Ban appeal from ${appealDoc.username}: "${appealDoc.reason.slice(0, 120)}"`, {
      reportedBy: req.user.id,
      source: 'appeal',
    });
    res.json({ success: true, appeal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/appeals — staff with the ban-appeal-review tool (or the
// legacy appeal.review power). ?status=pending|approved|rejected
router.get('/', authenticateToken, requireModTool('ban-appeal-review', ['appeal.review']), async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) {
      if (!['pending', 'approved', 'rejected'].includes(req.query.status)) {
        return res.status(400).json({ error: 'Invalid status filter.' });
      }
      filter.status = req.query.status;
    }
    const appeals = await Appeal.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json(appeals);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/appeals/:id — staff with the ban-appeal-review tool (or
// the legacy appeal.review power). { status: 'approved' | 'rejected', note? }
// Approved -> unban + reset strikes to 0 + revoke old sessions (tokenVersion
// bump) + notify. Rejected -> notify only. Only pending appeals can be decided.
router.patch('/:id', authenticateToken, requireModTool('ban-appeal-review', ['appeal.review']), async (req, res) => {
  try {
    const { status, note } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: "status must be 'approved' or 'rejected'." });
    }
    const appeal = await Appeal.findOne({ id: req.params.id });
    if (!appeal) return res.status(404).json({ error: 'Appeal not found.' });
    if (appeal.status !== 'pending') {
      return res.status(409).json({ error: `Appeal already ${appeal.status}.`, appeal });
    }
    const admin = req.adminUser;
    appeal.status = status;
    appeal.reviewedBy = req.user.id;
    appeal.reviewedByName = admin?.name || admin?.username || 'Admin';
    appeal.reviewedAt = Date.now();
    appeal.reviewNote = typeof note === 'string' ? note : '';
    await appeal.save();

    if (status === 'approved') {
      await User.findOneAndUpdate(
        { id: appeal.userId },
        { $set: { isBanned: false, strikes: 0 }, $inc: { tokenVersion: 1 } }
      );
      await notifyUser(appeal.userId, 'Your ban appeal was approved. Your account has been unbanned — please log in again.');
    } else {
      await notifyUser(appeal.userId, `Your ban appeal was rejected.${appeal.reviewNote ? ` Admin note: ${appeal.reviewNote}` : ''}`);
    }
    await logAdminAction({
      byId: req.user.id, byName: appeal.reviewedByName,
      action: status === 'approved' ? 'Appeal Approved — User Unbanned' : 'Appeal Rejected',
      targetId: appeal.userId, targetType: 'user',
      details: `appeal ${appeal.id}: ${appeal.reviewNote || ''}`,
    });
    res.json({ success: true, appeal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
