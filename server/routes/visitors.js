// Profile visitors (site-features build, 2026-12-06; Elite-gated 2026-12-09).
// POST /api/visitors/:userId/visit records a visit, deduped per
// viewer+day (Asia/Dhaka). Ghost-mode viewers are NEVER recorded —
// their visit leaves no row at all, so the owner never sees it.
// Self-visits are never recorded. GET /me lists recent visitors for
// the OWNER ONLY and only while the owner is active Elite (403 for
// non-Elite owners); visitors are never public. Legacy 'hidden' rows
// (recorded before the ghost rule changed) are filtered out, never shown.
const express = require('express');
const router = express.Router();
const ProfileVisit = require('../models/ProfileVisit');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { isPremiumActive } = require('../utils/membership');

router.post('/:userId/visit', authenticateToken, async (req, res) => {
  try {
    const profileUserId = req.params.userId;
    if (profileUserId === req.user.id) {
      return res.json({ success: true, recorded: false, reason: 'self' });
    }
    const profile = await User.findOne({ id: profileUserId }).lean();
    if (!profile) return res.status(404).json({ error: 'User not found.' });
    const viewer = await User.findOne({ id: req.user.id }).lean();
    // Elite Tools (Phase 2): a ghost-mode viewer leaves no trace — the
    // visit is not recorded and never appears in the owner's list.
    if (viewer?.ghostMode) {
      return res.json({ success: true, recorded: false, reason: 'ghost' });
    }
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const visitorId = req.user.id;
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
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    // Elite Tools (Phase 2): visitor insights are an Elite benefit —
    // a non-Elite owner gets 403, never another member's visitors.
    if (!isPremiumActive(me)) {
      return res.status(403).json({ error: 'Profile Visitor Insights is an Elite benefit. Subscribe to unlock it.' });
    }
    const visits = await ProfileVisit.find({ profileUserId: req.user.id })
      .sort({ visitedAt: -1 }).limit(50).lean();
    // Legacy 'hidden' rows are never shown to anyone.
    const visible = visits.filter(v => v.visitorId !== 'hidden');
    const ids = [...new Set(visible.map(v => v.visitorId))];
    const users = await User.find({ id: { $in: ids } }).lean().select('id username name avatar');
    const byId = new Map(users.map(u => [u.id, u]));
    res.json(visible.map(v => {
      const u = byId.get(v.visitorId);
      return { userId: v.visitorId, username: u?.username || u?.name || v.visitorId, avatar: u?.avatar, visitedAt: v.visitedAt };
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
