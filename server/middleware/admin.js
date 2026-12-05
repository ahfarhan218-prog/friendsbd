// Shared admin role checks + admin audit helpers (Phase 1, 2026-12-01).
//
// The role is ALWAYS verified against the DB record, never trusted from
// the JWT role claim alone — the same pattern as routes/users.js and
// routes/adminLogs.js, factored out here so new admin routes share one
// implementation instead of each copying a local requireAdmin.
// `role` is the RBAC role ('admin' | 'moderator' | 'user'); `user_role`
// is the display tier and is never used for authorisation.
const User = require('../models/User');
const AdminLog = require('../models/AdminLog');
const Notification = require('../models/Notification');

function logId() {
  return `log_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
}

async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    req.adminUser = adminUser;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// Admins AND moderators (e.g. Gemini-backed moderation checks, which
// cost quota and must not be callable by any logged-in user).
async function requireAdminOrMod(req, res, next) {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user || (user.role !== 'admin' && user.role !== 'moderator')) {
      return res.status(403).json({ error: 'Admin or moderator access required.' });
    }
    req.adminUser = user;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// Best-effort audit write: admin actions must be logged, but a logging
// failure must never turn a successful admin action into a 500.
async function logAdminAction({ byId, byName, action, targetId, targetType, details }) {
  try {
    await AdminLog.create({
      id: logId(),
      action,
      targetId: targetId || '',
      targetType: targetType || '',
      deletedBy: byId || '',
      deletedByName: byName || '',
      details: details || '',
      timestamp: Date.now(),
    });
  } catch (err) {
    console.warn('AdminLog write failed (non-fatal):', err.message);
  }
}

// Best-effort SYSTEM notification to a user (used for strikes, bans,
// appeal decisions, deposit decisions). Never throws.
async function notifyUser(userId, message, link) {
  try {
    // findOneAndUpdate upsert — Notification.create() (which calls
    // save() internally) does not work with this model's {_id: false}
    // schema, so SYSTEM notifications for strikes/bans/appeals and
    // deposit decisions were silently never saved. Same proven pattern
    // as Activity (PR #48) and Shout.
    const notifDoc = {
      id: `sys_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId,
      senderId: 'system',
      senderName: 'System Admin',
      senderAvatar: 'https://picsum.photos/seed/admin/200',
      type: 'SYSTEM',
      message,
      timestamp: Date.now(),
      isRead: false,
      link: link || undefined,
    };
    await Notification.findOneAndUpdate(
      { id: notifDoc.id },
      { $set: notifDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    console.warn('Admin notify failed (non-fatal):', err.message);
  }
}

module.exports = { requireAdmin, requireAdminOrMod, logAdminAction, notifyUser, logId };
