// Verification process (site-features build, 2026-12-06).
// POST /api/verification/apply {reason} — one pending application at a
// time (409 if one is already pending). Admin approves (sets
// User.isVerified=true) or rejects. Also surfaced in the mod queue as
// kind 'verification'.
const express = require('express');
const router = express.Router();
const Verification = require('../models/Verification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, requireModTool, logAdminAction, notifyUser } = require('../middleware/admin');
const { queueModItem } = require('../utils/moderation');

router.post('/apply', authenticateToken, async (req, res) => {
  try {
    const { reason } = req.body || {};
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'reason is required.' });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (me.isVerified) return res.status(400).json({ error: 'You are already verified.' });
    const pending = await Verification.findOne({ userId: req.user.id, status: 'pending' }).lean();
    if (pending) return res.status(409).json({ error: 'You already have a pending verification application.', application: pending });
    const id = `ver_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const app = await Verification.findOneAndUpdate(
      { id },
      { $set: { id, userId: req.user.id, username: me.username || me.name || '', reason: reason.trim().slice(0, 1000), status: 'pending', createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await queueModItem('verification', id, `Verification application from ${app.username}: "${app.reason.slice(0, 120)}"`, { authorId: req.user.id, source: 'verification' });
    res.json({ success: true, application: app });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const apps = await Verification.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json(apps);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/queue', authenticateToken, requireModTool('verified-review'), async (req, res) => {
  try {
    const apps = await Verification.find({ status: 'pending' }).sort({ createdAt: -1 }).lean();
    res.json(apps);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/approve', authenticateToken, requireModTool('verified-review'), async (req, res) => {
  try {
    const app = await Verification.findOne({ id: req.params.id }).lean();
    if (!app) return res.status(404).json({ error: 'Application not found.' });
    if (app.status !== 'pending') return res.status(409).json({ error: `Application is already ${app.status}.` });
    await Verification.findOneAndUpdate(
      { id: app.id },
      { $set: { status: 'approved', reviewedBy: req.user.id, reviewedByName: req.adminUser?.name || req.adminUser?.username || 'Admin', reviewedAt: Date.now() } }
    );
    await User.findOneAndUpdate({ id: app.userId }, { $set: { isVerified: true, verifiedBlueApplied: true, verifiedBlueSince: Date.now() } });
    const ModQueue = require('../models/ModQueue');
    await ModQueue.findOneAndUpdate(
      { kind: 'verification', refId: app.id, status: 'pending' },
      { $set: { status: 'resolved', resolvedBy: req.user.id, resolvedAt: Date.now() } }
    );
    await notifyUser(app.userId, 'Your verification application was approved — you are now a verified member! 🎉');
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Verification Approved', targetId: app.userId, targetType: 'user',
      details: app.username || '',
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/reject', authenticateToken, requireModTool('verified-review'), async (req, res) => {
  try {
    const { note } = req.body || {};
    const app = await Verification.findOne({ id: req.params.id }).lean();
    if (!app) return res.status(404).json({ error: 'Application not found.' });
    if (app.status !== 'pending') return res.status(409).json({ error: `Application is already ${app.status}.` });
    await Verification.findOneAndUpdate(
      { id: app.id },
      { $set: { status: 'rejected', reviewedBy: req.user.id, reviewedByName: req.adminUser?.name || req.adminUser?.username || 'Admin', reviewedAt: Date.now(), note: note || '' } }
    );
    const ModQueue = require('../models/ModQueue');
    await ModQueue.findOneAndUpdate(
      { kind: 'verification', refId: app.id, status: 'pending' },
      { $set: { status: 'dismissed', resolvedBy: req.user.id, resolvedAt: Date.now(), note: note || '' } }
    );
    await notifyUser(app.userId, `Your verification application was rejected. ${note || ''}`);
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Verification Rejected', targetId: app.userId, targetType: 'user',
      details: note || '',
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
