// Featured member (site-features build, 2026-12-06).
// POST /api/featured {userId} (admin) — sets the current featured
// member for the week, archiving the previous one. GET /current.
const express = require('express');
const router = express.Router();
const Featured = require('../models/Featured');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');

function weekStartDhaka(now = Date.now()) {
  const dhaka = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));
  const day = dhaka.getDay();
  const diff = dhaka.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(dhaka);
  monday.setDate(diff);
  monday.setHours(0, 0, 0, 0);
  const asDate = monday.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  return Date.parse(`${asDate}T00:00:00+06:00`);
}

router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { userId } = req.body || {};
    if (!userId || typeof userId !== 'string') {
      return res.status(400).json({ error: 'userId is required.' });
    }
    const user = await User.findOne({ id: userId }).lean();
    if (!user) return res.status(404).json({ error: 'User not found.' });
    const weekStart = weekStartDhaka();
    const current = await Featured.findOne({ status: 'current' }).lean();
    if (current && current.userId === userId && current.weekStart === weekStart) {
      return res.status(409).json({ error: 'This member is already the featured member this week.' });
    }
    if (current) {
      await Featured.findOneAndUpdate({ id: current.id }, { $set: { status: 'archived' } });
    }
    const id = `feat_${weekStart}_${userId}`;
    const featured = await Featured.findOneAndUpdate(
      { id },
      { $set: { id, userId, weekStart, status: 'current', setBy: req.user.id, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Featured Member Set', targetId: userId, targetType: 'user',
      details: user.username || user.name || '',
    });
    res.json({ success: true, featured });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/current', async (req, res) => {
  try {
    const featured = await Featured.findOne({ status: 'current' }).sort({ createdAt: -1 }).lean();
    if (!featured) return res.json(null);
    const user = await User.findOne({ id: featured.userId }).lean();
    if (!user) return res.json(null);
    res.json({
      user: { id: user.id, username: user.username || '', name: user.name || '', avatar: user.avatar || '', level: user.level || 1, isVerified: !!user.isVerified, bio: user.bio || '' },
      weekStart: featured.weekStart,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
