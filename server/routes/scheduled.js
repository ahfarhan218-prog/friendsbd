// Scheduled announcements (site-features build, 2026-12-06).
// POST /api/scheduled {text, publishAt, kind} — admin or
// `announcement.post` holder. The shared 60s due-runner in
// server/index.js publishes due rows (kind 'announcement' as an
// Announcement + a shout; kind 'shout' as a shout).
const express = require('express');
const router = express.Router();
const ScheduledItem = require('../models/ScheduledItem');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, requireModTool, logAdminAction } = require('../middleware/admin');

router.post('/', authenticateToken, requireModTool('announcement', ['announcement.post']), async (req, res) => {
  try {
    const { text, publishAt, kind } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text is required.' });
    }
    if (text.length > 10000) return res.status(400).json({ error: 'text is too long (max 10000 characters).' });
    const at = Number(publishAt);
    if (!Number.isFinite(at)) return res.status(400).json({ error: 'publishAt (epoch ms) is required.' });
    if (at <= Date.now()) return res.status(400).json({ error: 'publishAt must be in the future.' });
    if (kind !== undefined && !['announcement', 'shout'].includes(kind)) {
      return res.status(400).json({ error: "kind must be 'announcement' or 'shout'." });
    }
    const id = `sched_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const item = await ScheduledItem.findOneAndUpdate(
      { id },
      { $set: { id, text: text.trim(), kind: kind || 'announcement', publishAt: at, status: 'pending', createdBy: req.user.id, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Scheduled Announcement Created', targetId: id, targetType: 'scheduled',
      details: `${item.kind} at ${new Date(at).toISOString()}: ${text.trim().slice(0, 120)}`,
    });
    res.json({ success: true, item });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/', authenticateToken, requireModTool('announcement', ['announcement.post']), async (req, res) => {
  try {
    const items = await ScheduledItem.find({}).sort({ publishAt: -1 }).limit(200).lean();
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', authenticateToken, requireModTool('announcement', ['announcement.post']), async (req, res) => {
  try {
    const item = await ScheduledItem.findOne({ id: req.params.id }).lean();
    if (!item) return res.status(404).json({ error: 'Scheduled item not found.' });
    if (item.status !== 'pending') {
      return res.status(409).json({ error: 'Only pending scheduled items can be deleted.' });
    }
    await ScheduledItem.findOneAndDelete({ id: req.params.id });
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Scheduled Announcement Deleted', targetId: item.id, targetType: 'scheduled',
      details: item.text.slice(0, 120),
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
