// Admin-only aggregate endpoints (Phase 1, 2026-12-01). Mounted at
// /api/admin. Every route here is authenticateToken + requireAdmin, except wallet-overview (Power Checklist `deposit.approve`) and stats (Power Checklist `analytics.view`).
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
const { requireAdmin, requirePermission } = require('../middleware/admin');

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
router.get('/wallet-overview', authenticateToken, requirePermission('deposit.approve'), async (req, res) => {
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
//
// FIX-12 (2026-12-04) — the new-users chart showed all zeros for 30 days
// and Top-by-Points rendered blank, for two separate reasons:
//   1. CHART: the old query matched `createdAt: { $gte: thirtyDaysAgo }`
//      and grouped `$toDate: '$createdAt'` — which only works when every
//      row holds createdAt as epoch-ms Number. Legacy rows can hold
//      seconds, an ISO string, or a Date (and rows with no usable date
//      were silently dropped), and — for a small community seeded once
//      — every registration can predate the 30-day window, so a
//      strictly-30-day chart is honestly all zeros. The pipeline now
//      NORMALISES createdAt to a Date first (ms / seconds / ISO string /
//      Date; unparseable → null, counted separately as newUsersUndated),
//      and the series window ADAPTS: the last 30 days, extended back to
//      the earliest signup (capped at 365 days) when the community's
//      registrations are older than that — so real registrations are
//      always visible instead of a flat zero line. seriesDays /
//      earliestSignup label the window honestly on the client.
//   2. TOP-BY-POINTS: the server selected `points` but the Admin panel
//      rendered `u.ap` for that list (see pages/AdminPanel.tsx) —
//      `u.ap` is undefined there, so every value showed 0. Fixed on the
//      client; the server also sorts deterministically now (points desc,
//      earliest registration first, id) so ties never shuffle.
//
// ROUND-2 (2026-12-06) — this pipeline 500'd live with "Invalid
// $addFields :: caused by :: $convert found an unknown argument:
// onFailure", reproduced against real mongod 7.0.24: MongoDB's $convert
// does NOT accept `onFailure` (only input / to / onError) — the extra
// key is rejected at parse time, so the whole /admin/stats call failed.
// Also fixed the number branch: aggregation `$type` returns 'int' /
// 'long' / 'double' / 'decimal' for numbers, NEVER 'number', so the
// epoch-seconds branch was dead code and seconds values fell through to
// the default and were read as ms (1970 dates). `$isNumber` matches
// every numeric BSON type.
router.get('/stats', authenticateToken, requirePermission('analytics.view'), async (req, res) => {
  try {
    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const startOfTodayDhaka = (() => {
      const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      return Date.parse(`${bd}T00:00:00+06:00`);
    })();
    const socketIds = new Set(
      (global.__socketEmitter && typeof global.__socketEmitter.getOnlineUsers === 'function')
        ? global.__socketEmitter.getOnlineUsers()
        : []
    );

    // Normalise createdAt (any stored shape) to a Date for grouping.
    // $convert takes input / to / onError only — `onFailure` is NOT a
    // valid $convert argument and makes the whole pipeline throw
    // ("found an unknown argument: onFailure"). Verified against real
    // mongod 7.0.24, all shapes: ms, seconds, ISO string, Date,
    // missing, garbage.
    const joinedAtExpr = {
      $convert: {
        input: {
          $switch: {
            branches: [
              // Epoch seconds (a 10-digit number) → ms first. $isNumber
              // matches int/long/double/decimal; $type never returns
              // the string 'number' for a numeric value.
              { case: { $isNumber: '$createdAt' }, then: { $cond: [{ $lt: ['$createdAt', 1000000000000] }, { $multiply: ['$createdAt', 1000] }, '$createdAt'] } },
              // ISO date string → parsed date (unparseable → null).
              { case: { $eq: [{ $type: '$createdAt' }, 'string'] }, then: { $convert: { input: '$createdAt', to: 'date', onError: null } } },
            ],
            // Date values pass through; missing/other types → null.
            default: '$createdAt',
          },
        },
        to: 'date',
        onError: null,
      },
    };

    const [
      totalUsers,
      signupAgg,
      allUsers,
      shoutsToday,
      topByAp,
      topByPoints,
      games,
    ] = await Promise.all([
      User.countDocuments({}),
      User.aggregate([
        { $addFields: { __joinedAt: joinedAtExpr } },
        { $match: { __joinedAt: { $ne: null } } },
        { $facet: {
          perDay: [
            { $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$__joinedAt', timezone: 'Asia/Dhaka' } },
              count: { $sum: 1 },
            } },
            { $sort: { _id: 1 } },
          ],
          earliest: [{ $group: { _id: null, earliest: { $min: '$__joinedAt' } } }],
        } },
      ]),
      User.find({}).select({ id: 1, isBot: 1, ghostMode: 1, isOnline: 1, lastActiveTime: 1 }).lean(),
      Shout.countDocuments({ timestamp: { $gte: startOfTodayDhaka } }),
      User.find({}).sort({ ap: -1, createdAt: 1, id: 1 }).limit(10)
        .select({ id: 1, name: 1, username: 1, avatar: 1, ap: 1, level: 1 }).lean(),
      User.find({}).sort({ points: -1, createdAt: 1, id: 1 }).limit(10)
        .select({ id: 1, name: 1, username: 1, avatar: 1, points: 1, level: 1 }).lean(),
      Game.find({}).lean(),
    ]);

    const newPerDay = (signupAgg[0] && signupAgg[0].perDay) || [];
    const earliestDoc = signupAgg[0] && signupAgg[0].earliest && signupAgg[0].earliest[0];
    const earliestSignup = earliestDoc && earliestDoc.earliest ? new Date(earliestDoc.earliest).getTime() : null;
    const datedCount = newPerDay.reduce((s, d) => s + (d.count || 0), 0);
    // Window: last 30 days, extended back to the earliest signup
    // (capped at 365 days) so a quiet/seeded community's real
    // registrations are visible instead of a flat zero line.
    const seriesDays = earliestSignup
      ? Math.min(365, Math.max(30, Math.ceil((now - earliestSignup) / dayMs) + 1))
      : 30;

    // Fill zero-days so the chart has a full series over the window.
    const perDayMap = Object.fromEntries(newPerDay.map(d => [d._id, d.count]));
    const newUsersPerDay = [];
    for (let i = seriesDays - 1; i >= 0; i--) {
      const d = new Date(now - i * dayMs).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      newUsersPerDay.push({ date: d, count: perDayMap[d] || 0 });
    }

    const onlineUsers = allUsers.filter(u => isOnlineNow(u, socketIds));

    res.json({
      usersTotal: totalUsers,
      newUsersPerDay,
      // FIX-12: the window the series covers, so the client labels it
      // honestly ("Last 30 days" vs "Since <earliest signup>").
      seriesDays,
      earliestSignup,
      // Users whose createdAt is missing/unparseable — in usersTotal but
      // in no daily bucket. Should be 0; non-zero means legacy rows to fix.
      newUsersUndated: Math.max(0, totalUsers - datedCount),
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
