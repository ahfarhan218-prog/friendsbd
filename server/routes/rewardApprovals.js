// Reward approvals — Forum Quiz RP Reward System (2026-12-06).
// Persistent RewardApproval model; every write is a findOneAndUpdate
// upsert ({_id:false} model — NEVER .create()/.save(), the silent-write
// bug from PRs #48/#51/#56). The old PATCH used approval.save() on a
// fetched doc — replaced here with the atomic Pending-only status flip
// inside utils/approveReward.js.
//
// Hard rules (server-enforced, never trusted from the client):
// - RP is credited ONLY by the server on admin approval (see
//   approveApproval in utils/approveReward.js).
// - ALL rewards need ADMIN approval, including Host Moderator grants.
//   Approver must NOT be the requester (403). No self-reward.
// - One reward per user per quiz (server dedupe, 409 on duplicate).
// - Quiz RP pool enforced server-side (Pending+Approved + new <= rpPool).
// - Reason required (min 3 chars), position required for quiz grants,
//   forum/quiz link validated to in-app paths only.
// - Every grant/approve/reject/revoke writes a logAdminAction entry.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const RewardApproval = require('../models/RewardApproval');
const Quiz = require('../models/Quiz');
const QuizSubmission = require('../models/QuizSubmission');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, requireModTool, logAdminAction, notifyUser } = require('../middleware/admin');
const rp = require('../utils/rp');
const {
  newApprovalId, trunc, upsertApproval, committedRpForQuiz,
  approveApproval, rejectApproval,
} = require('../utils/approveReward');

function validAmount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1000000 ? n : null;
}

// Can this user file a quiz grant for this quiz? Admin, any moderator,
// or the quiz host (quiz.creatorId). DB role is checked, never the JWT.
async function canGrantForQuiz(userId, quiz) {
  const u = await User.findOne({ id: userId }).lean();
  if (!u) return false;
  if (u.role === 'admin' || u.role === 'moderator') return true;
  return quiz.creatorId === userId;
}

function validPosition(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
}

// Build one quiz-grant approval doc. Assumes caller already validated
// requester rights, target, dedupe and pool. RP is computed server-side
// from preset x difficulty — a client-sent rp_amount is IGNORED.
async function buildQuizGrant({ quiz, target, position, reason, requester, groupId, quizLink }) {
  const rpAmount = rp.computeQuizRp(position, quiz.difficulty);
  const link = quizLink !== undefined ? quizLink : (quiz.forumLink || '');
  const submission = await QuizSubmission.findOne({ userId: target.id, quizId: quiz.id }).lean();
  return {
    id: newApprovalId(),
    requested_by_id: requester.id,
    requested_by_username: requester.name || requester.username || '',
    target_user_id: target.id,
    target_username: trunc(target.username || target.name, 200),
    transaction_type: 'ADD',
    plusses_amount: 0,
    rp_amount: rpAmount,
    reason: trunc(reason, 2000),
    quiz_id: quiz.id,
    quiz_title: trunc(quiz.title, 200),
    quiz_link: trunc(link, 500),
    status: 'Pending',
    approved_by_id: null,
    approved_by_username: null,
    created_at: Date.now(),
    actioned_at: null,
    position,
    difficulty: quiz.difficulty || 'normal',
    category: quiz.category || 'general',
    groupId: groupId || null,
    bonusType: null,
    flagged: submission ? !!submission.flagged : false,
    flagReason: submission && submission.flagged ? 'Anti-cheat: submission flagged (answered impossibly fast).' : '',
  };
}

