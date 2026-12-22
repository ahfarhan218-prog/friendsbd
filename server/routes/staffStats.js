// Staff stats (site-features build, 2026-12-06).
// GET /api/staff-stats (admin) — one row per admin/moderator for a
// month (?month=YYYY-MM, default current month, Asia/Dhaka):
// actionsThisMonth (AdminLog rows), reportsResolved, approvals, rejects,
// warns, bans (AdminLog action text + Report resolutions).
// GET /api/staff-stats/me — a moderator sees their own row.
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const AdminLog = require('../models/AdminLog');
const Report = require('../models/Report');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/admin');
const { checkStaffPinUnlock } = require('../utils/staffPin');

function monthRange(monthStr) {
  const m = /^\d{4}-\d{2}$/.test(monthStr || '') ? monthStr : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 7);
  const start = Date.parse(`${m}-01T00:00:00+06:00`);
  const [y, mo] = m.split('-').map(Number);
  const nextMo = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  const end = Date.parse(`${nextMo}-01T00:00:00+06:00`);
  return { month: m, start, end };
}

async function staffRow(user, start, end) {
  const [actions, reportsResolved, logs] = await Promise.all([
    AdminLog.countDocuments({ deletedBy: user.id, timestamp: { $gte: start, $lt: end } }),
    Report.countDocuments({ resolvedBy: user.id, resolvedAt: { $gte: start, $lt: end } }),
    AdminLog.find({ deletedBy: user.id, timestamp: { $gte: start, $lt: end } }).lean().select('action'),
  ]);
  const count = (re) => logs.filter(l => re.test(l.action || '')).length;
  return {
    userId: user.id,
    username: user.username || user.name || '',
    role: user.role,
    actionsThisMonth: actions,
    reportsResolved,
    approvals: count(/approv/i),
    rejects: count(/reject/i),
    warns: count(/warn/i),
    bans: count(/ban/i),
  };
}

router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { month, start, end } = monthRange(req.query.month);
    const staff = await User.find({ role: { $in: ['admin', 'moderator'] } }).lean().select('id username name role');
    const rows = [];
    for (const u of staff) rows.push(await staffRow(u, start, end));
    rows.sort((a, b) => b.actionsThisMonth - a.actionsThisMonth);
    res.json({ month, staff: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/me', authenticateToken, async (req, res) => {
  try {
    const me = await User.findOne({ id: req.user.id }).lean();
    if (!me) return res.status(404).json({ error: 'User not found.' });
    if (me.role !== 'admin' && me.role !== 'moderator') {
      return res.status(403).json({ error: 'Staff only.' });
    }
    const pinCheck = checkStaffPinUnlock(req, me);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });

    const { month, start, end } = monthRange(req.query.month);
    res.json({ month, ...(await staffRow(me, start, end)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
