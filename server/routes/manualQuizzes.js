// Manual Forum Quiz API (2026-12-24).
// Staff announce a quiz on an existing forum topic; members play by
// replying in that topic. No auto quiz, no auto RP: winner selection
// is manual (Admin, or the Staff Host of that topic) and RP is paid
// only after Admin approval of the host's reward request.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { requireAdmin, requireAdminOrMod, logAdminAction, notifyUser } = require('../middleware/admin');
const { ManualQuiz, ManualQuizCounter } = require('../models/ManualQuiz');
const { ForumThread } = require('../models/Forum');
const User = require('../models/User');
const RewardApproval = require('../models/RewardApproval');
const {
  quizStatus, isStaffUser, canSelectWinners, canManageQuiz,
  topicParticipants, syncManualQuizzes, serializeQuiz,
} = require('../utils/manualQuiz');
const { newApprovalId, upsertApproval, approveApproval, rejectApproval } = require('../utils/approveReward');
const { postSystemShout } = require('../utils/systemShout');
const rp = require('../utils/rp');

const trunc = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

async function viewerOf(req) {
  if (!req.user || !req.user.id) return null;
  return User.findOne({ id: req.user.id }).lean();
}

async function participantsCount(quiz) {
  const list = await topicParticipants(quiz.topicId);
  return list.length;
}

async function serializeMany(quizzes, viewer) {
  const out = [];
  for (const quiz of quizzes) {
    const closed = quizStatus(quiz) === 'closed';
    out.push(serializeQuiz(quiz, viewer, closed ? await participantsCount(quiz) : null));
  }
  return out;
}

