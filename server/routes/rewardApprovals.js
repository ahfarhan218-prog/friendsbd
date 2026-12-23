// Reward approvals — Forum Quiz RP Reward System (2026-12-06).
// Persistent RewardApproval model; every write is a findOneAndUpdate
// upsert ({_id:false} model — NEVER .create()/.save(), the silent-write
// bug from PRs #48/#51/#56). The old PATCH used approval.save() on a
// fetched doc — replaced here with the atomic Pending-only status flip
// inside utils/approveReward.js.
//
// Hard rules (server-enforced, never trusted from the client):
// - MANUAL RP ONLY (user rule, 2026-12-13): no auto RP reward. A quiz
//   grant is given ONLY when an admin / moderator / quiz host manually
//   confirms it here; that confirm creates the Pending approval and
//   immediately approves it in the same request (confirm = grant), so
//   RP is credited in that request via approveApproval in
//   utils/approveReward.js. Nothing is auto-created on quiz close.
// - The reason is auto-generated server-side:
//   "{ordinal} Winner Of {quiz title}" — any client-sent reason on the
//   quiz path is IGNORED.
// - Position is 1-3 only; the target must be an actual quiz
//   participant (a QuizSubmission exists); one reward per user per
//   quiz AND one winner per position per quiz (409 on either clash).
// - rp_amount is editable by the granter (integer >= 1); when omitted
//   it defaults to rp.computeQuizRp(position, difficulty). Either way
//   the quiz RP pool caps it: Pending+Approved committed + new
//   <= rpPool (409 when it would exceed the remaining pool).
// - No self-reward. Legacy Pending approvals (filed before this rule)
//   still go through PATCH /:id, where approver != requester (403).
// - Forum/quiz link validated to in-app paths only.
// - Every grant/approve/reject/revoke writes a logAdminAction entry.
// - FORUM TOPIC reward (2026-12-13), decoupled from the Quiz Board:
//   body.forum_thread_id selects the topic path. Winner must have
//   REPLIED to that topic (the opening-post author counts only if
//   they also replied); givers are admin/moderator ONLY (DB role);
//   position 1-3, one winner per position and one reward per user
//   per topic (409, also backed by partial unique indexes); no
//   self-reward; rp_amount is manually entered (integer >= 1, no
//   prize pool); reason auto "{ordinal} Winner Of {topic title}",
//   client reason ignored; manual only, confirm = grant.
// - Plusses field (2026-12-13): topic grants and quiz grants (single
//   + bulk rows) accept plusses_amount, ALWAYS default 0, integer
//   >= 0; when > 0 it is credited atomically with the RP by
//   approveApproval (canonical plusses + total_plusses mirror).
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const RewardApproval = require('../models/RewardApproval');
const Quiz = require('../models/Quiz');
const QuizSubmission = require('../models/QuizSubmission');
const { ForumThread, ForumPost } = require('../models/Forum');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, requireModTool, logAdminAction, notifyUser } = require('../middleware/admin');
const rp = require('../utils/rp');
const { recordRpHistory } = require('../utils/rpHistory');
const { checkStaffPinUnlock } = require('../utils/staffPin');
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

// Staff PIN gate: a staff member granting RP must be PIN-unlocked; a
// non-staff quiz host granting for their own quiz is a normal feature
// and is not gated. Returns true when the request may proceed.
function staffPinOk(req, res, requester) {
  if (!requester || (requester.role !== 'admin' && requester.role !== 'moderator')) return true;
  const pinCheck = checkStaffPinUnlock(req, requester);
  if (pinCheck.ok) return true;
  res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
  return false;
}

function validPosition(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 3 ? n : null;
}

// Editable manual RP amount: undefined/null/'' means "use the preset
// default"; anything else must be an integer >= 1 (the pool check is
// the cap). Returns { amount: number|null } or { error }.
function parseRpAmount(v) {
  if (v === undefined || v === null || v === '') return { amount: null };
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) {
    return { error: 'rp_amount must be an integer >= 1.' };
  }
  return { amount: n };
}

// Optional Plusses amount on a grant: undefined/null/'' means the
// ALWAYS-default 0; anything else must be an integer 0..1000000.
// Returns { amount } or { error }.
function parsePlussesAmount(v) {
  if (v === undefined || v === null || v === '') return { amount: 0 };
  if (typeof v === 'boolean' || typeof v === 'object') {
    return { error: 'plusses_amount must be an integer >= 0 (max 1000000).' };
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 1000000) {
    return { error: 'plusses_amount must be an integer >= 0 (max 1000000).' };
  }
  return { amount: n };
}

