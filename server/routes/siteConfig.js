// Site config — server-enforced lockdown / maintenance / announcement
// (Phase 1, 2026-12-01). Replaces the old AdminPanel config, which only
// wrote these flags to localStorage and enforced nothing.
// GET is public so the app can show the banner / maintenance screen
// without logging in; PATCH is admin-only and logged.
const express = require('express');
const router = express.Router();
const SiteConfig = require('../models/SiteConfig');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, logAdminAction } = require('../middleware/admin');

const DEFAULT_CONFIG = {
  id: 'site',
  announcement: '',
  announcementStart: null,
  announcementEnd: null,
  lockdown: false,
  maintenance: false,
  maintenanceMessage: '',
  bannerText: '',
  bannerEnabled: false,
  joinApprovalRequired: false,
};

async function loadSiteConfig() {
  const cfg = await SiteConfig.findOne({ id: 'site' }).lean();
  return cfg || { ...DEFAULT_CONFIG };
}

// Internal scheduler state never leaves the server: push dedupe claims
// and Special Day overrides/claims (admin reads those via
// GET /api/special-days). Stripped from every site-config response.
function publicConfig(cfg) {
  const { pushLastRun, specialDayOverrides, specialDayClaims, rulesSeedVersion, ...rest } = cfg || {};
  return rest;
}

