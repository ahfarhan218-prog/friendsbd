// Admin-only aggregate endpoints (Phase 1, 2026-12-01). Mounted at
// /api/admin. Every route here is authenticateToken + requireAdmin.
//   GET /wallet-overview — deposit totals + pending deposits (with user names)
//   GET /stats           — user growth (30d), online now, shouts today, top users/games
//   GET /export/users    — public-projection user export (no email, no secrets)
//   GET /login-history   — admin_login entries from AdminLog
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Shout = require('../models/Shout');
const Game = require('../models/Game');
const WalletTransaction = require('../models/WalletTransaction');
const AdminLog = require('../models/AdminLog');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');

// Server-side copy of the shared presence rule (services/presence.ts):
// bot accounts are always online; ghost-mode users are never online; a
// user whose socket is connected to THIS process is online; otherwise
// stored isOnline must be true AND lastActiveTime within 5 minutes.
// A missing/old timestamp is OFFLINE, never online by default.
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
function isOnlineNow(user, socketIds) {
  if (!user) return false;
  if (user.isBot) return true;
  if (user.ghostMode) return false;
  if (socketIds.has(user.id)) return true;
  if (!user.isOnline) return false;
  const last = typeof user.lastActiveTime === 'number' ? user.lastActiveTime : null;
  if (!last || !Number.isFinite(last) || last <= 0) return false;
  return Date.now() - last <= ONLINE_WINDOW_MS;
}

// GET /api/admin/wallet-overview — admin only.
router.get('/wallet-overview', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const [pending, completedSum, pendingSum] = await Promise.all([
      WalletTransaction.find({ type: 'deposit', status: 'pending' }).sort({ createdAt: -1 }).limit(100).lean(),
      WalletTransaction.aggregate([
        { $match: { type: 'deposit', status: 'completed' } },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
      WalletTransaction.aggregate([
        { $match: { type: 'deposit', status: 'pending' } },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
    ]);
    const userIds = [...new Set(pending.map(t => t.userId))];
    const users = await User.find({ id: { $in: userIds } })
      .select({ id: 1, name: 1, username: 1, balance_taka: 1 }).lean();
    const byId = Object.fromEntries(users.map(u => [u.id, u]));
    res.json({
      totals: {
        pendingCount: (pendingSum[0] && pendingSum[0].count) || 0,
        pendingAmount: (pendingSum[0] && pendingSum[0].total) || 0,
        completedCount: (completedSum[0] && completedSum[0].count) || 0,
        completedAmount: (completedSum[0] && completedSum[0].total) || 0,
      },
      pending: pending.map(t => ({
        ...t,
        userName: byId[t.userId]?.name || null,
        username: byId[t.userId]?.username || null,
        currentBalanceTaka: byId[t.userId]?.balance_taka ?? null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/stats — admin only. All figures are server-side
// aggregations over existing models; no new data sources.
router.get('/stats', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = now - 30 * dayMs;
    const startOfTodayDhaka = (() => {
      const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      return Date.parse(`${bd}T00:00:00+06:00`);
    })();
    const socketIds = new Set(
      (global.__socketEmitter && typeof global.__socketEmitter.getOnlineUsers === 'function')
        ? global.__socketEmitter.getOnlineUsers()
        : []
    );

    const [
      totalUsers,
      newPerDay,
      allUsers,
      shoutsToday,
      topByAp,
      topByPoints,
      games,
    ] = await Promise.all([
      User.countDocuments({}),
      User.aggregate([
        { $match: { createdAt: { $gte: thirtyDaysAgo } } },
        { $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: { $toDate: '$createdAt' }, timezone: 'Asia/Dhaka' } },
          count: { $sum: 1 },
        } },
        { $sort: { _id: 1 } },
      ]),
      User.find({}).select({ id: 1, isBot: 1, ghostMode: 1, isOnline: 1, lastActiveTime: 1 }).lean(),
      Shout.countDocuments({ timestamp: { $gte: startOfTodayDhaka } }),
      User.find({}).sort({ ap: -1 }).limit(10)
        .select({ id: 1, name: 1, username: 1, avatar: 1, ap: 1, level: 1 }).lean(),
      User.find({}).sort({ points: -1 }).limit(10)
        .select({ id: 1, name: 1, username: 1, avatar: 1, points: 1, level: 1 }).lean(),
      Game.find({}).lean(),
    ]);

    // Fill zero-days so the chart has a full 30-day series.
    const perDayMap = Object.fromEntries(newPerDay.map(d => [d._id, d.count]));
    const newUsersPerDay = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now - i * dayMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      newUsersPerDay.push({ date: d, count: perDayMap[d] || 0 });
    }

    const onlineUsers = allUsers.filter(u => isOnlineNow(u, socketIds));

    res.json({
      usersTotal: totalUsers,
      newUsersPerDay,
      onlineNow: onlineUsers.length,
      onlineUserIds: onlineUsers.map(u => u.id),
      shoutsToday,
      topUsersByAp: topByAp,
      topUsersByPoints: topByPoints,
      // "Top games": there is no per-game claim history in the DB, so this
      // is the live state of the three coin games (active/spawn/claimedBy).
      games: games.map(g => ({
        id: g.id, active: g.active, spawnTime: g.spawnTime,
        claimedBy: g.claimedBy || null, claimedByName: g.claimedByName || null,
        nextSpawnTime: g.nextSpawnTime || null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/export/users — admin only. Public projection ONLY:
// no passwordHash, tokens, email, economy or moderation fields — the
// same PUBLIC_FIELDS allow-list as routes/users.js.
router.get('/export/users', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const PUBLIC_FIELDS = ['id', 'name', 'username', 'avatar', 'level', 'role', 'isPremium', 'isOnline', 'bio', 'fromCountry', 'country', 'lastActiveTime', 'ghostMode', 'isBot', 'gender', 'isVerified', 'userId', 'customStatus', 'createdAt'];
    const users = await User.find({}).lean();
    const exported = users.map(u => {
      const out = {};
      for (const f of PUBLIC_FIELDS) {
        if (u[f] !== undefined) out[f] = u[f];
      }
      if (out.country === undefined && u.fromCountry !== undefined) out.country = u.fromCountry;
      return out;
    });
    res.json({ exportedAt: Date.now(), count: exported.length, users: exported });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/admin/login-history — admin only. Reads AdminLog entries with
// action 'admin_login', written by POST /auth/login for admin/mod logins.
router.get('/login-history', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const logs = await AdminLog.find({ action: 'admin_login' })
      .sort({ timestamp: -1 }).limit(limit).lean();
    res.json(logs.map(l => ({
      id: l.id,
      adminId: l.targetId,
      adminName: l.deletedByName || '',
      ip: l.details ? String(l.details).replace(/^IP: /, '') : '',
      timestamp: l.timestamp,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