// Required manually-entered RP amount (forum topic grant): integer
// 1..1000000, no prize pool. Returns { amount } or { error }.
function parseRequiredRpAmount(v) {
  if (v === undefined || v === null || v === '' || typeof v === 'boolean' || typeof v === 'object') {
    return { error: 'rp_amount is required and must be an integer >= 1 (max 1000000).' };
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 1000000) {
    return { error: 'rp_amount is required and must be an integer >= 1 (max 1000000).' };
  }
  return { amount: n };
}

// Auto reason for a manual quiz grant — never client-supplied.
function autoReason(position, quiz) {
  return `${rp.ordinal(position)} Winner Of ${quiz.title}`;
}

// Build one quiz-grant approval doc. Assumes caller already validated
// requester rights, target, participant, dedupe, position uniqueness
// and pool. rpAmount is the granter's editable amount (already
// validated) or the preset x difficulty default; the reason is always
// the auto-generated "{ordinal} Winner Of {quiz title}".
async function buildQuizGrant({ quiz, target, position, rpAmount, plussesAmount, grantedByRole, requester, groupId, quizLink }) {
  const link = quizLink !== undefined ? quizLink : (quiz.forumLink || '');
  const submission = await QuizSubmission.findOne({ userId: target.id, quizId: quiz.id }).lean();
  return {
    id: newApprovalId(),
    requested_by_id: requester.id,
    requested_by_username: requester.name || requester.username || '',
    target_user_id: target.id,
    target_username: trunc(target.username || target.name, 200),
    transaction_type: 'ADD',
    plusses_amount: plussesAmount || 0,
    rp_amount: rpAmount,
    reason: trunc(autoReason(position, quiz), 2000),
    quiz_id: quiz.id,
    quiz_title: trunc(quiz.title, 200),
    quiz_link: trunc(link, 500),
    // Quiz grants are never topic grants: null keeps them out of the
    // forum-topic partial unique indexes.
    forum_thread_id: null,
    forum_thread_title: null,
    granted_by_role: grantedByRole
      || (requester.role === 'admin' || requester.role === 'moderator'
        ? requester.role
        : (quiz.creatorId === requester.id ? 'host' : 'user')),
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

// Manual confirm = grant (quiz AND forum topic): persist the Pending
// approval, then approve
// it immediately through the shared engine (atomic flip, pool reserve,
// balance mirrors, notify/celebrate/log all preserved). The granter is
// both requester and approver by design — this IS the manual confirm;
// the approver != requester rule still applies to the legacy PATCH
// path for pre-existing Pending approvals. If the approve step fails
// while the doc is still Pending, it is flipped to Rejected so it does
// not block a retry via the dedupe / position / pool checks, and the
// error is rethrown with its status.
async function grantManualReward(doc, requester) {
  let pending;
  try {
    pending = await upsertApproval(doc);
  } catch (e) {
    // Partial unique index race (topic grant): a concurrent grant for
    // the same topic+user or topic+position won the insert.
    if (e && e.code === 11000) {
      throw { status: 409, message: 'This topic already has a reward for this user or this position.' };
    }
    throw e;
  }
  const approver = { id: requester.id, name: requester.name || requester.username || 'Admin' };
  try {
    const { approval, credited } = await approveApproval(pending, approver);
    return { approval, credited };
  } catch (e) {
    await rejectApproval(pending, approver, 'Manual grant failed at confirm; auto-rejected so it can be retried.').catch(() => {});
    throw e;
  }
}

// Shared quiz-grant validation for the single + bulk paths. Returns
// { error, status, ... } on failure or { rpAmount, reason } on success.
// `committed` is the caller's running Pending+Approved pool total.
async function validateQuizGrant({ quiz, targetUserId, position, rpAmountInput, plussesAmountInput, committed }) {
  const pos = validPosition(position);
  if (pos === null) return { status: 400, error: 'position (1-3) is required for a quiz reward.' };
  const parsed = parseRpAmount(rpAmountInput);
  if (parsed.error) return { status: 400, error: parsed.error };
  const parsedPlusses = parsePlussesAmount(plussesAmountInput);
  if (parsedPlusses.error) return { status: 400, error: parsedPlusses.error };
  const submission = await QuizSubmission.findOne({ userId: targetUserId, quizId: quiz.id }).lean();
  if (!submission) {
    return { status: 400, error: 'This user did not participate in this quiz, so they cannot be given a winner reward for it.' };
  }
  const dup = await RewardApproval.findOne({
    quiz_id: quiz.id, target_user_id: targetUserId,
    bonusType: null, status: { $in: ['Pending', 'Approved'] },
  }).lean();
  if (dup) return { status: 409, error: 'This user already has a reward for this quiz.', approval: dup };
  const positionTaken = await RewardApproval.findOne({
    quiz_id: quiz.id, position: pos,
    bonusType: null, status: { $in: ['Pending', 'Approved'] },
    target_user_id: { $ne: targetUserId },
  }).lean();
  if (positionTaken) {
    return {
      status: 409,
      error: `${rp.ordinal(pos)} position already has a winner for this quiz.`,
      approval: positionTaken,
    };
  }
  const rpAmount = parsed.amount !== null ? parsed.amount : rp.computeQuizRp(pos, quiz.difficulty);
  const pool = quiz.rpPool ?? rp.DEFAULT_RP_POOL;
  if (!rp.poolAllows(pool, committed, rpAmount)) {
    return {
      status: 409,
      error: 'Quiz RP pool exhausted — this grant would exceed the remaining quiz prize pool.',
      pool, committed, requested: rpAmount, remaining: rp.poolRemaining(pool, committed),
    };
  }
  return { position: pos, rpAmount, plussesAmount: parsedPlusses.amount, reason: autoReason(pos, quiz) };
}

// POST /api/reward-approvals - Manual quiz RP grant (confirm = grant).
// Quiz path (quiz_id present): admin / moderator / quiz host only;
// body { target_user_id|targetUserId, quiz_id, position (1-3),
// rp_amount? (editable, integer >= 1; default preset x difficulty),
// quiz_link? }. Any client `reason` is ignored — the stored reason is
// auto "{ordinal} Winner Of {quiz title}". On success the RP is
// already credited: { success, granted: true, approval (Approved),
// credited, rp_amount, reason, position }. Non-quiz path: the original
// generic /reward-form flow, unchanged (still files a Pending).
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { targetUserName, transaction_type, plusses_amount, rp_amount, reason, quiz_id, quiz_title, quiz_link, position, forum_thread_id } = req.body;
    const hasTopic = forum_thread_id !== undefined && forum_thread_id !== null && forum_thread_id !== '';
    if (hasTopic && quiz_id) {
      return res.status(400).json({ error: 'Send either quiz_id (Quiz Board reward) or forum_thread_id (forum topic reward), not both.' });
    }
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

    // ── Forum topic path (manual grant: confirm = grant) ──────────
    // Decoupled from the Quiz Board: winner selected ONLY from this
    // topic's reply authors; admin/moderator only; manually entered
    // RP (no pool) + optional Plusses (default 0); auto reason.
    if (hasTopic) {
      if (typeof forum_thread_id !== 'string') {
        return res.status(400).json({ error: 'forum_thread_id must be a string.' });
      }
      const thread = await ForumThread.findOne({ id: forum_thread_id }).lean();
      if (!thread) return res.status(404).json({ error: 'Forum thread not found.' });
      if (thread.status && thread.status !== 'live') {
        return res.status(400).json({ error: 'Rewards cannot be given on a pending forum topic.' });
      }
      if (requester.role !== 'admin' && requester.role !== 'moderator') {
        return res.status(403).json({ error: 'Only an admin or a moderator can grant a reward for a forum topic.' });
      }
      if (!staffPinOk(req, res, requester)) return;
      if (targetUserId === req.user.id) {
        return res.status(400).json({ error: 'You cannot reward yourself.' });
      }
      const pos = validPosition(position);
      if (pos === null) {
        return res.status(400).json({ error: 'position (1-3) is required for a forum topic reward.' });
      }
      const parsedRp = parseRequiredRpAmount(rp_amount !== undefined ? rp_amount : req.body.rpAmount);
      if (parsedRp.error) return res.status(400).json({ error: parsedRp.error });
      const parsedPlusses = parsePlussesAmount(plusses_amount !== undefined ? plusses_amount : req.body.plussesAmount);
      if (parsedPlusses.error) return res.status(400).json({ error: parsedPlusses.error });
      // Replier validation: OP = earliest post in the thread; the
      // target must author at least one OTHER live, non-deleted,
      // non-system post. The OP author counts only if they replied.
      // Legacy posts may predate the status field — missing = live,
      // only an explicit 'pending' hold excludes a reply.
      const posts = await ForumPost.find({ threadId: thread.id }).sort({ timestamp: 1 }).lean();
      const hasReply = posts.slice(1).some(post =>
        post.authorId === targetUserId
        && post.is_deleted !== true
        && post.status !== 'pending'
        && post.isSystemPost !== true);
      if (!hasReply) {
        return res.status(400).json({ error: 'This user has not replied to this topic, so they cannot be given a winner reward for it. Only users who replied to the topic can receive its reward.' });
      }
      const dup = await RewardApproval.findOne({
        forum_thread_id: thread.id, target_user_id: targetUserId,
        bonusType: null, status: { $in: ['Pending', 'Approved'] },
      }).lean();
      if (dup) return res.status(409).json({ error: 'This user already has a reward for this topic.', approval: dup });
      const positionTaken = await RewardApproval.findOne({
        forum_thread_id: thread.id, position: pos,
        bonusType: null, status: { $in: ['Pending', 'Approved'] },
        target_user_id: { $ne: targetUserId },
      }).lean();
      if (positionTaken) {
        return res.status(409).json({
          error: `${rp.ordinal(pos)} position already has a winner for this topic.`,
          approval: positionTaken,
        });
      }
      const topicReason = `${rp.ordinal(pos)} Winner Of ${thread.title}`;
      const doc = {
        id: newApprovalId(),
        requested_by_id: requester.id,
        requested_by_username: requester.name || requester.username || '',
        target_user_id: target.id,
        target_username: trunc(target.username || target.name, 200),
        transaction_type: 'ADD',
        plusses_amount: parsedPlusses.amount,
        rp_amount: parsedRp.amount,
        reason: trunc(topicReason, 2000),
        quiz_id: '',
        quiz_title: '',
        quiz_link: '',
        forum_thread_id: thread.id,
        forum_thread_title: trunc(thread.title, 200),
        granted_by_role: requester.role,
        status: 'Pending',
        approved_by_id: null,
        approved_by_username: null,
        created_at: Date.now(),
        actioned_at: null,
        position: pos,
        category: 'general',
        groupId: null,
        bonusType: null,
        flagged: false,
        flagReason: '',
      };
      await logAdminAction({
        byId: req.user.id, byName: requester.name || requester.username || '',
        action: 'Reward Manually Granted (forum topic)',
        targetId: targetUserId, targetType: 'user',
        details: `Position ${pos} — ${parsedRp.amount} RP + ${parsedPlusses.amount} Plusses for forum topic "${thread.title}" — ${topicReason} (request ${doc.id})`,
      });
      try {
        const { approval, credited } = await grantManualReward(doc, requester);
        return res.json({
          success: true, granted: true, approval, credited,
          rp_amount: approval.rp_amount, plusses_amount: approval.plusses_amount,
          reason: approval.reason, position: approval.position,
        });
      } catch (e) {
        return res.status(e.status || 500).json({ error: e.message || 'Grant failed.', granted: false });
      }
    }

    // ── Quiz path (manual grant: confirm = grant) ─────────────────
    if (quiz_id) {
      const quiz = await Quiz.findOne({ id: String(quiz_id) }).lean();
      if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
      if (!(await canGrantForQuiz(req.user.id, quiz))) {
        return res.status(403).json({ error: 'Only an admin, a moderator, or the quiz host can grant a reward for this quiz.' });
      }
      if (!staffPinOk(req, res, requester)) return;
      if (targetUserId === req.user.id) {
        return res.status(400).json({ error: 'You cannot reward yourself.' });
      }
      if (quiz_link !== undefined && quiz_link !== '' && !rp.isValidInAppLink(quiz_link)) {
        return res.status(400).json({ error: 'quiz_link must be an in-app path (single leading /, no scheme).' });
      }
      const committed = await committedRpForQuiz(quiz.id);
      const check = await validateQuizGrant({
        quiz, targetUserId, position,
        rpAmountInput: rp_amount !== undefined ? rp_amount : req.body.rpAmount,
        plussesAmountInput: plusses_amount !== undefined ? plusses_amount : req.body.plussesAmount,
        committed,
      });
      if (check.error) {
        const { status, ...body } = check;
        return res.status(status).json(body);
      }
      const doc = await buildQuizGrant({
        quiz, target, position: check.position, rpAmount: check.rpAmount,
        plussesAmount: check.plussesAmount,
        requester, quizLink: quiz_link,
      });
      await logAdminAction({
        byId: req.user.id, byName: requester.name || requester.username || '',
        action: 'Reward Manually Granted (quiz)',
        targetId: targetUserId, targetType: 'user',
        details: `Position ${check.position} — ${check.rpAmount} RP + ${check.plussesAmount} Plusses for quiz "${quiz.title}" — ${check.reason} (request ${doc.id})`,
      });
      try {
        const { approval, credited } = await grantManualReward(doc, requester);
        return res.json({
          success: true, granted: true, approval, credited,
          rp_amount: approval.rp_amount, plusses_amount: approval.plusses_amount,
          reason: approval.reason, position: approval.position,
        });
      } catch (e) {
        return res.status(e.status || 500).json({ error: e.message || 'Grant failed.', granted: false });
      }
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

// POST /api/reward-approvals/bulk - Manual grants for one quiz, one
// confirm for many winners. { quiz_id, grants: [{ target_user_id,
// position (1-3), rp_amount? }] } — client reasons are ignored, the
// auto reason is stored. Host/admin/mod. Each row is granted (created
// + immediately approved) independently with the same validation as
// the single path; the pool is checked cumulatively across the batch.
// Response always reports every row: { success, groupId, created /
// granted: [Approved approvals], skipped: [{ userId, position,
// reason }], results: [{ userId, position, granted, rp_amount?,
// reason?, approval?, error? }] } — a partial batch is never silent.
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
    if (!requester) return res.status(400).json({ error: 'Unknown requester.' });
    if (!staffPinOk(req, res, requester)) return;
    const groupId = `grp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    let committed = await committedRpForQuiz(quiz.id);
    const created = [];
    const skipped = [];
    const results = [];
    for (const g of grants) {
      const userId = g && (g.target_user_id ?? g.targetUserId);
      const fail = (error) => {
        skipped.push({ userId: userId || null, position: (g && g.position) ?? null, reason: error });
        results.push({ userId: userId || null, position: (g && g.position) ?? null, granted: false, error });
      };
      if (!userId || typeof userId !== 'string') { fail('target_user_id is required.'); continue; }
      if (userId === req.user.id) { fail('You cannot reward yourself.'); continue; }
      const target = await User.findOne({ id: userId }).lean();
      if (!target) { fail('Target user not found.'); continue; }
      const check = await validateQuizGrant({
        quiz, targetUserId: userId, position: g.position,
        rpAmountInput: g.rp_amount !== undefined ? g.rp_amount : g.rpAmount,
        plussesAmountInput: g.plusses_amount !== undefined ? g.plusses_amount : g.plussesAmount,
        committed,
      });
      if (check.error) { fail(check.error); continue; }
      const doc = await buildQuizGrant({
        quiz, target, position: check.position, rpAmount: check.rpAmount,
        plussesAmount: check.plussesAmount,
        requester, groupId,
      });
      try {
        const { approval } = await grantManualReward(doc, requester);
        created.push(approval);
        committed += check.rpAmount;
        results.push({
          userId, position: check.position, granted: true,
          rp_amount: approval.rp_amount, plusses_amount: approval.plusses_amount,
          reason: approval.reason, approval,
        });
      } catch (e) {
        fail(e.message || 'Grant failed.');
      }
    }
    await logAdminAction({
      byId: req.user.id, byName: requester?.name || requester?.username || '',
      action: 'Reward Bulk Manually Granted',
      targetId: quiz.id, targetType: 'quiz',
      details: `${created.length} grant(s) given (${created.reduce((sum, a) => sum + (Number(a.plusses_amount) || 0), 0)} Plusses total), ${skipped.length} skipped for quiz "${quiz.title}" (group ${groupId})`,
    });
    res.json({ success: true, groupId, created, granted: created, skipped, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/reward-approvals - Admin decision queue.
// ?status=Pending|Approved|Rejected|Revoked (default Pending),
// ?quizId=, ?topicId= (forum_thread_id), ?groupId=.
router.get('/', authenticateToken, requireModTool('rp-reward-approval', ['reward.approve']), async (req, res) => {
  try {
    const filter = { status: req.query.status || 'Pending' };
    if (!['Pending', 'Approved', 'Rejected', 'Revoked'].includes(filter.status)) {
      return res.status(400).json({ error: 'Invalid status filter.' });
    }
    if (req.query.quizId) filter.quiz_id = String(req.query.quizId);
    if (req.query.topicId) filter.forum_thread_id = String(req.query.topicId);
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
// rpSeason / rpByCategory.<category> (and plusses when the grant
// carried Plusses) with non-negative guards (400 if the user no
// longer holds enough RP/Plusses, e.g. spent); the status flip is
// reverted if the debit fails. Also returns the RP to the quiz pool
// (quiz grants only, best-effort).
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
    const plussesAmount = Number(approval.plusses_amount) || 0;
    const category = rp.RP_CATEGORIES.includes(approval.category) ? approval.category : 'general';
    let debited = null;
    if (rpAmount > 0 || plussesAmount > 0) {
      const dec = {};
      const guard = { id: approval.target_user_id };
      if (rpAmount > 0) {
        dec.reputation_points = -rpAmount;
        dec.rpSeason = -rpAmount;
        dec[`rpByCategory.${category}`] = -rpAmount;
        guard.reputation_points = { $gte: rpAmount };
      }
      if (plussesAmount > 0) {
        dec.plusses = -plussesAmount;
        guard.plusses = { $gte: plussesAmount };
      }
      debited = await User.findOneAndUpdate(guard, { $inc: dec }, { new: true }).lean();
    } else {
      debited = await User.findOne({ id: approval.target_user_id }).lean();
    }
    if (!debited) {
      // User spent the RP/Plusses already — revert the flip, do not revoke.
      await RewardApproval.findOneAndUpdate(
        { id: approval.id, status: 'Revoked' },
        { $set: { status: 'Approved', revokeReason: '', revokedBy: null, revokedAt: null } }
      );
      return res.status(400).json({
        error: plussesAmount > 0
          ? 'Cannot revoke: the user no longer holds enough RP/Plusses (they may have been spent).'
          : 'Cannot revoke: the user no longer holds enough RP (it may have been spent on cosmetics).',
      });
    }
    if (rpAmount > 0 && approval.quiz_id) {
      await Quiz.findOneAndUpdate(
        { id: approval.quiz_id, rpPoolSpent: { $gte: rpAmount } },
        { $inc: { rpPoolSpent: -rpAmount } }
      );
    }
    // Wallet audit E1: mirror the revoke onto legacy total_rp (and
    // total_plusses), floored at 0 (best-effort — a diverged legacy
    // value must not fail the revoke). Historical divergence still
    // needs a live backfill.
    if (rpAmount > 0 || plussesAmount > 0) {
      const mirror = {};
      if (rpAmount > 0) mirror.total_rp = { $max: [0, { $add: [{ $ifNull: ['$total_rp', 0] }, -rpAmount] }] };
      if (plussesAmount > 0) mirror.total_plusses = { $max: [0, { $add: [{ $ifNull: ['$total_plusses', 0] }, -plussesAmount] }] };
      await User.updateOne({ id: approval.target_user_id }, [{ $set: mirror }]).catch(() => {});
    }
    const revokedParts = [];
    if (rpAmount > 0) revokedParts.push(`${rpAmount} RP`);
    if (plussesAmount > 0) revokedParts.push(`${plussesAmount} Plusses`);
    const revokedLabel = revokedParts.length ? revokedParts.join(' + ') : '0 RP';
    if (rpAmount > 0) {
      await recordRpHistory({
        userId: approval.target_user_id, amount: -rpAmount, sourceType: 'reward_revoked',
        reason: `Reward revoked: ${reason}`,
        actorId: req.user.id, actorName: req.adminUser?.name || req.adminUser?.username || 'Admin',
        balanceAfter: debited.reputation_points, referenceId: approval.id,
        idempotencyKey: `reward-approval:${approval.id}:revoke`, createdAt: now,
      });
    }
    await logAdminAction({
      byId: req.user.id, byName: req.adminUser?.name || req.adminUser?.username || 'Admin',
      action: 'Reward Revoked',
      targetId: approval.target_user_id, targetType: 'user',
      details: `${revokedLabel} revoked — ${reason} (request ${approval.id})`,
    });
    await notifyUser(approval.target_user_id, `Your reward of ${revokedLabel} was revoked: ${reason}`);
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
