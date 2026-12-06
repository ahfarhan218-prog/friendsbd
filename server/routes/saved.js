// Saved posts (site-features build, 2026-12-06).
const express = require('express');
const router = express.Router();
const SavedItem = require('../models/SavedItem');
const { authenticateToken } = require('../middleware/auth');

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { kind, targetId } = req.body || {};
    if (!['shout', 'forum', 'photo'].includes(kind)) {
      return res.status(400).json({ error: "kind must be 'shout', 'forum' or 'photo'." });
    }
    if (!targetId || typeof targetId !== 'string') {
      return res.status(400).json({ error: 'targetId is required.' });
    }
    const existing = await SavedItem.findOne({ userId: req.user.id, kind, targetId }).lean();
    if (existing) return res.status(409).json({ error: 'Already saved.', saved: existing });
    const id = `sv_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const saved = await SavedItem.findOneAndUpdate(
      { id },
      { $set: { id, userId: req.user.id, kind, targetId, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.status(201).json({ success: true, saved });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Already saved.' });
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const saved = await SavedItem.findOne({ id: req.params.id }).lean();
    if (!saved) return res.status(404).json({ error: 'Saved item not found.' });
    if (saved.userId !== req.user.id) {
      return res.status(403).json({ error: 'Only the owner can remove a saved item.' });
    }
    await SavedItem.findOneAndDelete({ id: req.params.id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const items = await SavedItem.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json(items);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
