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
const { MOD_TOOL_KEYS, isActiveModerator } = require('../utils/modTools');
const { checkStaffPinUnlock } = require('../utils/staffPin');

// Staff PIN gate (2026-12-22): every guard below runs the PIN check
// AFTER its role/permission check, so permission-hidden behaviour is
// unchanged (a moderator without a tool gets the same 403 as before,
// with no PIN state revealed) and a staff member WITH the power must
// also carry a valid PIN-unlock token (x-staff-pin-unlock header,
// minted by POST /api/staff-pin/verify). See utils/staffPin.js.
function pinGate(req, res, dbUser) {
  const check = checkStaffPinUnlock(req, dbUser);
  if (check.ok) return true;
  res.status(check.status).json({ error: check.error, code: check.code, lockUntil: check.lockUntil });
  return false;
}

function logId() {
  return `log_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
}

async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    if (!pinGate(req, res, adminUser)) return;
    req.adminUser = adminUser;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// Admin role WITHOUT the PIN gate. ONLY for the Staff PIN bootstrap
// path (an admin who has no PIN yet setting their first PIN — gating
// that behind a PIN would lock every admin out on day one). The
// handler itself must refuse once a PIN exists. Never use this for a
// tool endpoint.
async function requireAdminRoleOnly(req, res, next) {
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
    if (!pinGate(req, res, user)) return;
    req.adminUser = user;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// Staff role WITHOUT the PIN gate — read-only staff reference material
// (BBCode guide, 2026-12-24: visible only to staff/admin, normal users
// must not see it). Fresh DB role check, never the JWT claim. Not for
// tool actions — those keep requireAdmin/requireAdminOrMod + PIN.
async function requireStaffRoleOnly(req, res, next) {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user || (user.role !== 'admin' && user.role !== 'moderator')) {
      return res.status(403).json({ error: 'Staff access required.' });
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

// ── Per-user moderator powers (Power Checklist) ─────────────────────────
// Admin assigns powers per person by ticking a checklist when making
// someone a moderator (default: all OFF). `role` still decides WHO is a
// moderator; `permissions` (string keys on the User doc) decides WHAT that
// moderator may do. Admins implicitly hold every power — they never need
// entries in the array. The list below is the single source of truth for
// validation; the client mirrors the same keys/labels in
// services/permissions.ts for the checklist UI.
const PERMISSION_GROUPS = [
  {
    id: 'content', label: '📝 Content',
    keys: [
      { key: 'shout.delete', label: 'Delete Shout', desc: 'Delete any shout' },
      { key: 'shout.pin', label: 'Pin / Lock Shout', desc: 'Pin, unpin, lock or open a shout' },
      { key: 'forum.thread.delete', label: 'Delete Forum Thread', desc: 'Delete any forum thread + its replies' },
      { key: 'forum.post.delete', label: 'Delete Forum Reply', desc: 'Delete any forum reply' },
      { key: 'marketplace.remove', label: 'Remove Marketplace Listing', desc: 'Cancel any marketplace listing' },
      { key: 'story.remove', label: 'Remove Story', desc: 'Delete any story' },
    ],
  },
  {
    id: 'users', label: '👥 Users',
    keys: [
      { key: 'user.warn', label: 'Warn User', desc: 'Send a system warning to a user' },
      { key: 'user.strike', label: 'Issue Strike', desc: 'Give a strike (auto-ban at 3)' },
      { key: 'user.ban', label: 'Ban / Unban User', desc: 'Ban or unban a user account' },
      { key: 'appeal.review', label: 'Review Ban Appeals', desc: 'Approve or reject ban appeals' },
      { key: 'report.review', label: 'Review Reports', desc: 'Resolve or dismiss user reports' },
      { key: 'support.review', label: 'Support Tickets', desc: 'Reply to and manage support tickets' },
    ],
  },
  {
    id: 'money', label: '💰 Money & Rewards',
    keys: [
      { key: 'deposit.approve', label: 'Approve Deposits', desc: 'Approve or reject wallet deposits' },
      { key: 'balance.adjust', label: 'Adjust Balance', desc: 'Give or take wallet balances' },
      { key: 'reward.approve', label: 'Approve Rewards', desc: 'Approve or reject reward redemptions' },
    ],
  },
  {
    id: 'site', label: '⚙️ Site',
    keys: [
      { key: 'wordfilter.manage', label: 'Manage Word Filters', desc: 'Add, edit or delete word filters' },
      { key: 'announcement.post', label: 'Post Announcements', desc: 'Create or delete announcements' },
      { key: 'siteconfig.manage', label: 'Manage Site Config', desc: 'Change site settings (lockdown, maintenance…)' },
      { key: 'analytics.view', label: 'View Analytics', desc: 'See admin stats and analytics' },
      { key: 'game.manage', label: 'Manage Games', desc: 'Spawn, schedule or cancel coin games' },
    ],
  },
];
const PERMISSION_KEYS = PERMISSION_GROUPS.flatMap(g => g.keys.map(k => k.key));

// Pure check on a DB user record (never on a JWT claim): admins hold
// every power; moderators hold only the keys ticked in their array.
// Trial moderators (site-features): a moderator whose trialModeratorUntil
// has passed is treated as a plain user HERE (403 immediately), and a
// 5-min interval demotes them back to role 'user' (see
// utils/trialModerator.js) — expiry never depends on the client.
function hasPermission(user, key) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role !== 'moderator') return false;
  if (user.trialModeratorUntil && Number(user.trialModeratorUntil) <= Date.now()) return false;
  return Array.isArray(user.permissions) && user.permissions.includes(key);
}

// ── Per-tool moderator permissions (Moderator Tools P2) ────────────────
// A Moderator Tools card is governed by the tool KEY in the user's
// `modToolPermissions` array (server/utils/modTools.js), NOT by the Power
// Checklist `permissions` above — the two systems are independent: an
// admin grants a tool on the Mod Tools page, and separately ticks powers
// on the Power Checklist. hasModTool() is the tool-key check (admins hold
// every tool implicitly; expired-trial moderators hold none).
// requireModTool(toolKey, legacyPowerKeys) admits:
//   • any admin, or
//   • an active moderator holding the tool key, or
//   • an active moderator holding one of the legacy Power Checklist keys
//     (so staff who already had the underlying power keep working — e.g.
//     a moderator with `report.review` keeps using the mod queue even
//     before an admin grants them the `mod-queue` tool).
// Everyone else gets 403. The DB record is read fresh on every request.
// An unknown tool key is a programmer error — fail fast at route setup
// instead of silently admitting nobody (or everybody).
function hasModTool(user, toolKey) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (!isActiveModerator(user)) return false;
  return Array.isArray(user.modToolPermissions) && user.modToolPermissions.includes(toolKey);
}

function requireModTool(toolKey, legacyPowerKeys = []) {
  if (!MOD_TOOL_KEYS.includes(toolKey)) {
    throw new Error(`requireModTool: unknown mod tool key '${toolKey}'`);
  }
  const legacy = Array.isArray(legacyPowerKeys) ? legacyPowerKeys : [legacyPowerKeys];
  return async (req, res, next) => {
    try {
      const user = await User.findOne({ id: req.user.id }).lean();
      if (!user) {
        return res.status(403).json({ error: 'This tool has not been assigned to you.' });
      }
      if (hasModTool(user, toolKey) || legacy.some((k) => hasPermission(user, k))) {
        if (!pinGate(req, res, user)) return;
        req.adminUser = user;
        return next();
      }
      return res.status(403).json({ error: 'This tool has not been assigned to you.' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  };
}

// Middleware: admin always passes; a moderator passes only with the
// ticked key in their DB record; everyone else gets 403. The DB record
// is read fresh on every request, so an admin ticking/unticking a box
// takes effect immediately — no re-login needed.
function requirePermission(key) {
  return async (req, res, next) => {
    try {
      const user = await User.findOne({ id: req.user.id }).lean();
      if (!user || !hasPermission(user, key)) {
        return res.status(403).json({ error: 'This power has not been assigned to you.' });
      }
      if (!pinGate(req, res, user)) return;
      req.adminUser = user;
      next();
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  };
}

module.exports = { requireAdmin, requireAdminRoleOnly, requireAdminOrMod, requireStaffRoleOnly, requirePermission, requireModTool, hasModTool, hasPermission, PERMISSION_KEYS, PERMISSION_GROUPS, logAdminAction, notifyUser, logId };
