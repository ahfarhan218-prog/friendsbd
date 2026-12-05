const express = require('express');
const router = express.Router();
const Quiz = require('../models/Quiz');
const QuizSubmission = require('../models/QuizSubmission');
const QuizRating = require('../models/QuizRating');
const RewardApproval = require('../models/RewardApproval');
const Clan = require('../models/Clan');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { logAdminAction } = require('../middleware/admin');
const rp = require('../utils/rp');
const { createBonusApproval, committedRpForQuiz } = require('../utils/approveReward');

// Security (C-2/M-5): quiz management is admin-or-moderator only (DB role,
// never the JWT claim). Players never receive correct answers: GETs strip
// questions[].correct unless the caller is admin/moderator. Submissions
// are authenticated, attributed to the token holder, scored SERVER-SIDE
// from the submitted answers vs the stored correct answers — a client
// score is never trusted — and one submission per user per quiz is
// enforced (unique id + duplicate-key handling), so no one can block or
// impersonate another user's submission. A perfect score earns the quiz's
// rewardAp atomically with the submission (canonical `ap`, mirrored to
// `balance_ap`); the frontend no longer credits AP itself.
const QUIZ_UPDATE_FIELDS = ['title', 'description', 'type', 'rewardAp', 'isPinned', 'isClosed', 'questions',
  // RP Reward System: category, difficulty, pool, forum link, daily, live window, clan battle.
  'category', 'difficulty', 'rpPool', 'forumThreadId', 'forumLink', 'isDaily', 'startsAt', 'endsAt', 'clanBattle'];

async function isStaff(userId) {
  if (!userId) return false;
  const u = await User.findOne({ id: userId }).lean();
  return !!u && (u.role === 'admin' || u.role === 'moderator');
}