function parseTime(v) {
  const n = Number(v);
  if (Number.isFinite(n) && n > 0) return Math.round(n);
  const parsed = Date.parse(String(v || ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function validateSchedule(startAt, endAt) {
  if (!startAt || !endAt) return 'Start time and end time are required.';
  if (endAt <= startAt) return 'End time must be after start time.';
  if (endAt - startAt > 7 * 24 * 60 * 60 * 1000) return 'A quiz can run for at most 7 days.';
  return null;
}

// GET /api/manual-quizzes?tab=running|upcoming|closed|all&q=
router.get('/', optionalAuth, async (req, res) => {
  try {
    await syncManualQuizzes();
    const viewer = await viewerOf(req);
    const tab = ['running', 'upcoming', 'closed', 'all'].includes(req.query.tab) ? req.query.tab : 'running';
    const q = String(req.query.q || '').trim().toLowerCase();
    const all = await ManualQuiz.find({ cancelledAt: { $exists: false } }).sort({ serial: -1 }).lean();
    const counts = { running: 0, upcoming: 0, closed: 0, all: all.length };
    for (const quiz of all) counts[quizStatus(quiz)] = (counts[quizStatus(quiz)] || 0) + 1;
    let list = tab === 'all' ? all : all.filter(quiz => quizStatus(quiz) === tab);
    if (q) {
      list = list.filter(quiz =>
        String(quiz.topicTitle || '').toLowerCase().includes(q)
        || String(quiz.topicId || '').toLowerCase().includes(q)
        || String(quiz.hostName || '').toLowerCase().includes(q)
        || `q-${String(quiz.serial).padStart(3, '0')}`.includes(q));
    }
    res.json({
      success: true,
      tab,
      counts,
      quizzes: await serializeMany(list, viewer),
      viewer: viewer ? { id: viewer.id, role: viewer.role, isStaff: isStaffUser(viewer), isAdmin: viewer.role === 'admin' } : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/manual-quizzes/topic-lookup/:topicId — staff only (PIN):
// auto title + host for the Add Quiz form.
router.get('/topic-lookup/:topicId', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const topicId = String(req.params.topicId || '').trim();
    const thread = await ForumThread.findOne({ id: topicId }).lean();
    if (!thread) return res.status(404).json({ error: 'Topic not found. Check the Topic ID.' });
    if (thread.status && thread.status !== 'live') {
      return res.status(400).json({ error: 'This topic is pending moderation and cannot host a quiz yet.' });
    }
    const host = await User.findOne({ id: thread.authorId }).lean();
    const existing = await ManualQuiz.findOne({ topicId, cancelledAt: { $exists: false } }).lean();
    res.json({
      success: true,
      topic: {
        topicId: thread.id,
        title: thread.title,
        isLocked: !!thread.isLocked,
        host: {
          id: thread.authorId,
          name: host?.name || thread.authorName || 'Member',
          username: host?.username || '',
          avatar: host?.avatar || thread.authorAvatar || '',
          role: host?.role || 'user',
        },
      },
      alreadyAdded: existing ? { id: existing.id, serial: existing.serial } : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/manual-quizzes/by-topic/:topicId — topic page button state.
router.get('/by-topic/:topicId', optionalAuth, async (req, res) => {
  try {
    await syncManualQuizzes();
    const viewer = await viewerOf(req);
    const quiz = await ManualQuiz.findOne({ topicId: String(req.params.topicId), cancelledAt: { $exists: false } }).lean();
    if (!quiz) return res.json({ success: true, quiz: null });
    const closed = quizStatus(quiz) === 'closed';
    res.json({ success: true, quiz: serializeQuiz(quiz, viewer, closed ? await participantsCount(quiz) : null) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/manual-quizzes — Admin/Moderator (Staff PIN) add quiz.
router.post('/', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const topicId = String(req.body.topicId || '').trim();
    if (!topicId) return res.status(400).json({ error: 'Topic ID is required.' });
    const quizType = req.body.quizType === 'live' ? 'live' : req.body.quizType === 'non-live' ? 'non-live' : null;
    if (!quizType) return res.status(400).json({ error: 'Quiz type must be Live or Non-Live.' });
    const startAt = parseTime(req.body.startAt);
    const endAt = parseTime(req.body.endAt);
    const scheduleError = validateSchedule(startAt, endAt);
    if (scheduleError) return res.status(400).json({ error: scheduleError });
    if (endAt <= Date.now()) return res.status(400).json({ error: 'End time must be in the future.' });
    const rewardPool = Math.round(Number(req.body.rewardPool) || 0);
    if (rewardPool < 0 || rewardPool > 5000) return res.status(400).json({ error: 'Reward pool must be 0–5000 RP.' });
    const rulesLink = trunc(String(req.body.rulesLink || '/rules?tab=quiz'), 300);
    if (!rp.isValidInAppLink(rulesLink)) return res.status(400).json({ error: 'Rules link must be an in-app path.' });

    const thread = await ForumThread.findOne({ id: topicId }).lean();
    if (!thread) return res.status(404).json({ error: 'Topic not found. Check the Topic ID.' });
    if (thread.status && thread.status !== 'live') {
      return res.status(400).json({ error: 'This topic is pending moderation and cannot host a quiz yet.' });
    }
    const duplicate = await ManualQuiz.findOne({ topicId, cancelledAt: { $exists: false } }).lean();
    if (duplicate) {
      return res.status(409).json({ error: `This topic already has a quiz (Q-${String(duplicate.serial).padStart(3, '0')}).` });
    }
    const host = await User.findOne({ id: thread.authorId }).lean();
    const counter = await ManualQuizCounter.findOneAndUpdate(
      { id: 'manual-quiz-serial' },
      { $inc: { value: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    const now = Date.now();
    const doc = {
      id: `mq_${now}_${crypto.randomBytes(4).toString('hex')}`,
      serial: counter.value,
      topicId: thread.id,
      topicTitle: trunc(thread.title, 300),
      hostId: thread.authorId,
      hostName: host?.name || thread.authorName || 'Member',
      hostUsername: host?.username || '',
      hostAvatar: host?.avatar || thread.authorAvatar || '',
      hostRole: host?.role || 'user',
      addedById: req.adminUser.id,
      addedByName: req.adminUser.name || req.adminUser.username || '',
      quizType, startAt, endAt, rewardPool, rulesLink,
      rewardStatus: 'none', winners: [],
      createdAt: now, updatedAt: now,
    };
    const saved = await ManualQuiz.findOneAndUpdate(
      { id: doc.id }, { $set: doc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await logAdminAction({
      byId: req.adminUser.id, byName: doc.addedByName,
      action: 'Manual Quiz Added', targetId: saved.id, targetType: 'manual-quiz',
      details: `Q-${String(saved.serial).padStart(3, '0')} topic ${topicId} "${doc.topicTitle}" host ${doc.hostName} type ${quizType} pool ${rewardPool} RP`,
    });
    await syncManualQuizzes();
    const fresh = await ManualQuiz.findOne({ id: saved.id }).lean();
    res.json({ success: true, quiz: serializeQuiz(fresh, req.adminUser, null) });
  } catch (err) {
    if (err && err.code === 11000) return res.status(409).json({ error: 'This topic already has a quiz.' });
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/manual-quizzes/:id — edit before start (Admin / adder /
// Staff Host), or cancel before start. PIN-gated staff write.
router.patch('/:id', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    await syncManualQuizzes();
    const quiz = await ManualQuiz.findOne({ id: req.params.id }).lean();
    if (!quiz || quiz.cancelledAt) return res.status(404).json({ error: 'Quiz not found.' });
    if (!canManageQuiz(req.adminUser, quiz)) {
      return res.status(403).json({ error: 'Only an admin, the staff who added it, or the staff host can change this quiz.' });
    }
    if (quizStatus(quiz) !== 'upcoming') {
      return res.status(409).json({ error: 'Only an upcoming quiz can be edited or cancelled.' });
    }
    const now = Date.now();
    if (req.body.cancel === true) {
      const cancelled = await ManualQuiz.findOneAndUpdate(
        { id: quiz.id, cancelledAt: { $exists: false } },
        { $set: { cancelledAt: now, cancelledById: req.adminUser.id, updatedAt: now } },
        { new: true }
      ).lean();
      await logAdminAction({
        byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
        action: 'Manual Quiz Cancelled', targetId: quiz.id, targetType: 'manual-quiz',
        details: `Q-${String(quiz.serial).padStart(3, '0')} "${quiz.topicTitle}"`,
      });
      return res.json({ success: true, cancelled: true, quiz: serializeQuiz(cancelled, req.adminUser, null) });
    }
    const startAt = req.body.startAt !== undefined ? parseTime(req.body.startAt) : quiz.startAt;
    const endAt = req.body.endAt !== undefined ? parseTime(req.body.endAt) : quiz.endAt;
    const scheduleError = validateSchedule(startAt, endAt);
    if (scheduleError) return res.status(400).json({ error: scheduleError });
    const quizType = req.body.quizType === 'live' || req.body.quizType === 'non-live' ? req.body.quizType : quiz.quizType;
    const rewardPool = req.body.rewardPool !== undefined ? Math.round(Number(req.body.rewardPool) || 0) : quiz.rewardPool;
    if (rewardPool < 0 || rewardPool > 5000) return res.status(400).json({ error: 'Reward pool must be 0–5000 RP.' });
    const rulesLink = req.body.rulesLink !== undefined ? trunc(String(req.body.rulesLink), 300) : quiz.rulesLink;
    if (!rp.isValidInAppLink(rulesLink)) return res.status(400).json({ error: 'Rules link must be an in-app path.' });
    const updated = await ManualQuiz.findOneAndUpdate(
      { id: quiz.id, cancelledAt: { $exists: false } },
      { $set: { startAt, endAt, quizType, rewardPool, rulesLink, updatedAt: now } },
      { new: true }
    ).lean();
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
      action: 'Manual Quiz Edited', targetId: quiz.id, targetType: 'manual-quiz',
      details: `Q-${String(quiz.serial).padStart(3, '0')} "${quiz.topicTitle}"`,
    });
    res.json({ success: true, quiz: serializeQuiz(updated, req.adminUser, null) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/manual-quizzes/:id/close — Host (staff) / Admin / adder
// closes early; the forum topic locks with it.
router.post('/:id/close', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    await syncManualQuizzes();
    const quiz = await ManualQuiz.findOne({ id: req.params.id }).lean();
    if (!quiz || quiz.cancelledAt) return res.status(404).json({ error: 'Quiz not found.' });
    if (!canManageQuiz(req.adminUser, quiz)) {
      return res.status(403).json({ error: 'Only an admin, the staff who added it, or the staff host can close this quiz.' });
    }
    if (quizStatus(quiz) === 'closed') return res.status(409).json({ error: 'This quiz is already closed.' });
    const now = Date.now();
    const closed = await ManualQuiz.findOneAndUpdate(
      { id: quiz.id, cancelledAt: { $exists: false }, $or: [{ closedAt: { $exists: false } }, { closedAt: null }] },
      { $set: {
        closedAt: now, closedById: req.adminUser.id,
        closedByName: req.adminUser.name || req.adminUser.username || '',
        closeReason: 'manual', updatedAt: now,
      } },
      { new: true }
    ).lean();
    if (!closed) return res.status(409).json({ error: 'This quiz is already closed.' });
    await ForumThread.findOneAndUpdate({ id: quiz.topicId }, { $set: { isLocked: true } }).catch(() => null);
    await logAdminAction({
      byId: req.adminUser.id, byName: closed.closedByName,
      action: 'Manual Quiz Closed', targetId: quiz.id, targetType: 'manual-quiz',
      details: `Q-${String(quiz.serial).padStart(3, '0')} "${quiz.topicTitle}" — topic locked`,
    });
    res.json({ success: true, quiz: serializeQuiz(closed, req.adminUser, await participantsCount(closed)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/manual-quizzes/:id/winner-selection — Admin (all) or Staff
// Host (own topic) only, after close. Normal host/member: 403.
router.get('/:id/winner-selection', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    await syncManualQuizzes();
    const quiz = await ManualQuiz.findOne({ id: req.params.id }).lean();
    if (!quiz || quiz.cancelledAt) return res.status(404).json({ error: 'Quiz not found.' });
    if (!canSelectWinners(req.adminUser, quiz)) {
      return res.status(403).json({ error: 'Winner Selection is only for an admin or the staff host of this topic.' });
    }
    if (quizStatus(quiz) !== 'closed') {
      return res.status(409).json({ error: 'Winner Selection opens after the quiz closes.' });
    }
    const participants = await topicParticipants(quiz.topicId);
    res.json({
      success: true,
      quiz: serializeQuiz(quiz, req.adminUser, participants.length),
      participants,
      rewardPool: quiz.rewardPool || 0,
      rewardStatus: quiz.rewardStatus || 'none',
      winners: quiz.winners || [],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/manual-quizzes/:id/reward-request — Staff Host/Admin picks
// 1st/2nd/3rd from participants and requests approval. RP is NOT paid
// here (manual rule); Pending approvals are created for Admin approval.
router.post('/:id/reward-request', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    await syncManualQuizzes();
    const quiz = await ManualQuiz.findOne({ id: req.params.id }).lean();
    if (!quiz || quiz.cancelledAt) return res.status(404).json({ error: 'Quiz not found.' });
    if (!canSelectWinners(req.adminUser, quiz)) {
      return res.status(403).json({ error: 'Winner Selection is only for an admin or the staff host of this topic.' });
    }
    if (quizStatus(quiz) !== 'closed') {
      return res.status(409).json({ error: 'Winner Selection opens after the quiz closes.' });
    }
    if (['pending', 'given', 'done'].includes(quiz.rewardStatus)) {
      return res.status(409).json({ error: `Reward is already ${quiz.rewardStatus}.` });
    }
    const picks = Array.isArray(req.body.winners) ? req.body.winners : [];
    if (!picks.length || picks.length > 3) {
      return res.status(400).json({ error: 'Select 1 to 3 winners (1st, 2nd, 3rd).' });
    }
    const participants = await topicParticipants(quiz.topicId);
    const byId = new Map(participants.map(p => [p.userId, p]));
    const seenUsers = new Set();
    const seenPositions = new Set();
    let totalRp = 0;
    const winners = [];
    for (const pick of picks) {
      const position = Number(pick.position);
      const userId = String(pick.userId || '');
      const rpAmount = Math.round(Number(pick.rpAmount) || 0);
      const plussesAmount = Math.round(Number(pick.plussesAmount) || 0);
      if (![1, 2, 3].includes(position) || seenPositions.has(position)) {
        return res.status(400).json({ error: 'Positions must be 1st, 2nd and 3rd, each once.' });
      }
      if (!byId.has(userId) || seenUsers.has(userId)) {
        return res.status(400).json({ error: 'Every winner must be a participant of this topic, selected once.' });
      }
      if (userId === req.adminUser.id) return res.status(400).json({ error: 'You cannot reward yourself.' });
      if (rpAmount < 1 || rpAmount > 5000 || plussesAmount < 0 || plussesAmount > 100000) {
        return res.status(400).json({ error: 'RP must be at least 1 per winner; Plusses defaults to 0.' });
      }
      seenPositions.add(position);
      seenUsers.add(userId);
      totalRp += rpAmount;
      const p = byId.get(userId);
      winners.push({
        position, userId, name: p.name, username: p.username, avatar: p.avatar,
        rpAmount, plussesAmount, approvalId: newApprovalId(), status: 'Pending',
      });
    }
    if ((quiz.rewardPool || 0) > 0 && totalRp > quiz.rewardPool) {
      return res.status(400).json({ error: `Total RP ${totalRp} is over the reward pool ${quiz.rewardPool} RP.` });
    }
    // Claim the request slot atomically — a double submit cannot create
    // two reward batches.
    const now = Date.now();
    const claimed = await ManualQuiz.findOneAndUpdate(
      { id: quiz.id, rewardStatus: { $in: ['none', 'rejected', null] } },
      { $set: {
        rewardStatus: 'pending', winners,
        rewardRequestedById: req.adminUser.id,
        rewardRequestedByName: req.adminUser.name || req.adminUser.username || '',
        rewardRequestedAt: now, updatedAt: now,
      } },
      { new: true }
    ).lean();
    if (!claimed) return res.status(409).json({ error: 'A reward request already exists for this quiz.' });

    try {
      for (const winner of winners) {
        await upsertApproval({
          id: winner.approvalId,
          requested_by_id: req.adminUser.id,
          requested_by_username: claimed.rewardRequestedByName,
          target_user_id: winner.userId,
          target_username: trunc(winner.username || winner.name, 200),
          transaction_type: 'ADD',
          plusses_amount: winner.plussesAmount,
          rp_amount: winner.rpAmount,
          reason: trunc(`${rp.ordinal(winner.position)} Winner Of ${quiz.topicTitle}`, 2000),
          quiz_id: '', quiz_title: '', quiz_link: '',
          forum_thread_id: quiz.topicId,
          forum_thread_title: trunc(quiz.topicTitle, 200),
          manual_quiz_id: quiz.id,
          granted_by_role: req.adminUser.role,
          status: 'Pending',
          approved_by_id: null, approved_by_username: null,
          created_at: now, actioned_at: null,
          position: winner.position, category: 'general',
          groupId: quiz.id, bonusType: null, flagged: false, flagReason: '',
        });
      }
    } catch (err) {
      // Roll the claim back so the host can retry (e.g. an older manual
      // topic reward already holds a position for this topic).
      await ManualQuiz.findOneAndUpdate(
        { id: quiz.id, rewardStatus: 'pending' },
        { $set: { rewardStatus: 'none', winners: [], updatedAt: Date.now() } }
      ).catch(() => null);
      if (err && err.code === 11000) {
        return res.status(409).json({ error: 'This topic already has a reward for one of these users or positions.' });
      }
      throw err;
    }
    await logAdminAction({
      byId: req.adminUser.id, byName: claimed.rewardRequestedByName,
      action: 'Manual Quiz Reward Requested', targetId: quiz.id, targetType: 'manual-quiz',
      details: `Q-${String(quiz.serial).padStart(3, '0')} "${quiz.topicTitle}" — ${winners.map(w => `${rp.ordinal(w.position)} ${w.name} ${w.rpAmount} RP`).join(', ')}`,
    });
    const admins = await User.find({ role: 'admin' }).select('id').lean();
    for (const admin of admins) {
      if (admin.id !== req.adminUser.id) {
        await notifyUser(admin.id, `🏆 Reward approval needed: Q-${String(quiz.serial).padStart(3, '0')} "${quiz.topicTitle}" — ${totalRp} RP total.`, '/manual-quiz?tab=closed');
      }
    }
    res.json({ success: true, quiz: serializeQuiz(claimed, req.adminUser, participants.length) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Reward request failed.' });
  }
});

// POST /api/manual-quizzes/:id/reward-approve — Admin (PIN) approves
// the pending batch; RP/Plusses credit here, status Pending -> Given.
router.post('/:id/reward-approve', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const quiz = await ManualQuiz.findOne({ id: req.params.id }).lean();
    if (!quiz || quiz.cancelledAt) return res.status(404).json({ error: 'Quiz not found.' });
    if (quiz.rewardStatus !== 'pending') {
      return res.status(409).json({ error: `Reward is ${quiz.rewardStatus || 'none'}, not pending.` });
    }
    const winners = [];
    for (const winner of quiz.winners || []) {
      const approval = await RewardApproval.findOne({ id: winner.approvalId }).lean();
      if (!approval) throw { status: 409, message: 'A reward approval record is missing.' };
      if (approval.status === 'Pending') await approveApproval(approval, req.adminUser);
      winners.push({ ...winner, status: 'Approved' });
    }
    const now = Date.now();
    const updated = await ManualQuiz.findOneAndUpdate(
      { id: quiz.id, rewardStatus: 'pending' },
      { $set: {
        rewardStatus: 'given', winners,
        rewardApprovedById: req.adminUser.id,
        rewardApprovedByName: req.adminUser.name || req.adminUser.username || '',
        rewardApprovedAt: now, updatedAt: now,
      } },
      { new: true }
    ).lean();
    await logAdminAction({
      byId: req.adminUser.id, byName: updated.rewardApprovedByName,
      action: 'Manual Quiz Reward Given', targetId: quiz.id, targetType: 'manual-quiz',
      details: `Q-${String(quiz.serial).padStart(3, '0')} "${quiz.topicTitle}"`,
    });
    res.json({ success: true, quiz: serializeQuiz(updated, req.adminUser, await participantsCount(updated)) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Reward approval failed.' });
  }
});

// POST /api/manual-quizzes/:id/reward-reject — Admin (PIN) rejects the
// pending batch; the host may request again.
router.post('/:id/reward-reject', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const quiz = await ManualQuiz.findOne({ id: req.params.id }).lean();
    if (!quiz || quiz.cancelledAt) return res.status(404).json({ error: 'Quiz not found.' });
    if (quiz.rewardStatus !== 'pending') {
      return res.status(409).json({ error: `Reward is ${quiz.rewardStatus || 'none'}, not pending.` });
    }
    const note = trunc(String(req.body.note || ''), 500);
    const winners = [];
    for (const winner of quiz.winners || []) {
      const approval = await RewardApproval.findOne({ id: winner.approvalId }).lean();
      if (approval && approval.status === 'Pending') await rejectApproval(approval, req.adminUser, note);
      winners.push({ ...winner, status: 'Rejected' });
    }
    const updated = await ManualQuiz.findOneAndUpdate(
      { id: quiz.id, rewardStatus: 'pending' },
      { $set: { rewardStatus: 'rejected', winners, updatedAt: Date.now() } },
      { new: true }
    ).lean();
    await notifyUser(quiz.rewardRequestedById, `🏆 Reward request rejected for "${quiz.topicTitle}".${note ? ` Note: ${note}` : ''}`, '/manual-quiz?tab=closed');
    res.json({ success: true, quiz: serializeQuiz(updated, req.adminUser, await participantsCount(updated)) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Reward rejection failed.' });
  }
});

// POST /api/manual-quizzes/:id/publish — after Given, publish the
// result (Chatgirl winner shout), status Given -> Done.
router.post('/:id/publish', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const quiz = await ManualQuiz.findOne({ id: req.params.id }).lean();
    if (!quiz || quiz.cancelledAt) return res.status(404).json({ error: 'Quiz not found.' });
    if (!canSelectWinners(req.adminUser, quiz)) {
      return res.status(403).json({ error: 'Only an admin or the staff host can publish this result.' });
    }
    if (quiz.rewardStatus !== 'given') {
      return res.status(409).json({ error: 'Result can be published after the reward is Given.' });
    }
    const now = Date.now();
    const updated = await ManualQuiz.findOneAndUpdate(
      { id: quiz.id, rewardStatus: 'given' },
      { $set: { rewardStatus: 'done', rewardPublishedAt: now, rewardPublishedById: req.adminUser.id, updatedAt: now } },
      { new: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Result already published.' });
    const lines = [...(quiz.winners || [])]
      .sort((a, b) => a.position - b.position)
      .map(w => `${rp.ordinal(w.position)} ${w.name} — ${w.rpAmount} RP`)
      .join(' · ');
    await postSystemShout({
      content: `🏆 Quiz Result Q-${String(quiz.serial).padStart(3, '0')}: ${quiz.topicTitle} — ${lines}`,
      source: 'winner', subjectId: quiz.id, dedupeKey: `manual-quiz-result:${quiz.id}`,
    }).catch(() => null);
    await logAdminAction({
      byId: req.adminUser.id, byName: req.adminUser.name || req.adminUser.username || '',
      action: 'Manual Quiz Result Published', targetId: quiz.id, targetType: 'manual-quiz',
      details: `Q-${String(quiz.serial).padStart(3, '0')} "${quiz.topicTitle}" — ${lines}`,
    });
    res.json({ success: true, quiz: serializeQuiz(updated, req.adminUser, await participantsCount(updated)) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Publish failed.' });
  }
});

module.exports = router;
