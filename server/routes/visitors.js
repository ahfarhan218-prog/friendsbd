// Profile visitors (site-features build, 2026-12-06).
// POST /api/visitors/:userId/visit records a visit, deduped per
// viewer+day (Asia/Dhaka). Ghost-mode viewers are recorded as 'hidden'
// (identity never stored) so the owner sees "Hidden"; self-visits are
// never recorded. GET /me lists recent visitors.
const express = require('express');
const router = express.Router();
const ProfileVisit = require('../models/ProfileVisit');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

router.post('/:userId/visit', authenticateToken, async (req, res) => {
  try {
    const profileUserId = req.params.userId;
    if (profileUserId === req.user.id) {
      return res.json({ success: true, recorded: false, reason: 'self' });
    }
    const profile = await User.findOne({ id: profileUserId }).lean();
    if (!profile) return res.status(404).json({ error: 'User not found.' });
    const viewer = await User.findOne({ id: req.user.id }).lean();
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const visitorId = viewer?.ghostMode ? 'hidden' : req.user.id;
    const id = `vis_${profileUserId}_${visitorId}_${day}`;
    const visit = await ProfileVisit.findOneAndUpdate(
      { id },
      { $setOnInsert: { id, visitorId, profileUserId, day, visitedAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, recorded: true, visit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', authenticateToken, async (req, res) => {
  try {
    const visits = await ProfileVisit.find({ profileUserId: req.user.id })
      .sort({ visitedAt: -1 }).limit(50).lean();
    const ids = [...new Set(visits.filter(v => v.visitorId !== 'hidden').map(v => v.visitorId))];
    const users = await User.find({ id: { $in: ids } }).lean().select('id username name avatar');
    const byId = new Map(users.map(u => [u.id, u]));
    res.json(visits.map(v => {
      if (v.visitorId === 'hidden') {
        return { userId: 'hidden', username: 'Hidden', visitedAt: v.visitedAt };
      }
      const u = byId.get(v.visitorId);
      return { userId: v.visitorId, username: u?.username || u?.name || v.visitorId, avatar: u?.avatar, visitedAt: v.visitedAt };
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
