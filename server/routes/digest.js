// Weekly digest (site-features build, 2026-12-06).
// GET /api/digest (admin) computes live for the current week;
// GET /api/digest/latest returns the stored snapshot (written once per
// week by the shared due-runner). computeDigest() is shared with the
// due-runner — one implementation, two readers.
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Report = require('../models/Report');
const Shout = require('../models/Shout');
const Digest = require('../models/Digest');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');

// Monday 00:00 Asia/Dhaka for the week containing `now` (epoch ms).
function weekStartDhaka(now = Date.now()) {
  const dhaka = new Date(new Date(now).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }));
  const day = dhaka.getDay(); // 0 Sun … 6 Sat
  const diff = dhaka.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(dhaka);
  monday.setDate(diff);
  monday.setHours(0, 0, 0, 0);
  // Re-derive the epoch ms for that Dhaka wall-clock Monday 00:00.
  const asDate = monday.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  return Date.parse(`${asDate}T00:00:00+06:00`);
}

async function computeDigest(now = Date.now()) {
  const weekStart = weekStartDhaka(now);
  const [newMembers, reportsOpened, reportsResolved, totalShouts] = await Promise.all([
    User.countDocuments({ createdAt: { $gte: weekStart } }),
    Report.countDocuments({ createdAt: { $gte: weekStart } }),
    Report.countDocuments({ status: 'resolved', resolvedAt: { $gte: weekStart } }),
    Shout.countDocuments({}),
  ]);
  // Top posts by reaction count (last 7 days, cap the scan at 500).
  const recent = await Shout.find({ timestamp: { $gte: now - 7 * 24 * 3600 * 1000 }, status: { $ne: 'pending' } })
    .sort({ timestamp: -1 }).limit(500).lean();
  const topPosts = recent
    .map(s => ({ id: s.id, content: s.content, author: s.username || s.user, reactions: Object.keys(s.userReactions || {}).length, timestamp: s.timestamp }))
    .sort((a, b) => b.reactions - a.reactions || b.timestamp - a.timestamp)
    .slice(0, 5);
  // Most active users by shout count this week.
  const counts = {};
  for (const s of recent) {
    if ((s.timestamp || 0) < weekStart) continue;
    counts[s.userId] = (counts[s.userId] || 0) + 1;
  }
  const topIds = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const users = await User.find({ id: { $in: topIds.map(([id]) => id) } }).lean().select('id username name');
  const byId = new Map(users.map(u => [u.id, u]));
  const mostActiveUsers = topIds.map(([id, count]) => ({
    userId: id,
    username: byId.get(id)?.username || byId.get(id)?.name || id,
    shouts: count,
  }));
  return { weekStart, newMembers, reportsOpened, reportsResolved, topPosts, mostActiveUsers, totalShouts };
}

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    res.json(await computeDigest());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/latest', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const weekStart = weekStartDhaka();
    let snap = await Digest.findOne({ id: `digest_${weekStart}` }).lean();
    if (!snap) {
      const data = await computeDigest();
      snap = { id: `digest_${weekStart}`, weekStart, data, createdAt: Date.now() };
    }
    res.json(snap.data || snap);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.computeDigest = computeDigest;
module.exports.weekStartDhaka = weekStartDhaka;
