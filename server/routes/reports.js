// Reports (Phase 1, 2026-12-01): all routes now require auth, and
// listing/resolving are admin-only — these were previously unauthenticated
// (anyone could read all reports or resolve/dismiss them).
// POST: the reporter is the token holder (client-supplied reporterId is
// ignored); reporterName comes from the DB user record.
const express = require('express');
const router = express.Router();
const Report = require('../models/Report');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, logAdminAction } = require('../middleware/admin');

const BAD_WORDS = ['spam', 'scam', 'fraud', 'abuse', 'hate'];

function autoModerate(text) {
  if (!text) return { flagged: false, reason: null };
  const lower = text.toLowerCase();
  for (const word of BAD_WORDS) {
    if (lower.includes(word)) {
      return { flagged: true, reason: `Contains prohibited word: ${word}` };
    }
  }
  return { flagged: false, reason: null };
}

// POST /api/reports - Create a report (with auto-moderation)
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { targetId, targetName, targetType, reason, details } = req.body;
    if (!targetId || !reason) {
      return res.status(400).json({ error: 'targetId and reason are required.' });
    }
    const reporter = await User.findOne({ id: req.user.id }).lean();

    const reportId = `rpt_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const report = new Report({
      id: reportId,
      reporterId: req.user.id,
      reporterName: reporter?.name || reporter?.username || '',
      targetId, targetName, targetType: targetType || 'user', reason, details,
      status: 'pending', createdAt: Date.now()
    });
    await report.save();

    const modResult = autoModerate(details || reason);
    res.json({ success: true, report, autoModerated: modResult });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reports - List reports (optional status filter) — admin only.
router.get('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const reports = await Report.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json(reports);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/reports/:id - Resolve or dismiss a report — admin only.
// resolvedBy is the token holder, never a client-supplied value.
router.patch('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['resolved', 'dismissed'].includes(status)) {
      return res.status(400).json({ error: 'Status must be resolved or dismissed.' });
    }
    const report = await Report.findOneAndUpdate(
      { id: req.params.id },
      { $set: { status, resolvedBy: req.user.id, resolvedAt: Date.now() } },
      { new: true }
    );
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: `Report ${status}`, targetId: report.id, targetType: 'report',
      details: `target ${report.targetType} ${report.targetId}: ${report.reason || ''}`,
    });
    res.json({ success: true, report });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
