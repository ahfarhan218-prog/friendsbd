// Weekly digest helpers — shared by the digest route and the due-runner
// (server/routes/digest.js and server/utils/dueRunner.js).
// One implementation, two readers. Created 2026-12-06 as a boot fix:
// dueRunner.js required './digest' but this file never existed, so
// `node server/index.js` crashed with MODULE_NOT_FOUND on startup and
// Render kept serving the previous deploy (all new 47-features routes
// 404 while /api/health kept returning 200).
// Moved verbatim from server/routes/digest.js (same math, same queries).
const User = require('../models/User');
const Report = require('../models/Report');
const Shout = require('../models/Shout');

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

module.exports = { computeDigest, weekStartDhaka };
