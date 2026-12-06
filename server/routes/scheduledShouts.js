// User-scheduled shouts (site-features build, 2026-12-06).
// POST /api/scheduled-shouts {text, publishAt} — publishAt must be in
// the future, max 30 days out. Due items are published as Shouts by the
// shared 60s due-runner in server/index.js.
const express = require('express');
const router = express.Router();
const ScheduledShout = require('../models/ScheduledShout');
const { authenticateToken } = require('../middleware/auth');

const MAX_DAYS = 30;
const MAX_LENGTH = 2000;

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { text, publishAt } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text is required.' });
    }
    if (text.length > MAX_LENGTH) {
      return res.status(400).json({ error: `text must be at most ${MAX_LENGTH} characters.` });
    }
    const at = Number(publishAt);
    if (!Number.isFinite(at)) return res.status(400).json({ error: 'publishAt (epoch ms) is required.' });
    if (at <= Date.now()) return res.status(400).json({ error: 'publishAt must be in the future.' });
    if (at > Date.now() + MAX_DAYS * 24 * 3600 * 1000) {
      return res.status(400).json({ error: `publishAt must be within ${MAX_DAYS} days.` });
    }
    const id = `ss_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const item = await ScheduledShout.findOneAndUpdate(
      { id },
      { $set: { id, userId: req.user.id, text: text.trim(), publishAt: at, status: 'pending', createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, item });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const items = await ScheduledShout.find({ userId: req.user.id }).sort({ publishAt: -1 }).lean();
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const item = await ScheduledShout.findOne({ id: req.params.id }).lean();
    if (!item) return res.status(404).json({ error: 'Scheduled shout not found.' });
    if (item.userId !== req.user.id) {
      return res.status(403).json({ error: 'Only the owner can delete a scheduled shout.' });
    }
    if (item.status !== 'pending') {
      return res.status(409).json({ error: 'Only pending scheduled shouts can be deleted.' });
    }
    await ScheduledShout.findOneAndDelete({ id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
