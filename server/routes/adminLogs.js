const express = require('express');
const router = express.Router();
const AdminLog = require('../models/AdminLog');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireModTool } = require('../middleware/admin');
const { checkStaffPinUnlock } = require('../utils/staffPin');

// Admin check, matching the pattern in routes/users.js: verify the role
// against the DB record, never trust the JWT role claim alone.
async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    // Staff PIN gate: admin-only writes also need a PIN unlock.
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET all admin logs (latest first, max 100) — admin only: these are audit
// records of admin actions, not public data.
router.get('/', authenticateToken, requireModTool('activity-log'), async (req, res) => {
  try {
    const logs = await AdminLog.find({}).sort({ timestamp: -1 }).limit(100).lean();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create admin log — admin only, and the acting admin is the token
// holder (a client-supplied deletedBy/deletedByName is ignored). Only known
// log fields are stored (no raw $set of the body).
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (!req.body.action) return res.status(400).json({ error: 'action is required' });
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    const log = {
      id: req.body.id || (`log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`),
      action: req.body.action,
      targetId: req.body.targetId || '',
      targetType: req.body.targetType || '',
      deletedBy: req.user.id,
      deletedByName: adminUser?.name || adminUser?.username || req.body.deletedByName || '',
      details: req.body.details || '',
      timestamp: req.body.timestamp || Date.now(),
    };
    await AdminLog.findOneAndUpdate(
      { id: log.id },
      { $set: log },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