// POST /api/reward-approvals - Create approval request.
// Quiz path (quiz_id present): admin / moderator / quiz host only, RP
// computed server-side, dedupe + pool enforced. Non-quiz path: the
// original generic /reward-form flow, unchanged.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { targetUserName, transaction_type, plusses_amount, rp_amount, reason, quiz_id, quiz_title, quiz_link, position } = req.body;
    // RP client (services/rpService.ts) sends snake_case target_user_id;
    // the generic /reward-form client sends camelCase targetUserId.
    // Accept both spellings so the Give Reward modal stops 400ing.
    const targetUserId = req.body.targetUserId ?? req.body.target_user_id;
    if (!targetUserId || typeof targetUserId !== 'string') {
      return res.status(400).json({ error: 'targetUserId is required.' });
    }
    const target = await User.findOne({ id: targetUserId }).lean();
    if (!target) return res.status(404).json({ error: 'Target user not found.' });
    const requester = await User.findOne({ id: req.user.id }).lean();
    if (!requester) return res.status(400).json({ error: 'Unknown requester.' });

    // ── Quiz path ──────────────────────────────────────────────────
    if (quiz_id) {
      const quiz = await Quiz.findOne({ id: String(quiz_id) }).lean();
      if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
      if (!(await canGrantForQuiz(req.user.id, quiz))) {
        return res.status(403).json({ error: 'Only an admin, a moderator, or the quiz host can grant a reward for this quiz.' });
      }
      if (targetUserId === req.user.id) {
        return res.status(400).json({ error: 'You cannot reward yourself.' });
      }
      const pos = validPosition(position);
      if (pos === null) return res.status(400).json({ error: 'position (1-10) is required for a quiz reward.' });
      if (!rp.isValidReason(reason)) {
        return res.status(400).json({ error: 'reason is required (min 3 characters).' });
      }
      if (quiz_link !== undefined && quiz_link !== '' && !rp.isValidInAppLink(quiz_link)) {
        return res.status(400).json({ error: 'quiz_link must be an in-app path (single leading /, no scheme).' });
      }
      const dup = await RewardApproval.findOne({
        quiz_id: quiz.id, target_user_id: targetUserId,
        bonusType: null, status: { $in: ['Pending', 'Approved'] },
      }).lean();
      if (dup) return res.status(409).json({ error: 'This user already has a reward for this quiz.', approval: dup });
      const rpAmount = rp.computeQuizRp(pos, quiz.difficulty);
      const committed = await committedRpForQuiz(quiz.id);
      if (!rp.poolAllows(quiz.rpPool ?? rp.DEFAULT_RP_POOL, committed, rpAmount)) {
        return res.status(409).json({ error: 'Quiz RP pool exhausted — this grant would exceed the quiz prize pool.', pool: quiz.rpPool ?? rp.DEFAULT_RP_POOL, committed, requested: rpAmount });
      }
      const doc = await buildQuizGrant({ quiz, target, position: pos, reason, requester, quizLink: quiz_link });
      const approval = await upsertApproval(doc);
      await logAdminAction({
        byId: req.user.id, byName: requester.name || requester.username || '',
        action: 'Reward Request Created (quiz)',
        targetId: targetUserId, targetType: 'user',
        details: `Position ${pos} — ${rpAmount} RP for quiz "${quiz.title}" — ${reason} (request ${doc.id})`,
      });
      return res.json({ success: true, approval });
    }

    // ── Generic path (unchanged) ───────────────────────────────────
    const plusses = plusses_amount === undefined ? 0 : validAmount(plusses_amount);
    const rpAmt = rp_amount === undefined ? 0 : validAmount(rp_amount);
    if (plusses === null || rpAmt === null) {
      return res.status(400).json({ error: 'Invalid amount.' });
    }
    if (transaction_type !== undefined && !['ADD', 'MINUS'].includes(transaction_type)) {
      return res.status(400).json({ error: "transaction_type must be 'ADD' or 'MINUS'." });
    }
    const approvalDoc = {
      id: newApprovalId(),
      requested_by_id: req.user.id,
      requested_by_username: requester?.name || requester?.username || '',
      target_user_id: targetUserId,
      target_username: trunc(targetUserName, 200) || target?.name || target?.username || '',
      transaction_type: transaction_type || 'ADD',
      plusses_amount: plusses,
      rp_amount: rpAmt,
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
    const approval = await upsertApproval(approvalDoc);
    res.json({ success: true, approval });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reward-approvals/bulk - One submit, many grants for a quiz.
// { quiz_id, grants: [{ target_user_id, position, reason? }] }.
// Host/admin/mod. Same validation per grant; one shared groupId; pool
// checked cumulatively. Returns { created: [], skipped: [{ userId, reason }] }.
router.post('/bulk', authenticateToken, async (req, res) => {
  try {
    const { quiz_id, grants } = req.body;
    if (!quiz_id || typeof quiz_id !== 'string') {
      return res.status(400).json({ error: 'quiz_id is required.' });
    }
    if (!Array.isArray(grants) || grants.length === 0 || grants.length > 50) {
      return res.status(400).json({ error: 'grants must be a non-empty array (max 50).' });
    }
    const quiz = await Quiz.findOne({ id: quiz_id }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
    if (!(await canGrantForQuiz(req.user.id, quiz))) {
      return res.status(403).json({ error: 'Only an admin, a moderator, or the quiz host can grant rewards for this quiz.' });
    }
    const requester = await User.findOne({ id: req.user.id }).lean();
    const groupId = `grp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    let committed = await committedRpForQuiz(quiz.id);
    const pool = quiz.rpPool ?? rp.DEFAULT_RP_POOL;
    const created = [];
    const skipped = [];
    for (const g of grants) {
      const userId = g && g.target_user_id;
      const pos = validPosition(g && g.position);
      const reason = (g && g.reason) || `Quiz reward — position ${pos != null ? pos : '?'}`;
      if (!userId || typeof userId !== 'string') { skipped.push({ userId: userId || null, reason: 'target_user_id is required.' }); continue; }
      if (userId === req.user.id) { skipped.push({ userId, reason: 'You cannot reward yourself.' }); continue; }
      if (pos === null) { skipped.push({ userId, reason: 'position (1-10) is required.' }); continue; }
      if (!rp.isValidReason(reason)) { skipped.push({ userId, reason: 'reason is required (min 3 characters).' }); continue; }
      const target = await User.findOne({ id: userId }).lean();
      if (!target) { skipped.push({ userId, reason: 'Target user not found.' }); continue; }
      const dup = await RewardApproval.findOne({
        quiz_id: quiz.id, target_user_id: userId,
        bonusType: null, status: { $in: ['Pending', 'Approved'] },
      }).lean();
      if (dup) { skipped.push({ userId, reason: 'This user already has a reward for this quiz.' }); continue; }
      const rpAmount = rp.computeQuizRp(pos, quiz.difficulty);
      if (!rp.poolAllows(pool, committed, rpAmount)) {
        skipped.push({ userId, reason: 'Quiz RP pool exhausted — this grant would exceed the quiz prize pool.' });
        continue;
      }
      const doc = await buildQuizGrant({ quiz, target, position: pos, reason, requester, groupId });
      created.push(await upsertApproval(doc));
      committed += rpAmount;
    }
    await logAdminAction({
      byId: req.user.id, byName: requester?.name || requester?.username || '',
      action: 'Reward Bulk Request Created',
      targetId: quiz.id, targetType: 'quiz',
      details: `${created.length} grant(s) requested, ${skipped.length} skipped for quiz "${quiz.title}" (group ${groupId})`,
    });
    res.json({ success: true, groupId, created, skipped });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reward-approvals - Admin decision queue.
// ?status=Pending|Approved|Rejected|Revoked (default Pending),
// ?quizId=, ?groupId=.
router.get('/', authenticateToken, requireModTool('rp-reward-approval', ['reward.approve']), async (req, res) => {
  try {
    const filter = { status: req.query.status || 'Pending' };
    if (!['Pending', 'Approved', 'Rejected', 'Revoked'].includes(filter.status)) {
      return res.status(400).json({ error: 'Invalid status filter.' });
    }
    if (req.query.quizId) filter.quiz_id = String(req.query.quizId);
    if (req.query.groupId) filter.groupId = String(req.query.groupId);
    const approvals = await RewardApproval.find(filter).sort({ created_at: -1 }).lean();
    res.json(approvals);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reward-approvals/mine - Requests filed by the token holder
// (staff/host view of their own queue). ?status= optional.
router.get('/mine', authenticateToken, async (req, res) => {
  try {
    const filter = { requested_by_id: req.user.id };
    if (req.query.status) {
      if (!['Pending', 'Approved', 'Rejected', 'Revoked'].includes(req.query.status)) {
        return res.status(400).json({ error: 'Invalid status filter.' });
      }
      filter.status = req.query.status;
    }
    const approvals = await RewardApproval.find(filter).sort({ created_at: -1 }).lean();
    res.json(approvals);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/reward-approvals/quiz/:quizId/approve-all - Admin: approve
// every Pending approval for one quiz, reusing the single approve path.
router.patch('/quiz/:quizId/approve-all', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const pending = await RewardApproval.find({ quiz_id: req.params.quizId, status: 'Pending' }).sort({ created_at: 1 }).lean();
    const approver = { id: req.user.id, name: req.adminUser?.name || req.adminUser?.username || 'Admin' };
    const approved = [];
    const failed = [];
    for (const item of pending) {
      if (item.requested_by_id === req.user.id) {
        failed.push({ id: item.id, error: 'Approver must not be the requester.' });
        continue;
      }
      try {
        const { approval } = await approveApproval(item, approver);
        approved.push(approval);
      } catch (e) {
        failed.push({ id: item.id, error: e.message || 'Approve failed.' });
      }
    }
    res.json({ success: true, quizId: req.params.quizId, approved, failed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/reward-approvals/:id - Approve/reject — ADMIN ONLY.
// Body { status: 'Approved' | 'Rejected', note? }. Approver != requester.
router.patch('/:id', authenticateToken, requireModTool('rp-reward-approval', ['reward.approve']), async (req, res) => {
  try {
    const { status, note } = req.body;
    if (!['Approved', 'Rejected'].includes(status)) {
      return res.status(400).json({ error: 'Status must be Approved or Rejected.' });
    }
    const approval = await RewardApproval.findOne({ id: req.params.id }).lean();
    if (!approval) return res.status(404).json({ error: 'Approval not found.' });
    if (approval.status !== 'Pending') {
      return res.status(409).json({ error: `Approval already ${approval.status}.`, approval });
    }
    if (approval.requested_by_id === req.user.id) {
      return res.status(403).json({ error: 'The requester cannot approve their own request.' });
    }
    const approver = { id: req.user.id, name: req.adminUser?.name || req.adminUser?.username || 'Admin' };
    if (status === 'Approved') {
      try {
        const { approval: updated, credited } = await approveApproval(approval, approver);
        return res.json({ success: true, approval: updated, credited });
      } catch (e) {
        return res.status(e.status || 500).json({ error: e.message || 'Approve failed.' });
      }
    }
    try {
      const updated = await rejectApproval(approval, approver, note);
      return res.json({ success: true, approval: updated, credited: null });
    } catch (e) {
      return res.status(e.status || 500).json({ error: e.message || 'Reject failed.' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reward-approvals/:id/revoke — admin, {reason required}.
// Only Approved -> Revoked. Atomically debits reputation_points /
// rpSeason / rpByCategory.<category> with a non-negative guard (400 if
// the user no longer holds enough RP, e.g. spent on cosmetics); the
// status flip is reverted if the debit fails. Also returns the RP to
// the quiz pool (best-effort).
router.post('/:id/revoke', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { reason } = req.body;
    if (!rp.isValidReason(reason)) {
      return res.status(400).json({ error: 'reason is required (min 3 characters).' });
    }
    const approval = await RewardApproval.findOne({ id: req.params.id }).lean();
    if (!approval) return res.status(404).json({ error: 'Approval not found.' });
    if (approval.status !== 'Approved') {
      return res.status(409).json({ error: `Only an Approved reward can be revoked (current: ${approval.status}).` });
    }
    const now = Date.now();
    const flipped = await RewardApproval.findOneAndUpdate(
      { id: approval.id, status: 'Approved' },
      { $set: { status: 'Revoked', revokeReason: reason.slice(0, 1000), revokedBy: req.user.id, revokedAt: now } },
      { new: true }
    ).lean();
    if (!flipped) return res.status(409).json({ error: `Approval already ${approval.status}.` });
    const rpAmount = Number(approval.rp_amount) || 0;
    const category = rp.RP_CATEGORIES.includes(approval.category) ? approval.category : 'general';
    let debited = null;
    if (rpAmount > 0) {
      const dec = { reputation_points: -rpAmount, rpSeason: -rpAmount };
      dec[`rpByCategory.${category}`] = -rpAmount;
      debited = await User.findOneAndUpdate(
        { id: approval.target_user_id, reputation_points: { $gte: rpAmount } },
        { $inc: dec }, { new: true }
      ).lean();
    } else {
      debited = await User.findOne({ id: approval.target_user_id }).lean();
    }
    if (!debited) {
      // User spent the RP already — revert the flip, do not revoke.
      await RewardApproval.findOneAndUpdate(
        { id: approval.id, status: 'Revoked' },
        { $set: { status: 'Approved', revokeReason: '', revokedBy: null, revokedAt: null } }
      );
      return res.status(400).json({ error: 'Cannot revoke: the user no longer holds enough RP (it may have been spent on cosmetics).' });
    }
    if (rpAmount > 0 && approval.quiz_id) {
      await Quiz.findOneAndUpdate(
        { id: approval.quiz_id, rpPoolSpent: { $gte: rpAmount } },
        { $inc: { rpPoolSpent: -rpAmount } }
      );
    }
    // Wallet audit E1: mirror the revoke onto legacy total_rp, floored
    // at 0 (best-effort — a diverged legacy value must not fail the
    // revoke). Historical divergence still needs a live backfill.
    if (rpAmount > 0) {
      await User.updateOne({ id: approval.target_user_id }, [{
        $set: { total_rp: { $max: [0, { $add: [{ $ifNull: ['$total_rp', 0] }, -rpAmount] }] } },
      }]).catch(() => {});
    }
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Reward Revoked',
      targetId: approval.target_user_id, targetType: 'user',
      details: `${rpAmount} RP revoked — ${reason} (request ${approval.id})`,
    });
    await notifyUser(approval.target_user_id, `Your reward of ${rpAmount} RP was revoked: ${reason}`);
    res.json({ success: true, approval: flipped });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reward-approvals/:id/dispute — any authenticated user,
// {reason}. Only within 24h of actioned_at and only while Approved.
router.post('/:id/dispute', authenticateToken, async (req, res) => {
  try {
    const { reason } = req.body;
    if (!rp.isValidReason(reason)) {
      return res.status(400).json({ error: 'reason is required (min 3 characters).' });
    }
    const approval = await RewardApproval.findOne({ id: req.params.id }).lean();
    if (!approval) return res.status(404).json({ error: 'Approval not found.' });
    if (approval.status !== 'Approved') {
      return res.status(409).json({ error: `Only an Approved reward can be disputed (current: ${approval.status}).` });
    }
    if (!approval.actioned_at || Date.now() - approval.actioned_at > 24 * 60 * 60 * 1000) {
      return res.status(409).json({ error: 'The 24-hour dispute window has closed.' });
    }
    const updated = await RewardApproval.findOneAndUpdate(
      { id: approval.id, status: 'Approved' },
      { $set: { disputed: true, disputeReason: reason.slice(0, 1000), disputeBy: req.user.id, disputedAt: Date.now() } },
      { new: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: '', action: 'Reward Disputed',
      targetId: approval.target_user_id, targetType: 'user',
      details: `${approval.rp_amount} RP disputed — ${reason} (request ${approval.id})`,
    });
    res.json({ success: true, approval: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/reward-approvals/:id/appeal — any authenticated user,
// {reason, quiz_id?}. Records an appeal on the approval
// (appealStatus 'Pending') for host/admin review.
router.post('/:id/appeal', authenticateToken, async (req, res) => {
  try {
    const { reason, quiz_id } = req.body;
    if (!rp.isValidReason(reason)) {
      return res.status(400).json({ error: 'reason is required (min 3 characters).' });
    }
    const approval = await RewardApproval.findOne({ id: req.params.id }).lean();
    if (!approval) return res.status(404).json({ error: 'Approval not found.' });
    if (approval.appealStatus === 'Pending') {
      return res.status(409).json({ error: 'An appeal is already pending for this reward.', approval });
    }
    const updated = await RewardApproval.findOneAndUpdate(
      { id: approval.id },
      { $set: {
        appealReason: reason.slice(0, 1000), appealAt: Date.now(),
        appealBy: req.user.id, appealStatus: 'Pending',
        ...(quiz_id ? { quiz_id: String(quiz_id).slice(0, 100) } : {}),
      } },
      { new: true }
    ).lean();
    await logAdminAction({
      byId: req.user.id, byName: '', action: 'Reward Appeal Filed',
      targetId: approval.target_user_id, targetType: 'user',
      details: `Appeal for ${approval.rp_amount} RP — ${reason} (request ${approval.id})`,
    });
    res.json({ success: true, approval: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