async function requireStaff(req, res, next) {
  try {
    if (!(await isStaff(req.user.id))) {
      return res.status(403).json({ error: 'Only admins and moderators can manage quizzes.' });
    }
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function validateQuestions(questions) {
  if (!Array.isArray(questions) || questions.length === 0 || questions.length > 50) return null;
  const out = [];
  for (const q of questions) {
    if (!q || typeof q.q !== 'string' || !q.q.trim()) return null;
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) return null;
    if (!q.options.every(o => typeof o === 'string' && o.length <= 500)) return null;
    const correct = Number(q.correct);
    if (!Number.isInteger(correct) || correct < 0 || correct >= q.options.length) return null;
    out.push({ q: q.q.slice(0, 1000), options: q.options.map(o => o.slice(0, 500)), correct });
  }
  return out;
}

function pickQuizFields(source) {
  const out = {};
  if (!source) return out;
  for (const key of QUIZ_UPDATE_FIELDS) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  if (out.title !== undefined && typeof out.title === 'string') out.title = out.title.slice(0, 200);
  if (out.description !== undefined && typeof out.description === 'string') out.description = out.description.slice(0, 2000);
  if (out.type !== undefined && !['standard', 'live'].includes(out.type)) delete out.type;
  if (out.category !== undefined && !rp.RP_CATEGORIES.includes(out.category)) delete out.category;
  if (out.difficulty !== undefined && !rp.RP_DIFFICULTIES.includes(out.difficulty)) delete out.difficulty;
  if (out.rpPool !== undefined) {
    const n = Number(out.rpPool);
    if (!Number.isFinite(n) || n < 0) delete out.rpPool;
    else out.rpPool = Math.min(Math.floor(n), rp.MAX_RP_POOL);
  }
  if (out.forumThreadId !== undefined && typeof out.forumThreadId === 'string') out.forumThreadId = out.forumThreadId.slice(0, 100);
  if (out.forumLink !== undefined) {
    if (typeof out.forumLink !== 'string' || (out.forumLink !== '' && !rp.isValidInAppLink(out.forumLink))) delete out.forumLink;
    else out.forumLink = out.forumLink.slice(0, 500);
  }
  if (out.isDaily !== undefined) out.isDaily = out.isDaily === true;
  for (const k of ['startsAt', 'endsAt']) {
    if (out[k] !== undefined) {
      const n = Number(out[k]);
      if (!Number.isFinite(n)) delete out[k];
      else out[k] = n;
    }
  }
  if (out.clanBattle !== undefined) {
    const cb = out.clanBattle;
    if (cb === null) out.clanBattle = null;
    else if (cb && typeof cb === 'object' && typeof cb.clanAId === 'string' && typeof cb.clanBId === 'string') {
      out.clanBattle = { clanAId: cb.clanAId.slice(0, 100), clanBId: cb.clanBId.slice(0, 100) };
    } else delete out.clanBattle;
  }
  if (out.rewardAp !== undefined) {
    const r = Number(out.rewardAp);
    if (!Number.isFinite(r) || r < 0) delete out.rewardAp;
    else out.rewardAp = Math.min(Math.floor(r), 500);
  }
  if (out.questions !== undefined) {
    const valid = validateQuestions(out.questions);
    if (!valid) return { __invalidQuestions: true };
    out.questions = valid;
  }
  return out;
}

// Strip correct answers for non-staff callers.
function stripAnswers(quiz) {
  const q = { ...quiz };
  if (Array.isArray(q.questions)) {
    q.questions = q.questions.map(({ q: text, options }) => ({ q: text, options }));
  }
  return q;
}

// GET all quizzes (correct answers stripped for players)
router.get('/', optionalAuth, async (req, res) => {
  try {
    const staff = await isStaff(req.user && req.user.id);
    const quizzes = await Quiz.find({}).lean();
    res.json(staff ? quizzes : quizzes.map(stripAnswers));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Host rating stats for one quiz.
async function quizRatingStats(quizId) {
  const rows = await QuizRating.aggregate([
    { $match: { quizId } },
    { $group: { _id: null, avg: { $avg: '$stars' }, count: { $sum: 1 } } },
  ]);
  if (!rows.length) return { ratingAvg: null, ratingCount: 0 };
  return { ratingAvg: Math.round(rows[0].avg * 10) / 10, ratingCount: rows[0].count };
}

// Can this user manage this quiz? Admin, any moderator, or the quiz host.
async function canManageQuiz(userId, quiz) {
  const u = await User.findOne({ id: userId }).lean();
  if (!u) return false;
  if (u.role === 'admin' || u.role === 'moderator') return true;
  return quiz.creatorId === userId;
}

// GET today's daily quiz (most recent isDaily quiz); 404 {quiz:null} if none.
// NOTE: defined BEFORE GET /:quizId so 'daily' is not read as a quiz id.
router.get('/daily/today', optionalAuth, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ isDaily: true }).sort({ timestamp: -1 }).lean();
    if (!quiz) return res.status(404).json({ quiz: null, error: 'No daily quiz today.' });
    const staff = await isStaff(req.user && req.user.id);
    const out = staff ? quiz : stripAnswers(quiz);
    res.json({ quiz: { ...out, ...(await quizRatingStats(quiz.id)) } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET upcoming live quizzes (type live, startsAt in the future).
router.get('/live/upcoming', optionalAuth, async (req, res) => {
  try {
    const staff = await isStaff(req.user && req.user.id);
    const quizzes = await Quiz.find({ type: 'live', startsAt: { $gt: Date.now() } }).sort({ startsAt: 1 }).lean();
    res.json(staff ? quizzes : quizzes.map(stripAnswers));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET single quiz (correct answers stripped for players)
router.get('/:quizId', optionalAuth, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    const staff = await isStaff(req.user && req.user.id);
    const out = staff ? quiz : stripAnswers(quiz);
    res.json({ ...out, ...(await quizRatingStats(quiz.id)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET quiz participants, ranked (score desc, timestamp asc) — staff/host only.
router.get('/:quizId/participants', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (!(await canManageQuiz(req.user.id, quiz))) {
      return res.status(403).json({ error: 'Only the quiz host, a moderator or an admin can see participants.' });
    }
    const subs = await QuizSubmission.find({ quizId: quiz.id }).sort({ score: -1, timestamp: 1 }).lean();
    const users = await User.find({ id: { $in: subs.map(s => s.userId) } }, { id: 1, username: 1, name: 1, avatar: 1 }).lean();
    const byId = new Map(users.map(u => [u.id, u]));
    res.json(subs.map(s => {
      const u = byId.get(s.userId) || {};
      return { userId: s.userId, username: u.username || u.name || '', avatar: u.avatar || '', score: s.score, timestamp: s.timestamp, flagged: !!s.flagged, durationMs: s.durationMs ?? null };
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET quiz winners — public: approved placement rewards for the quiz.
router.get('/:quizId/winners', async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    const wins = await RewardApproval.find({
      quiz_id: quiz.id, status: 'Approved', bonusType: null, position: { $ne: null },
    }).sort({ position: 1 }).lean();
    res.json(wins.map(w => ({
      position: w.position, userId: w.target_user_id, username: w.target_username,
      rp: w.rp_amount, reason: w.reason, approvedAt: w.actioned_at, quizTitle: w.quiz_title,
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create quiz (admin/moderator only)
router.post('/', authenticateToken, requireStaff, async (req, res) => {
  try {
    const fields = pickQuizFields(req.body);
    if (fields.__invalidQuestions) return res.status(400).json({ error: 'Invalid questions.' });
    if (!fields.title) return res.status(400).json({ error: 'title is required.' });
    if (!fields.questions) return res.status(400).json({ error: 'questions are required.' });
    const creator = await User.findOne({ id: req.user.id }).lean();
    const id = `quiz_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const quiz = await Quiz.findOneAndUpdate(
      { id },
      { $set: { ...fields, id, creatorId: req.user.id, creatorName: creator?.name || creator?.username || '', creatorAvatar: creator?.avatar || '', timestamp: Date.now() } },
      { upsert: true, new: true }
    );
    res.json({ id: quiz.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH update quiz (admin/moderator only, explicit allow-list)
router.patch('/:quizId', authenticateToken, requireStaff, async (req, res) => {
  try {
    const fields = pickQuizFields(req.body);
    if (fields.__invalidQuestions) return res.status(400).json({ error: 'Invalid questions.' });
    const updated = await Quiz.findOneAndUpdate({ id: req.params.quizId }, { $set: fields }, { new: true });
    if (!updated) return res.status(404).json({ error: 'Quiz not found' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE quiz (admin/moderator only)
router.delete('/:quizId', authenticateToken, requireStaff, async (req, res) => {
  try {
    const deleted = await Quiz.findOneAndDelete({ id: req.params.quizId });
    if (!deleted) return res.status(404).json({ error: 'Quiz not found' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET quiz submissions by user (self or staff only)
router.get('/submissions/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id && !(await isStaff(req.user.id))) {
      return res.status(403).json({ error: 'Not authorized.' });
    }
    const submissions = await QuizSubmission.find({ userId: req.params.userId }).lean();
    res.json(submissions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST submit quiz answers — server-side scoring, one submission per user.
router.post('/submissions', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { quizId, answers, durationMs, startedAt } = req.body;
    if (!quizId || typeof quizId !== 'string') {
      return res.status(400).json({ error: 'quizId required.' });
    }
    if (!Array.isArray(answers)) {
      return res.status(400).json({ error: 'answers (array of chosen option indexes) required.' });
    }
    const quiz = await Quiz.findOne({ id: quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (quiz.isClosed) return res.status(400).json({ error: 'Quiz is closed.' });
    // Live rooms: submissions only inside [startsAt, endsAt].
    if (quiz.type === 'live' && (quiz.startsAt || quiz.endsAt)) {
      const now = Date.now();
      if (quiz.startsAt && now < quiz.startsAt) return res.status(409).json({ error: 'Live quiz has not started yet.' });
      if (quiz.endsAt && now > quiz.endsAt) return res.status(409).json({ error: 'Live quiz has ended.' });
    }
    if (answers.length !== (quiz.questions || []).length) {
      return res.status(400).json({ error: 'Answer every question.' });
    }
    // Server-side scoring: compare each submitted index to the stored
    // correct index. A client-supplied score is ignored entirely.
    let score = 0;
    for (let i = 0; i < quiz.questions.length; i++) {
      if (Number(answers[i]) === quiz.questions[i].correct) score += 1;
    }
    const total = quiz.questions.length;
    const perfect = score === total && total > 0;
    const id = `${userId}_${quizId}`;
    const existing = await QuizSubmission.findOne({ id }).lean();
    if (existing) return res.status(400).json({ error: 'Already submitted' });

    const submission = { id, userId, quizId, quizTitle: quiz.title, score, total, timestamp: Date.now() };
    // Duration + anti-cheat flag: under 2000ms per question is impossible.
    const dur = Number(durationMs) || (Number(startedAt) ? Date.now() - Number(startedAt) : null);
    if (dur !== null && Number.isFinite(dur) && dur >= 0) submission.durationMs = Math.floor(dur);
    submission.flagged = rp.isSuspiciousDuration(submission.durationMs, total);
    try {
      await QuizSubmission.create(submission);
    } catch (dupErr) {
      if (dupErr && dupErr.code === 11000) {
        return res.status(400).json({ error: 'Already submitted' });
      }
      throw dupErr;
    }

    // Perfect score: grant the quiz reward atomically (server-side only).
    let rewardAp = 0;
    let newBalanceAp = null;
    let newTotalAp = null;
    if (perfect) {
      rewardAp = Math.min(Math.max(Number(quiz.rewardAp) || 0, 0), 500);
      if (rewardAp > 0) {
        // FIX-06: return the new canonical balances so the client can
        // sync its session copy absolutely — the old client added
        // rewardAp to a possibly-stale local base, which drifted.
        const updated = await User.findOneAndUpdate(
          { id: userId },
          { $inc: { ap: rewardAp, balance_ap: rewardAp, totalAp: rewardAp, weeklyAp: rewardAp } },
          { new: true }
        ).lean();
        if (updated) { newBalanceAp = updated.ap; newTotalAp = updated.totalAp; }
      }
    }
    res.json({ ...submission, perfect, rewardAp, newBalanceAp, newTotalAp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST close a quiz — host/admin/mod. Computes placements from submissions
// (score desc, timestamp asc): top 3 get placement approvals (presets x
// difficulty, pool-checked), every other participant gets a participation
// approval (+5 RP). All Pending, one shared groupId. Idempotent: if a
// close group already exists for the quiz, it is returned, not duplicated.
// Pool note: placements are pool-checked strictly (409 if they alone
// exceed the remaining pool); participation approvals are created in rank
// order only while pool remains, and the rest are reported as
// skippedParticipation instead of failing the whole close.
// Clan battle: if quiz.clanBattle is set, the clan whose members scored
// higher wins; each winning-clan participant gets a +20 RP clan bonus
// approval, the clan gains rpTotal and a trophy.
router.post('/:quizId/close', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (!(await canManageQuiz(req.user.id, quiz))) {
      return res.status(403).json({ error: 'Only the quiz host, a moderator or an admin can close this quiz.' });
    }
    const groupId = `close_${quiz.id}`;
    const closer = await User.findOne({ id: req.user.id }).lean();
    const existing = await RewardApproval.find({ groupId }).sort({ created_at: 1 }).lean();
    if (existing.length) {
      return res.json({
        success: true, groupId, alreadyClosed: true,
        placements: existing.filter(a => a.bonusType === null),
        participation: existing.filter(a => a.bonusType === 'participation'),
        skippedParticipation: 0, clanBattle: null,
      });
    }
    const subs = await QuizSubmission.find({ quizId: quiz.id }).sort({ score: -1, timestamp: 1 }).lean();
    const pool = quiz.rpPool ?? rp.DEFAULT_RP_POOL;
    // Placements first (strict pool check).
    const top = subs.slice(0, 3);
    const placementRp = top.map((_, i) => rp.computeQuizRp(i + 1, quiz.difficulty));
    const placementTotal = placementRp.reduce((s, n) => s + n, 0);
    const committed = await committedRpForQuiz(quiz.id);
    if (!rp.poolAllows(pool, committed, placementTotal)) {
      return res.status(409).json({ error: 'Quiz RP pool cannot cover the top-3 placements.', pool, committed, needed: placementTotal });
    }
    let runningCommitted = committed + placementTotal;
    const placements = [];
    for (let i = 0; i < top.length; i++) {
      const target = await User.findOne({ id: top[i].userId }).lean();
      if (!target) continue;
      const created = await createBonusApproval({
        target, quiz, groupId, bonusType: null, rpAmount: placementRp[i],
        reason: `${rp.ordinal(i + 1)} place in ${quiz.title}`,
        requesterId: req.user.id, requesterName: closer?.name || closer?.username || '',
        position: i + 1,
      });
      if (created) placements.push(created);
    }
    // Participation (+5 RP) in rank order while pool remains.
    const participation = [];
    let skippedParticipation = 0;
    for (const sub of subs.slice(3)) {
      if (!rp.poolAllows(pool, runningCommitted, rp.PARTICIPATION_RP)) { skippedParticipation += 1; continue; }
      const target = await User.findOne({ id: sub.userId }).lean();
      if (!target) { skippedParticipation += 1; continue; }
      const created = await createBonusApproval({
        target, quiz, groupId, bonusType: 'participation', rpAmount: rp.PARTICIPATION_RP,
        reason: `Participation in ${quiz.title}`,
        requesterId: req.user.id, requesterName: closer?.name || closer?.username || '',
      });
      if (created) { participation.push(created); runningCommitted += rp.PARTICIPATION_RP; }
      else skippedParticipation += 1;
    }
    // Clan battle (minimal, pool-checked via createBonusApproval).
    let clanBattle = null;
    if (quiz.clanBattle && quiz.clanBattle.clanAId && quiz.clanBattle.clanBId) {
      const [clanA, clanB] = await Promise.all([
        Clan.findOne({ id: quiz.clanBattle.clanAId }).lean(),
        Clan.findOne({ id: quiz.clanBattle.clanBId }).lean(),
      ]);
      if (clanA && clanB) {
        const memberClan = new Map();
        for (const m of clanA.members || []) memberClan.set(m.userId, clanA);
        for (const m of clanB.members || []) memberClan.set(m.userId, clanB);
        const totals = { [clanA.id]: 0, [clanB.id]: 0 };
        for (const s of subs) {
          const c = memberClan.get(s.userId);
          if (c) totals[c.id] += s.score || 0;
        }
        if (totals[clanA.id] !== totals[clanB.id]) {
          const winner = totals[clanA.id] > totals[clanB.id] ? clanA : clanB;
          const winnerSubs = subs.filter(s => memberClan.get(s.userId)?.id === winner.id);
          let bonuses = 0;
          for (const s of winnerSubs) {
            const target = await User.findOne({ id: s.userId }).lean();
            if (!target) continue;
            const created = await createBonusApproval({
              target, quiz, groupId, bonusType: 'clan', rpAmount: 20,
              reason: `Clan battle win — ${quiz.title}`,
              requesterId: req.user.id, requesterName: closer?.name || closer?.username || '',
            });
            if (created) bonuses += 1;
          }
          const trophy = `Clan battle win — ${quiz.title}`;
          await Clan.findOneAndUpdate(
            { id: winner.id },
            { $inc: { rpTotal: bonuses * 20 }, $addToSet: { trophies: trophy } }
          );
          clanBattle = { winnerClanId: winner.id, winnerClanName: winner.name, winnerScore: totals[winner.id], bonuses };
        } else {
          clanBattle = { winnerClanId: null, winnerClanName: null, winnerScore: totals[clanA.id], bonuses: 0, tie: true };
        }
      }
    }
    await Quiz.findOneAndUpdate({ id: quiz.id }, { $set: { isClosed: true } });
    await logAdminAction({
      byId: req.user.id, byName: closer?.name || closer?.username || '',
      action: 'Quiz Closed (RP rewards)',
      targetId: quiz.id, targetType: 'quiz',
      details: `${placements.length} placement(s), ${participation.length} participation, ${skippedParticipation} skipped (pool) — group ${groupId}`,
    });
    res.json({ success: true, groupId, alreadyClosed: false, placements, participation, skippedParticipation, clanBattle });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST rate the host of a quiz — auth, {stars 1-5}, one per user (upsert).
router.post('/:quizId/rate', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    const stars = Number(req.body.stars);
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
      return res.status(400).json({ error: 'stars must be an integer 1-5.' });
    }
    const id = `${req.user.id}_${quiz.id}`;
    await QuizRating.findOneAndUpdate(
      { id },
      { $set: { id, userId: req.user.id, quizId: quiz.id, stars, created_at: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ success: true, ...(await quizRatingStats(quiz.id)) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