// Middleware for content-creation routes (shouts, forum): while lockdown
// or maintenance is on, non-admins cannot post. Reads are unaffected.
// Admins bypass so they can post announcements during maintenance.
async function blockWhenClosed(req, res, next) {
  try {
    const cfg = await loadSiteConfig();
    if (!cfg.lockdown && !cfg.maintenance) return next();
    const user = await User.findOne({ id: req.user.id }).lean();
    if (user && user.role === 'admin') return next();
    if (cfg.maintenance) {
      return res.status(503).json({
        error: 'FriendsBD is under maintenance. Please try again later.',
        maintenance: true,
        maintenanceMessage: cfg.maintenanceMessage || '',
      });
    }
    return res.status(403).json({ error: 'Posting is locked down by an admin.', lockdown: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

// GET /api/site-config — public. `announcementActive` is computed
// server-side from the start/end window so clients just render it.
router.get('/', async (req, res) => {
  try {
    const cfg = await loadSiteConfig();
    const now = Date.now();
    const announcementActive = !!cfg.announcement
      && (cfg.announcementStart == null || now >= cfg.announcementStart)
      && (cfg.announcementEnd == null || now <= cfg.announcementEnd);
    res.json({ ...publicConfig(cfg), announcementActive });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/site-config — admin only. Only known fields are accepted.
router.patch('/', authenticateToken, requirePermission('siteconfig.manage'), async (req, res) => {
  try {
    const allowed = ['announcement', 'announcementStart', 'announcementEnd', 'lockdown', 'maintenance', 'maintenanceMessage', 'bannerText', 'bannerEnabled', 'joinApprovalRequired', 'templateDefaults'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    // Template Shop (2026-12-10): templateDefaults is an object of
    // slot -> design id. Only known slots with real design ids are
    // stored — anything else is dropped, never written. (The dedicated
    // PATCH /api/templates/defaults is the Admin Panel "Default Set"
    // control; this keeps the generic config route consistent with it.)
    if (updates.templateDefaults !== undefined) {
      const tpl = require('../utils/templates');
      const clean = {};
      if (updates.templateDefaults && typeof updates.templateDefaults === 'object') {
        for (const slot of tpl.SLOTS) {
          if (typeof updates.templateDefaults[slot] === 'string' && tpl.isValidDesign(slot, updates.templateDefaults[slot])) {
            clean[slot] = updates.templateDefaults[slot];
          }
        }
      }
      if (Object.keys(clean).length === 0) {
        return res.status(400).json({ error: 'templateDefaults must contain at least one valid slot and design.' });
      }
      updates.templateDefaults = clean;
    }
    if (typeof updates.announcement !== 'undefined' && typeof updates.announcement !== 'string') {
      return res.status(400).json({ error: 'announcement must be a string.' });
    }
    if (typeof updates.bannerText !== 'undefined' && typeof updates.bannerText !== 'string') {
      return res.status(400).json({ error: 'bannerText must be a string.' });
    }
    for (const f of ['lockdown', 'maintenance', 'bannerEnabled', 'joinApprovalRequired']) {
      if (updates[f] !== undefined && typeof updates[f] !== 'boolean') {
        return res.status(400).json({ error: `${f} must be a boolean.` });
      }
    }
    for (const f of ['announcementStart', 'announcementEnd']) {
      if (updates[f] !== undefined && updates[f] !== null && (typeof updates[f] !== 'number' || !Number.isFinite(updates[f]))) {
        return res.status(400).json({ error: `${f} must be an epoch-ms number or null.` });
      }
    }
    updates.updatedBy = req.user.id;
    updates.updatedAt = Date.now();
    const cfg = await SiteConfig.findOneAndUpdate(
      { id: 'site' },
      { $set: updates, $setOnInsert: { id: 'site' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id,
      byName: admin?.name || admin?.username || 'Admin',
      action: 'Site Config Updated',
      targetId: 'site',
      targetType: 'site-config',
      details: Object.keys(updates).map(k => `${k} -> ${JSON.stringify(updates[k])}`).join(', '),
    });
    res.json({ ...publicConfig(cfg), announcementActive: !!cfg.announcement
      && (cfg.announcementStart == null || Date.now() >= cfg.announcementStart)
      && (cfg.announcementEnd == null || Date.now() <= cfg.announcementEnd) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Site banner (site-features) ──────────────────────────────────────
// GET is public (Home renders it); POST/DELETE are admin-only. Stored in
// the SiteConfig singleton as bannerText/bannerEnabled.
router.get('/banner', async (req, res) => {
  try {
    const cfg = await loadSiteConfig();
    if (!cfg.bannerText) return res.json(null);
    res.json({ text: cfg.bannerText, enabled: !!cfg.bannerEnabled });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/banner', authenticateToken, requirePermission('siteconfig.manage'), async (req, res) => {
  try {
    const { text, enabled } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text is required.' });
    }
    const cfg = await SiteConfig.findOneAndUpdate(
      { id: 'site' },
      { $set: { bannerText: text.trim().slice(0, 500), bannerEnabled: enabled === undefined ? true : !!enabled, updatedBy: req.user.id, updatedAt: Date.now() }, $setOnInsert: { id: 'site' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Site Banner Set', targetId: 'site', targetType: 'site-config',
      details: cfg.bannerText,
    });
    res.json({ success: true, text: cfg.bannerText, enabled: cfg.bannerEnabled });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/banner', authenticateToken, requirePermission('siteconfig.manage'), async (req, res) => {
  try {
    await SiteConfig.findOneAndUpdate(
      { id: 'site' },
      { $set: { bannerText: '', bannerEnabled: false, updatedBy: req.user.id, updatedAt: Date.now() }, $setOnInsert: { id: 'site' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Site Banner Removed', targetId: 'site', targetType: 'site-config', details: '',
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Join approval (site-features) ────────────────────────────────────
// Admin toggles whether new registrations need approval before login.
// When on, register creates the user with approvalStatus
// 'pending-approval' and login returns 403 {error:'pending-approval'}.
router.post('/join-approval', authenticateToken, requirePermission('siteconfig.manage'), async (req, res) => {
  try {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled (boolean) is required.' });
    }
    const cfg = await SiteConfig.findOneAndUpdate(
      { id: 'site' },
      { $set: { joinApprovalRequired: enabled, updatedBy: req.user.id, updatedAt: Date.now() }, $setOnInsert: { id: 'site' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: enabled ? 'Join Approval Enabled' : 'Join Approval Disabled',
      targetId: 'site', targetType: 'site-config', details: '',
    });
    res.json({ success: true, joinApprovalRequired: !!cfg.joinApprovalRequired });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.loadSiteConfig = loadSiteConfig;
module.exports.blockWhenClosed = blockWhenClosed;
