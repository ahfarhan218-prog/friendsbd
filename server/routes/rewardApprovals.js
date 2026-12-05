// Reward approvals (Phase 1, 2026-12-01, merged with security/economy
// workstream C-2/H-8): persistent RewardApproval model (the old in-memory
// array lost every pending request on restart) with auth on every route.
// - POST: any authenticated user files a request; the requester is the
//   token holder (client-supplied requesterId is ignored). Amounts are
//   validated as finite non-negative numbers capped at 1,000,000 and
//   free-text fields are truncated (economy workstream).
// - GET: admin only, ?status=Pending|Approved|Rejected (default Pending).
// - PATCH: admin only. Approving ACTUALLY credits the target user:
//   ADD credits +plusses/+reputation_points, MINUS deducts them, in one
//   atomic findOneAndUpdate with a non-negative guard (a MINUS larger
//   than the balance fails the update instead of driving it negative).
//   The status flip is guarded the same way (only Pending -> Approved /
//   Rejected), so a double-approve can never credit twice.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const RewardApproval = require('../models/RewardApproval');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, logAdminAction, notifyUser } = require('../middleware/admin');

function validAmount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1000000 ? n : null;
}

function trunc(v, max) {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

// POST /api/reward-approvals - Create approval request
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { targetUserId, targetUserName, transaction_type, plusses_amount, rp_amount, reason, quiz_id, quiz_title, quiz_link } = req.body;
    if (!targetUserId || typeof targetUserId !== 'string') {
      return res.status(400).json({ error: 'targetUserId is required.' });
    }
    const plusses = plusses_amount === undefined ? 0 : validAmount(plusses_amount);
    const rp = rp_amount === undefined ? 0 : validAmount(rp_amount);
    if (plusses === null || rp === null) {
      return res.status(400).json({ error: 'Invalid amount.' });
    }
    const target = await User.findOne({ id: targetUserId }).lean();
    if (!target) return res.status(404).json({ error: 'Target user not found.' });
    if (transaction_type !== undefined && !['ADD', 'MINUS'].includes(transaction_type)) {
      return res.status(400).json({ error: "transaction_type must be 'ADD' or 'MINUS'." });
    }
    const requester = await User.findOne({ id: req.user.id }).lean();
    // findOneAndUpdate upsert — RewardApproval.create() (which calls
    // save() internally) does not work with this model's {_id: false}
    // schema, so every request threw a 500 and was lost. Same proven
    // pattern as Activity (PR #48) and Shout.
    const approvalDoc = {
      id: `apr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      requested_by_id: req.user.id,
      requested_by_username: requester?.name || requester?.username || '',
      target_user_id: targetUserId,
      target_username: trunc(targetUserName, 200) || target?.name || target?.username || '',
      transaction_type: transaction_type || 'ADD',
      plusses_amount: plusses,
      rp_amount: rp,
      reason: trunc(reason, 2000),
      quiz_id: trunc(quiz_id, 100),
      quiz_title: trunc(quiz_title, 200),
      quiz_link: trunc(quiz_link, 500),
      status: 'Pending',
      approved_by_id: null,
      approved_by_username: null,
      created_at: Date.now(),
      actioned_at: null,
    };
    const approval = await RewardApproval.findOneAndUpdate(
      { id: approvalDoc.id },
      { $set: approvalDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, approval });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reward-approvals - List approvals by status — admin only.
router.get('/', authenticateToken, requirePermission('reward.approve'), async (req, res) => {
  try {
    const filter = { status: req.query.status || 'Pending' };
    if (!['Pending', 'Approved', 'Rejected'].includes(filter.status)) {
      return res.status(400).json({ error: 'Invalid status filter.' });
    }
    const approvals = await RewardApproval.find(filter).sort({ created_at: -1 }).lean();
    res.json(approvals);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/reward-approvals/:id - Approve/reject — admin only.
// Approving credits the target user atomically (see header). The request
// body only carries the decision; approved_by_* come from the token.
router.patch('/:id', authenticateToken, requirePermission('reward.approve'), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['Approved', 'Rejected'].includes(status)) {
      return res.status(400).json({ error: 'Status must be Approved or Rejected.' });
    }
    const admin = req.adminUser;
    const approval = await RewardApproval.findOne({ id: req.params.id });
    if (!approval) return res.status(404).json({ error: 'Approval not found.' });
    if (approval.status !== 'Pending') {
      return res.status(409).json({ error: `Approval already ${approval.status}.`, approval });
    }

    let credited = null;
    if (status === 'Approved') {
      const sign = approval.transaction_type === 'MINUS' ? -1 : 1;
      const dPlusses = sign * (approval.plusses_amount || 0);
      const dRp = sign * (approval.rp_amount || 0);
      // Atomic credit with non-negative guard: a MINUS that would take a
      // balance below zero fails the filter instead of applying.
      const filter = { id: approval.target_user_id };
      if (dPlusses < 0) filter.plusses = { $gte: -dPlusses };
      if (dRp < 0) filter.reputation_points = { $gte: -dRp };
      credited = await User.findOneAndUpdate(
        filter,
        { $inc: { plusses: dPlusses, reputation_points: dRp } },
        { new: true }
      ).lean();
      if (!credited) {
        return res.status(400).json({ error: 'Insufficient balance: the requested deduction exceeds the user’s plusses / RP.' });
      }
    }

    approval.status = status;
    approval.approved_by_id = req.user.id;
    approval.approved_by_username = admin?.name || admin?.username || 'Admin';
    approval.actioned_at = Date.now();
    await approval.save();

    await logAdminAction({
      byId: req.user.id, byName: approval.approved_by_username,
      action: `Reward Approval ${status}`,
      targetId: approval.target_user_id, targetType: 'user',
      details: `${approval.transaction_type} ${approval.plusses_amount} plusses / ${approval.rp_amount} RP — ${approval.reason || ''} (request ${approval.id})`,
    });
    if (status === 'Approved') {
      await notifyUser(
        approval.target_user_id,
        `Your reward request was approved: ${approval.transaction_type === 'MINUS' ? '−' : '+'}${approval.plusses_amount} plusses, ${approval.transaction_type === 'MINUS' ? '−' : '+'}${approval.rp_amount} RP.`
      );
    }
    res.json({ success: true, approval, credited: credited ? { plusses: credited.plusses, reputation_points: credited.reputation_points } : null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
