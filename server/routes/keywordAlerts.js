// Keyword alerts (site-features build, 2026-12-06). Admin-only CRUD.
// Distinct from word filters: alerts never block content — when the
// keyword appears in a shout or forum post, admins get a notification
// (type KEYWORD_ALERT) + an AdminLog entry (see utils/moderation.js).
const express = require('express');
const router = express.Router();
const KeywordAlert = require('../models/KeywordAlert');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, logAdminAction } = require('../middleware/admin');

router.get('/', authenticateToken, requirePermission('siteconfig.manage'), async (req, res) => {
  try {
    const alerts = await KeywordAlert.find({}).sort({ createdAt: -1 }).lean();
    res.json(alerts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', authenticateToken, requirePermission('siteconfig.manage'), async (req, res) => {
  try {
    const { keyword } = req.body || {};
    if (!keyword || typeof keyword !== 'string' || !keyword.trim()) {
      return res.status(400).json({ error: 'keyword is required.' });
    }
    const kw = keyword.trim().toLowerCase();
    const existing = await KeywordAlert.findOne({ keyword: kw }).lean();
    if (existing) return res.status(409).json({ error: 'That keyword already has an alert.', alert: existing });
    const id = `kw_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const alert = await KeywordAlert.findOneAndUpdate(
      { id },
      { $set: { id, keyword: kw, createdBy: req.user.id, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Keyword Alert Added', targetId: id, targetType: 'keyword-alert',
      details: kw,
    });
    res.json({ success: true, alert });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', authenticateToken, requirePermission('siteconfig.manage'), async (req, res) => {
  try {
    const alert = await KeywordAlert.findOneAndDelete({ id: req.params.id }).lean();
    if (!alert) return res.status(404).json({ error: 'Keyword alert not found.' });
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Keyword Alert Removed', targetId: alert.id, targetType: 'keyword-alert',
      details: alert.keyword,
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
