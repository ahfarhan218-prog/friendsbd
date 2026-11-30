const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

// In-memory store for reward approvals
const approvals = [];

// Security (C-2/H-8): creating a request is authenticated (requester =
// token holder); LISTING and APPROVING/REJECTING are admin-only (DB role
// check), with the approver stamped from the token. Note: approving here
// still only flips the in-memory status — it does NOT credit any balance
// (the credit path in ExecutiveApprovalDashboard goes through the admin
// user-update endpoint with auth; see H-8). Amounts are validated as
// finite non-negative numbers.
async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function validAmount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1000000 ? n : null;
}

// POST /api/reward-approvals - Create approval request
router.post('/', authenticateToken, (req, res) => {
  try {
    const { targetUserId, targetUserName, transaction_type, plusses_amount, rp_amount, reason, quiz_id, quiz_title, quiz_link } = req.body;
    if (!targetUserId || typeof targetUserId !== 'string') {
      return res.status(400).json({ error: 'targetUserId required.' });
    }
    const plusses = plusses_amount === undefined ? 0 : validAmount(plusses_amount);
    const rp = rp_amount === undefined ? 0 : validAmount(rp_amount);
    if (plusses === null || rp === null) {
      return res.status(400).json({ error: 'Invalid amount.' });
    }
    const approval = {
      id: `apr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      requested_by_id: req.user.id,
      requested_by_username: '',
      target_user_id: targetUserId,
      target_username: typeof targetUserName === 'string' ? targetUserName.slice(0, 200) : '',
      transaction_type: ['ADD', 'REMOVE'].includes(transaction_type) ? transaction_type : 'ADD',
      plusses_amount: plusses,
      rp_amount: rp,
      reason: typeof reason === 'string' ? reason.slice(0, 2000) : '',
      quiz_id: typeof quiz_id === 'string' ? quiz_id.slice(0, 100) : '',
      quiz_title: typeof quiz_title === 'string' ? quiz_title.slice(0, 200) : '',
      quiz_link: typeof quiz_link === 'string' ? quiz_link.slice(0, 500) : '',
      status: 'Pending',
      approved_by_id: null,
      approved_by_username: null,
      created_at: Date.now(),
      actioned_at: null
    };
    // Fill the requester's display name from the DB record (async, but the
    // id above is authoritative; the name is display-only).
    User.findOne({ id: req.user.id }).lean().then(u => {
      if (u) approval.requested_by_username = u.name || u.username || '';
    }).catch(() => {});
    approvals.unshift(approval);
    res.json({ success: true, approval });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reward-approvals - List approvals by status (admin only)
router.get('/', authenticateToken, requireAdmin, (req, res) => {
  try {
    const filter = req.query.status || 'Pending';
    const filtered = approvals.filter(a => a.status === filter);
    res.json(filtered);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/reward-approvals/:id - Approve/reject (admin only)
router.patch('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    if (!['Approved', 'Rejected'].includes(status)) {
      return res.status(400).json({ error: 'Status must be Approved or Rejected.' });
    }
    const idx = approvals.findIndex(a => a.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Approval not found.' });
    const admin = await User.findOne({ id: req.user.id }).lean();
    approvals[idx].status = status;
    approvals[idx].approved_by_id = req.user.id;
    approvals[idx].approved_by_username = admin?.name || admin?.username || '';
    approvals[idx].actioned_at = Date.now();
    res.json({ success: true, approval: approvals[idx] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
