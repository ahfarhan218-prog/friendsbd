// Memories (site-features build, 2026-12-06).
// GET /api/memories/mine — the caller's shouts + photos from the same
// month/day in previous years, newest first.
const express = require('express');
const router = express.Router();
const Shout = require('../models/Shout');
const Photo = require('../models/Photo');
const { authenticateToken } = require('../middleware/auth');

router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const now = new Date();
    const month = now.getMonth();
    const day = now.getDate();
    const year = now.getFullYear();
    const [shouts, photos] = await Promise.all([
      Shout.find({ userId: req.user.id, status: { $ne: 'pending' } }).sort({ timestamp: -1 }).limit(500).lean(),
      Photo.find({ uploadedBy: req.user.id }).sort({ timestamp: -1 }).limit(200).lean(),
    ]);
    const memories = [];
    for (const s of shouts) {
      const d = new Date(s.timestamp || 0);
      if (d.getMonth() === month && d.getDate() === day && d.getFullYear() < year) {
        memories.push({ kind: 'shout', id: s.id, text: s.content, createdAt: s.timestamp, yearsAgo: year - d.getFullYear() });
      }
    }
    for (const p of photos) {
      const d = new Date(p.timestamp || 0);
      if (d.getMonth() === month && d.getDate() === day && d.getFullYear() < year) {
        memories.push({ kind: 'photo', id: p.id, image: p.url, text: p.caption || '', createdAt: p.timestamp, yearsAgo: year - d.getFullYear() });
      }
    }
    memories.sort((a, b) => b.createdAt - a.createdAt);
    res.json(memories);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
