// Mute / block (site-features build, 2026-12-06).
// Enforcement lives in the readers: blocked/muted users' shouts are
// excluded from the viewer's GET /api/shouts feed, and blocked users
// cannot DM the blocker (routes/messages.js).
const express = require('express');
const router = express.Router();
const Block = require('../models/Block');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

router.post('/', authenticateToken, async (req, res) => {
  try {
    const { targetUserId, kind } = req.body || {};
    if (!targetUserId || typeof targetUserId !== 'string') {
      return res.status(400).json({ error: 'targetUserId is required.' });
    }
    if (!['mute', 'block'].includes(kind)) {
      return res.status(400).json({ error: "kind must be 'mute' or 'block'." });
    }
    if (targetUserId === req.user.id) {
      return res.status(400).json({ error: 'You cannot mute or block yourself.' });
    }
    const target = await User.findOne({ id: targetUserId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const existing = await Block.findOne({ userId: req.user.id, targetUserId }).lean();
    if (existing) return res.status(409).json({ error: 'Already muted/blocked.', block: existing });
    const id = `blk_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const block = await Block.findOneAndUpdate(
      { id },
      { $set: { id, userId: req.user.id, targetUserId, kind, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, block });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'Already muted/blocked.' });
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:targetUserId', authenticateToken, async (req, res) => {
  try {
    const block = await Block.findOneAndDelete({ userId: req.user.id, targetUserId: req.params.targetUserId }).lean();
    if (!block) return res.status(404).json({ error: 'No mute/block found for that user.' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const blocks = await Block.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean();
    res.json(blocks);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
