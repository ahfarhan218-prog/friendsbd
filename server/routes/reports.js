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
const { requirePermission, requireModTool, logAdminAction } = require('../middleware/admin');
const { isPremiumActive } = require('../utils/membership');
const { queueModItem } = require('../utils/moderation');

const BAD_WORDS = ['spam', 'scam', 'fraud', 'abuse', 'hate'];

// Security (C-2/H-8, kept from workstream economy): filing a report is
// authenticated (reporter = token holder); READING reports and
// resolving/dismissing them is admin-only (DB role check) — report
// contents (reporter identities, abuse details) are no longer public.
// The role check is the shared middleware/admin.js helper; resolutions
// are also written to adminLogs (Phase 1).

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
    if (!reporter) return res.status(404).json({ error: 'User not found' });

    // findOneAndUpdate upsert — Report.create()/save() on a NEW document
    // does not work with this model's {_id: false} schema (Mongoose
    // throws "document must have an _id before saving"), so every user
    // report threw a 500 and was lost. Same proven pattern as Activity
    // (PR #48) and the PR #51 upserts.
    //
    // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────
    // Priority: a report filed by an ACTIVE Elite member is flagged
    // priority=true on the report AND queued into the mod queue (which
    // sorts priority first). The flag is derived from the reporter's
    // live Elite status — never from the request body.
    const priority = isPremiumActive(reporter);
    const reportId = `rpt_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const reportDoc = {
      id: reportId,
      reporterId: req.user.id,
      reporterName: reporter.name || reporter.username || '',
      targetId: String(targetId).slice(0, 100),
      targetName: typeof targetName === 'string' ? targetName.slice(0, 200) : '',
      targetType: typeof targetType === 'string' ? targetType.slice(0, 50) : 'user',
      reason: String(reason).slice(0, 500),
      details: typeof details === 'string' ? details.slice(0, 5000) : '',
      priority,
      status: 'pending', createdAt: Date.now()
    };
    const report = await Report.findOneAndUpdate(
      { id: reportDoc.id },
      { $set: reportDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Queue the report for moderator review (kind 'report' — the
    // mod-queue action handler already resolves it). queueModItem
    // re-derives priority from the reporter, so the queued item and
    // the report always agree.
    await queueModItem('report', reportId, `Report (${reportDoc.targetType} ${reportDoc.targetId}): ${reportDoc.reason}`, {
      reportedBy: req.user.id,
      targetId: reportDoc.targetId,
      targetType: reportDoc.targetType,
      source: 'report',
    });

    const modResult = autoModerate(details || reason);
    res.json({ success: true, report, autoModerated: modResult });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reports - List reports (admin only, optional status filter)
router.get('/', authenticateToken, requireModTool('report-dashboard', ['report.review']), async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    const reports = await Report.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json(reports);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/reports/:id - Resolve or dismiss a report (admin only;
// resolvedBy is always the token holder)
router.patch('/:id', authenticateToken, requireModTool('report-dashboard', ['report.review']), async (req, res) => {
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
