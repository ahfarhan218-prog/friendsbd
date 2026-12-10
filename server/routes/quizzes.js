const express = require('express');
const router = express.Router();
const Quiz = require('../models/Quiz');
const QuizSubmission = require('../models/QuizSubmission');
const QuizRating = require('../models/QuizRating');
const QuizReminder = require('../models/QuizReminder');
const QuizLifeline = require('../models/QuizLifeline');
const RewardApproval = require('../models/RewardApproval');
const Clan = require('../models/Clan');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { logAdminAction } = require('../middleware/admin');
const rp = require('../utils/rp');
// Template Shop (2026-12-10): "Today Active Point" tracking — AP earned
// today (Dhaka day), reused from the existing grant paths.
const { recordApEarned } = require('../utils/apToday');
const { gradeWrittenAnswer, notifyQuizStart } = require('../utils/liveQuiz');
const { createBonusApproval, committedRpForQuiz } = require('../utils/approveReward');
const { isPremiumActive } = require('../utils/membership');

// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// Elite-only quiz (Quiz.eliteOnly): only ACTIVE Elite members may see
// it, join it or submit answers. Reads allow staff (they manage
// quizzes); PLAYING (submissions, live answers, lifelines, reminders,
// ratings) requires active Elite with no staff exemption — playing is
// not managing. Creation requires staff AND (active Elite or admin).
//
// Prize: an Elite quiz is always difficulty 'hard' with an RP pool of
// at least 440, so the EXISTING close flow awards 1st 200 / 2nd 140 /
// 3rd 100 RP (rp.computeQuizRp: base 100/70/50 × hard 2, capped at
// 200) through the normal RP approval path — no parallel reward path.
const ELITE_QUIZ_POOL = 440; // 200 + 140 + 100
const ELITE_QUIZ_PRIZES = { 1: 200, 2: 140, 3: 100 };

async function callerIsElite(userId) {
  if (!userId) return false;
  const u = await User.findOne({ id: userId }).lean();
  return isPremiumActive(u);
}

// Read gate: staff and active Elite may see an Elite quiz; anyone else
// gets a 403. Returns true when the caller may proceed.
async function canSeeEliteQuiz(req, res, quiz) {
  if (!quiz.eliteOnly) return true;
  if (await isStaff(req.user && req.user.id)) return true;
  if (await callerIsElite(req.user && req.user.id)) return true;
  res.status(403).json({ error: 'This quiz is for active Elite members.' });
  return false;
}

// Play gate: active Elite only (no staff exemption). Returns true when
// the caller may play; sends the 403 itself otherwise.
async function requireElitePlayer(req, res, quiz) {
  if (!quiz.eliteOnly) return true;
  if (await callerIsElite(req.user.id)) return true;
  res.status(403).json({ error: 'This quiz is for active Elite members.' });
  return false;
}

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
const QUIZ_UPDATE_FIELDS = ['title', 'description', 'type', 'rewardAp', 'isPinned', 'isClosed', 'questions', 'eliteOnly',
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
    // Written questions (kind 'written') are answered by typing: they need
    // an answerText and/or keywords, and carry a per-question time limit.
    // A missing kind means 'mcq' (every quiz created before this feature).
    const kind = q.kind === 'written' ? 'written' : 'mcq';
    if (kind === 'written') {
      const answerText = typeof q.answerText === 'string' ? q.answerText.trim().slice(0, 500) : '';
      const keywords = Array.isArray(q.keywords)
        ? q.keywords.filter(k => typeof k === 'string' && k.trim()).slice(0, 10).map(k => k.trim().slice(0, 100))
        : [];
      if (!answerText && keywords.length === 0) return null;
      const tl = [15, 30, 60].includes(Number(q.timeLimit)) ? Number(q.timeLimit) : 30;
      out.push({ kind, q: q.q.slice(0, 1000), options: [], correct: -1, answerText, keywords, timeLimit: tl });
      continue;
    }
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) return null;
    if (!q.options.every(o => typeof o === 'string' && o.length <= 500)) return null;
    const correct = Number(q.correct);
    if (!Number.isInteger(correct) || correct < 0 || correct >= q.options.length) return null;
    out.push({ kind: 'mcq', q: q.q.slice(0, 1000), options: q.options.map(o => o.slice(0, 500)), correct, timeLimit: 30 });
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
  if (out.eliteOnly !== undefined) out.eliteOnly = out.eliteOnly === true;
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

// One question as a player may see it: text, kind, time limit, and (MCQ)
// options — never the correct index, the written answerText, or keywords.
function publicQuestion(q) {
  if (!q) return null;
  return {
    q: q.q,
    options: Array.isArray(q.options) ? q.options : [],
    kind: q.kind || 'mcq',
    timeLimit: q.timeLimit || 30,
  };
}

// Strip correct answers for non-staff callers (staff see the full quiz,
// including written answerText/keywords, so they can edit it).
function stripAnswers(quiz, staff = false) {
  if (staff) return quiz;
  const q = { ...quiz };
  if (Array.isArray(q.questions)) {
    q.questions = q.questions.map(publicQuestion);
  }
  return q;
}

// Grant the perfect-score AP exactly once (guarded by apGranted on the
// submission). Returns the grant result; { alreadyGranted: true } when a
// previous call already paid it out.
async function grantPerfectAp(userId, quiz, submissionId) {
  const rewardAp = Math.min(Math.max(Number(quiz.rewardAp) || 0, 0), 500);
  if (rewardAp <= 0) return { rewardAp: 0, newBalanceAp: null, newTotalAp: null };
  const claimed = await QuizSubmission.findOneAndUpdate(
    { id: submissionId, apGranted: { $ne: true } },
    { $set: { apGranted: true } },
    { new: true }
  ).lean();
  if (!claimed) return { rewardAp: 0, newBalanceAp: null, newTotalAp: null, alreadyGranted: true };
  // E14 follow-up: weeklyAp must reset on week rollover (Monday,
  // Dhaka) in the SAME atomic write — a plain $inc lets the Monday
  // global reset (server/index.js resetLeaderboardPoints) wipe the
  // week's first grant when it lands before the reset tick stamps
  // lastWeeklyReset. Aggregation-pipeline update, same FIX-07
  // 2-decimal rounding as /api/ap/adjust.
  const weekKey = (() => { const d = new Date(); const day = d.getDay(); const diff = d.getDate() - day + (day === 0 ? -6 : 1); const m = new Date(d.setDate(diff)); return m.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); })();
  const round2 = (field, delta) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, delta] }, 2] });
  const updated = await User.findOneAndUpdate(
    { id: userId },
    [{ $set: {
      ap: round2('ap', rewardAp),
      balance_ap: round2('balance_ap', rewardAp),
      totalAp: round2('totalAp', rewardAp),
      weeklyAp: { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, round2('weeklyAp', rewardAp), { $round: [rewardAp, 2] }] },
      lastWeeklyReset: weekKey,
    } }],
    { new: true }
  ).lean();
  // Template Shop: track AP earned today (Dhaka day) for the identity
  // card's "Today Active Point" box. Best-effort — never breaks the grant.
  await recordApEarned(userId, rewardAp);
  return { rewardAp, newBalanceAp: updated ? updated.ap : null, newTotalAp: updated ? updated.totalAp : null };
}

// Emit the live leaderboard (top 10 scores, usernames only — never answer
// text) to everyone in the quiz room. Best-effort: never throws.
async function emitLiveLeaderboard(quizId) {
  try {
    const em = global.__socketEmitter;
    if (!em || typeof em.emitToRoom !== 'function') return;
    const subs = await QuizSubmission.find({ quizId }).sort({ score: -1, timestamp: 1 }).limit(10).lean();
    const users = await User.find(
      { id: { $in: subs.map(s => s.userId) } },
      { id: 1, username: 1, name: 1 }
    ).lean();
    const byId = new Map(users.map(u => [u.id, u]));
    em.emitToRoom(`quiz:${quizId}`, 'quiz:leaderboard', {
      quizId,
      leaders: subs.map((s, i) => ({
        rank: i + 1,
        userId: s.userId,
        username: byId.get(s.userId)?.username || byId.get(s.userId)?.name || '',
        score: s.score || 0,
      })),
    });
  } catch { /* best-effort */ }
}

// Emit the currently open live question to the quiz room (public shape).
function emitLiveQuestion(quiz, questionIndex) {
  try {
    const em = global.__socketEmitter;
    if (!em || typeof em.emitToRoom !== 'function') return;
    const q = (quiz.questions || [])[questionIndex];
    if (!q) return;
    const deadlineMs = (q.kind || 'mcq') === 'written' ? Date.now() + (q.timeLimit || 30) * 1000 : null;
    em.emitToRoom(`quiz:${quiz.id}`, 'quiz:question', {
      quizId: quiz.id,
      questionIndex,
      question: publicQuestion(q),
      deadlineMs,
      totalQuestions: (quiz.questions || []).length,
    });
  } catch { /* best-effort */ }
}

// GET all quizzes (correct answers stripped for players). Elite-only
// quizzes are hidden from non-Elite callers (staff see everything).
router.get('/', optionalAuth, async (req, res) => {
  try {
    const staff = await isStaff(req.user && req.user.id);
    const canSeeElite = staff || (await callerIsElite(req.user && req.user.id));
    const quizzes = await Quiz.find({}).lean();
    res.json(quizzes.filter((q) => !q.eliteOnly || canSeeElite).map(q => stripAnswers(q, staff)));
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
    if (quiz.eliteOnly && !(await canSeeEliteQuiz(req, res, quiz))) return;
    const staff = await isStaff(req.user && req.user.id);
    const out = stripAnswers(quiz, staff);
    res.json({ quiz: { ...out, ...(await quizRatingStats(quiz.id)) } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET upcoming live quizzes (type live, startsAt in the future).
router.get('/live/upcoming', optionalAuth, async (req, res) => {
  try {
    const staff = await isStaff(req.user && req.user.id);
    const canSeeElite = staff || (await callerIsElite(req.user && req.user.id));
    const quizzes = await Quiz.find({ type: 'live', startsAt: { $gt: Date.now() } }).sort({ startsAt: 1 }).lean();
    res.json(quizzes.filter((q) => !q.eliteOnly || canSeeElite).map(q => stripAnswers(q, staff)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET the Home quiz card data: live-now + upcoming + today's daily quiz,
// each with a REAL player count (QuizSubmission rows). No fake entries:
// an empty result is empty arrays/null, and the Home card hides itself.
// NOTE: defined BEFORE GET /:quizId so 'live-now' is not read as a quiz id.
router.get('/live-now', optionalAuth, async (req, res) => {
  try {
    const now = Date.now();
    const staff = await isStaff(req.user && req.user.id);
    const [started, upcoming, daily] = await Promise.all([
      Quiz.find({
        type: 'live', isClosed: { $ne: true },
        $or: [{ startedAt: { $lte: now } }, { startsAt: { $lte: now } }],
      }).sort({ startsAt: 1 }).lean(),
      Quiz.find({ type: 'live', isClosed: { $ne: true }, startsAt: { $gt: now } }).sort({ startsAt: 1 }).lean(),
      Quiz.findOne({ isDaily: true }).sort({ timestamp: -1 }).lean(),
    ]);
    const live = started.filter(q => !(q.endsAt && q.endsAt <= now));
    const ids = [...new Set([...live, ...upcoming].map(q => q.id))];
    const counts = ids.length
      ? await QuizSubmission.aggregate([
          { $match: { quizId: { $in: ids } } },
          { $group: { _id: '$quizId', n: { $sum: 1 } } },
        ])
      : [];
    const byId = new Map(counts.map(c => [c._id, c.n]));
    const withCount = (q) => ({ ...stripAnswers(q, staff), playerCount: byId.get(q.id) || 0 });
    // Elite-only live rooms are hidden from non-Elite callers.
    const canSeeElite = staff || (await callerIsElite(req.user && req.user.id));
    const visible = (q) => !q.eliteOnly || canSeeElite;
    res.json({
      live: live.filter(visible).map(withCount),
      upcoming: upcoming.filter(visible).map(withCount),
      daily: daily && visible(daily) ? withCount(daily) : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── "Notify Me" bell for scheduled live quizzes ───────────────────────────
// GET /:quizId/remind — has the caller opted in? POST — opt in (idempotent).
// DELETE — opt out. Reminders are stored per (user, quiz); the watcher
// notifies bell users 5 minutes before the start.
router.get('/:quizId/remind', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (!(await requireElitePlayer(req, res, quiz))) return;
    const r = await QuizReminder.findOne({ userId: req.user.id, quizId: req.params.quizId }).lean();
    res.json({ reminded: !!r });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/:quizId/remind', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (quiz.type !== 'live') return res.status(400).json({ error: 'Reminders are for live quizzes.' });
    if (quiz.isClosed) return res.status(400).json({ error: 'Quiz is closed.' });
    if (!(await requireElitePlayer(req, res, quiz))) return;
    const id = `${req.user.id}_${req.params.quizId}`;
    await QuizReminder.findOneAndUpdate(
      { id },
      { $setOnInsert: { id, userId: req.user.id, quizId: req.params.quizId, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    res.json({ reminded: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:quizId/remind', authenticateToken, async (req, res) => {
  try {
    await QuizReminder.deleteOne({ userId: req.user.id, quizId: req.params.quizId });
    res.json({ reminded: false });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST start a live room NOW — host/admin/mod. Opens question 0, starts
// the window (startsAt = now even when it was scheduled later), and runs
// the GAME_ALERT fan-out + socket toast immediately.
router.post('/:quizId/start', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (quiz.type !== 'live') return res.status(400).json({ error: 'Only live quizzes have a room to start.' });
    if (quiz.isClosed) return res.status(400).json({ error: 'Quiz is closed — reopen it first.' });
    if (!(await canManageQuiz(req.user.id, quiz))) {
      return res.status(403).json({ error: 'Only the quiz host, a moderator or an admin can start this quiz.' });
    }
    const now = Date.now();
    const updated = await Quiz.findOneAndUpdate(
      { id: quiz.id },
      { $set: { startedAt: now, startsAt: now, currentQuestion: 0, startNotified: true, isClosed: false } },
      { new: true }
    ).lean();
    await notifyQuizStart(updated).catch(() => {});
    emitLiveQuestion(updated, 0);
    res.json({ success: true, quiz: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST advance the live room — host/admin/mod. Body { questionIndex? }:
// without it, advance one step (skip). Past the last question the room
// ends (currentQuestion = questions.length, 'quiz:room-ended' emitted);
// closing + RP placements still go through POST /:quizId/close.
router.post('/:quizId/next', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (quiz.type !== 'live') return res.status(400).json({ error: 'Only live quizzes have a room.' });
    if (!(await canManageQuiz(req.user.id, quiz))) {
      return res.status(403).json({ error: 'Only the quiz host, a moderator or an admin can advance this quiz.' });
    }
    const total = (quiz.questions || []).length;
    const target = req.body && Number.isInteger(req.body.questionIndex)
      ? req.body.questionIndex
      : (quiz.currentQuestion ?? -1) + 1;
    if (!Number.isInteger(target) || target < 0 || target > total) {
      return res.status(400).json({ error: 'questionIndex out of range.' });
    }
    const updated = await Quiz.findOneAndUpdate(
      { id: quiz.id },
      { $set: { currentQuestion: target } },
      { new: true }
    ).lean();
    if (target >= total) {
      const em = global.__socketEmitter;
      if (em && typeof em.emitToRoom === 'function') {
        em.emitToRoom(`quiz:${quiz.id}`, 'quiz:room-ended', { quizId: quiz.id });
      }
    } else {
      emitLiveQuestion(updated, target);
    }
    res.json({ success: true, currentQuestion: target, totalQuestions: total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST answer the currently open live question — one answer per question
// per user, graded server-side immediately. Body:
// { questionIndex, optionIndex?, text?, ms? } — ms is the time the player
// took on this question (written answers under 2000ms are flagged, not
// rejected). The leaderboard is emitted to the room after every answer.
router.post('/:quizId/live-answer', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (quiz.type !== 'live') return res.status(400).json({ error: 'Live answers are for live quizzes.' });
    if (quiz.isClosed) return res.status(400).json({ error: 'Quiz is closed.' });
    if (!(await requireElitePlayer(req, res, quiz))) return;
    const now = Date.now();
    if (quiz.startsAt && now < quiz.startsAt) return res.status(409).json({ error: 'Live quiz has not started yet.' });
    if (quiz.endsAt && now > quiz.endsAt) return res.status(409).json({ error: 'Live quiz has ended.' });
    const questionIndex = Number(req.body && req.body.questionIndex);
    if (!Number.isInteger(questionIndex) || questionIndex < 0 || questionIndex >= (quiz.questions || []).length) {
      return res.status(400).json({ error: 'questionIndex out of range.' });
    }
    if ((quiz.currentQuestion ?? -1) !== questionIndex) {
      return res.status(409).json({ error: 'That question is not open right now.' });
    }
    const q = quiz.questions[questionIndex];
    const kind = q.kind || 'mcq';
    const optionIndex = typeof req.body.optionIndex === 'number' ? req.body.optionIndex : undefined;
    const text = typeof req.body.text === 'string' ? req.body.text.slice(0, 1000) : undefined;
    const ms = Number(req.body.ms);
    const answerMs = Number.isFinite(ms) && ms >= 0 ? Math.floor(ms) : undefined;
    if (kind === 'mcq' && optionIndex === undefined) {
      return res.status(400).json({ error: 'optionIndex is required for this question.' });
    }
    // A blank written answer (timer ran out) counts as wrong, not a 400.
    const correct = kind === 'written'
      ? gradeWrittenAnswer(text, q.answerText, q.keywords)
      : Number(optionIndex) === q.correct;
    // A typed answer in under 2s is implausible (same 2000ms rule as
    // rp.isSuspiciousDuration) — flagged for the host, never auto-rejected.
    const flagged = kind === 'written' && answerMs !== undefined && answerMs < 2000;
    const record = { questionIndex, optionIndex, text, correct, flagged, ms: answerMs };
    const id = `${userId}_${quiz.id}`;
    // One answer per question per user. The guarded $push below only
    // inserts when no answer for this question exists yet — but an upsert
    // against an EXISTING doc whose filter does not match tries to INSERT
    // and dies with a duplicate-key 11000, so the two cases are split:
    // existing doc → plain update (no upsert); new doc → upsert.
    const existingSub = await QuizSubmission.findOne({ id }).lean();
    if (existingSub && (existingSub.answers || []).some(a => a.questionIndex === questionIndex)) {
      return res.status(400).json({ error: 'Already answered this question.' });
    }
    if (existingSub) {
      const pushed = await QuizSubmission.updateOne(
        { id, 'answers.questionIndex': { $ne: questionIndex } },
        { $push: { answers: record } }
      );
      if (pushed.modifiedCount === 0) {
        return res.status(400).json({ error: 'Already answered this question.' });
      }
    } else {
      // Guarded upsert: the $ne filter also applies when a racer created
      // the doc between the findOne above and this call — then the filter
      // does not match and the insert dies with 11000, which is a
      // duplicate answer (400), not a server error.
      try {
        await QuizSubmission.findOneAndUpdate(
          { id, 'answers.questionIndex': { $ne: questionIndex } },
          {
            $setOnInsert: {
              id, userId, quizId: quiz.id, quizTitle: quiz.title,
              score: 0, total: (quiz.questions || []).length, timestamp: Date.now(),
            },
            $push: { answers: record },
          },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
      } catch (e) {
        if (e && e.code === 11000) {
          return res.status(400).json({ error: 'Already answered this question.' });
        }
        throw e;
      }
    }
    const sub = await QuizSubmission.findOne({ id }).lean();
    const answers = sub.answers || [];
    const score = answers.reduce((s, a) => s + (a.correct ? 1 : 0), 0);
    const total = (quiz.questions || []).length;
    const completed = answers.length >= total && total > 0;
    const durationMs = answers.reduce((s, a) => s + (Number(a.ms) || 0), 0);
    const flaggedTotal = rp.isSuspiciousDuration(durationMs, total) || answers.some(a => a.flagged);
    await QuizSubmission.findOneAndUpdate(
      { id },
      { $set: { score, completed, durationMs, flagged: flaggedTotal } }
    );
    let grant = { rewardAp: 0, newBalanceAp: null, newTotalAp: null };
    const perfect = completed && score === total;
    if (perfect) grant = await grantPerfectAp(userId, quiz, id);
    await emitLiveLeaderboard(quiz.id);
    res.json({
      success: true, questionIndex, correct, score, total, completed, perfect,
      rewardAp: grant.rewardAp, newBalanceAp: grant.newBalanceAp, newTotalAp: grant.newTotalAp,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET live answers for the host — staff/host only. Written answer text is
// visible here (and only here) so the host can review + manually mark.
router.get('/:quizId/live-answers', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (!(await canManageQuiz(req.user.id, quiz))) {
      return res.status(403).json({ error: 'Only the quiz host, a moderator or an admin can see live answers.' });
    }
    const subs = await QuizSubmission.find({ quizId: quiz.id }).lean();
    const users = await User.find(
      { id: { $in: subs.map(s => s.userId) } },
      { id: 1, username: 1, name: 1, avatar: 1 }
    ).lean();
    const byId = new Map(users.map(u => [u.id, u]));
    const rows = [];
    for (const s of subs) {
      const u = byId.get(s.userId) || {};
      for (const a of s.answers || []) {
        rows.push({
          userId: s.userId,
          username: u.username || u.name || '',
          avatar: u.avatar || '',
          questionIndex: a.questionIndex,
          optionIndex: a.optionIndex,
          text: a.text,
          correct: !!a.correct,
          flagged: !!a.flagged,
          ms: a.ms ?? null,
          timestamp: s.timestamp,
        });
      }
    }
    rows.sort((a, b) => (a.questionIndex - b.questionIndex) || ((b.timestamp || 0) - (a.timestamp || 0)));
    res.json(rows.slice(0, 200));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST manually mark a written answer — host/admin/mod. Flips the stored
// correctness, recomputes the score, and grants the perfect-score AP if
// the mark completes a perfect run (once — apGranted guard; never
// clawed back if a later mark un-perfects it).
router.post('/:quizId/mark', authenticateToken, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (!(await canManageQuiz(req.user.id, quiz))) {
      return res.status(403).json({ error: 'Only the quiz host, a moderator or an admin can mark answers.' });
    }
    const targetUserId = req.body && req.body.userId;
    const questionIndex = Number(req.body && req.body.questionIndex);
    const correct = req.body && req.body.correct === true;
    if (typeof targetUserId !== 'string' || !targetUserId) {
      return res.status(400).json({ error: 'userId is required.' });
    }
    if (!Number.isInteger(questionIndex) || questionIndex < 0 || questionIndex >= (quiz.questions || []).length) {
      return res.status(400).json({ error: 'questionIndex out of range.' });
    }
    const id = `${targetUserId}_${quiz.id}`;
    const sub = await QuizSubmission.findOne({ id }).lean();
    if (!sub) return res.status(404).json({ error: 'No submission from that user.' });
    const answers = (sub.answers || []).map(a =>
      a.questionIndex === questionIndex ? { ...a, correct } : a
    );
    if (!answers.some(a => a.questionIndex === questionIndex)) {
      return res.status(404).json({ error: 'That user has not answered this question.' });
    }
    const score = answers.reduce((s, a) => s + (a.correct ? 1 : 0), 0);
    const total = (quiz.questions || []).length;
    const completed = answers.length >= total && total > 0;
    await QuizSubmission.findOneAndUpdate({ id }, { $set: { answers, score, completed } });
    let grant = { rewardAp: 0, newBalanceAp: null, newTotalAp: null };
    const perfect = completed && score === total;
    if (perfect) grant = await grantPerfectAp(targetUserId, quiz, id);
    const marker = await User.findOne({ id: req.user.id }).lean();
    await logAdminAction({
      byId: req.user.id, byName: marker?.name || marker?.username || '',
      action: `Quiz answer marked ${correct ? 'correct' : 'incorrect'}`,
      targetId: quiz.id, targetType: 'quiz',
      details: `${targetUserId} Q${questionIndex + 1} in "${quiz.title}" — score now ${score}/${total}`,
    }).catch(() => {});
    await emitLiveLeaderboard(quiz.id);
    res.json({ success: true, score, total, perfect, rewardAp: grant.rewardAp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET single quiz (correct answers stripped for players). Elite-only
// quizzes 403 for non-Elite callers (staff may still manage them).
router.get('/:quizId', optionalAuth, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (!(await canSeeEliteQuiz(req, res, quiz))) return;
    const staff = await isStaff(req.user && req.user.id);
    const out = stripAnswers(quiz, staff);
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

// POST create quiz (admin/moderator only). An Elite-only quiz needs
// its creator to be active Elite too (admins exempt) and is forced to
// difficulty 'hard' with an RP pool of at least 440 — that is what
// makes the close flow award 1st 200 / 2nd 140 / 3rd 100 RP.
router.post('/', authenticateToken, requireStaff, async (req, res) => {
  try {
    const fields = pickQuizFields(req.body);
    if (fields.__invalidQuestions) return res.status(400).json({ error: 'Invalid questions.' });
    if (!fields.title) return res.status(400).json({ error: 'title is required.' });
    if (!fields.questions) return res.status(400).json({ error: 'questions are required.' });
    const creator = await User.findOne({ id: req.user.id }).lean();
    if (fields.eliteOnly === true) {
      if (!isPremiumActive(creator) && creator?.role !== 'admin') {
        return res.status(403).json({ error: 'Only active Elite members (or an admin) can create an Elite-only quiz.' });
      }
      fields.difficulty = 'hard';
      fields.rpPool = Math.max(Number(fields.rpPool) || 0, ELITE_QUIZ_POOL);
    }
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

// PATCH update quiz (admin/moderator only, explicit allow-list).
// Turning a quiz Elite-only needs the same gate as creating one; an
// Elite quiz stays 'hard' with a pool of at least 440.
router.patch('/:quizId', authenticateToken, requireStaff, async (req, res) => {
  try {
    const fields = pickQuizFields(req.body);
    if (fields.__invalidQuestions) return res.status(400).json({ error: 'Invalid questions.' });
    const existing = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!existing) return res.status(404).json({ error: 'Quiz not found' });
    if (fields.eliteOnly === true && !existing.eliteOnly) {
      const editor = await User.findOne({ id: req.user.id }).lean();
      if (!isPremiumActive(editor) && editor?.role !== 'admin') {
        return res.status(403).json({ error: 'Only active Elite members (or an admin) can make a quiz Elite-only.' });
      }
    }
    if (fields.eliteOnly === true || existing.eliteOnly) {
      fields.difficulty = 'hard';
      if (fields.rpPool !== undefined) fields.rpPool = Math.max(Number(fields.rpPool) || 0, ELITE_QUIZ_POOL);
      else if ((existing.rpPool ?? 0) < ELITE_QUIZ_POOL) fields.rpPool = ELITE_QUIZ_POOL;
    }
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
    if (!(await requireElitePlayer(req, res, quiz))) return;
    // Live rooms: submissions only inside [startsAt, endsAt].
    if (quiz.type === 'live' && (quiz.startsAt || quiz.endsAt)) {
      const now = Date.now();
      if (quiz.startsAt && now < quiz.startsAt) return res.status(409).json({ error: 'Live quiz has not started yet.' });
      if (quiz.endsAt && now > quiz.endsAt) return res.status(409).json({ error: 'Live quiz has ended.' });
    }
    if (answers.length !== (quiz.questions || []).length) {
      return res.status(400).json({ error: 'Answer every question.' });
    }
    // Server-side scoring — a client-supplied score is ignored entirely.
    // Each answer is either a legacy MCQ option index (number) or an
    // object { optionIndex?, text?, ms? }. Written answers are graded
    // here (exact/keyword match, utils/liveQuiz.js); the client never
    // receives the correct written answer, so it cannot be faked.
    const records = [];
    for (let i = 0; i < quiz.questions.length; i++) {
      const q = quiz.questions[i];
      const kind = q.kind || 'mcq';
      const a = answers[i];
      if (a === null || a === undefined) {
        return res.status(400).json({ error: 'Answer every question.' });
      }
      let optionIndex;
      let text;
      let ms;
      if (typeof a === 'number') {
        optionIndex = a;
      } else if (typeof a === 'object') {
        optionIndex = typeof a.optionIndex === 'number' ? a.optionIndex : undefined;
        text = typeof a.text === 'string' ? a.text.slice(0, 1000) : undefined;
        const m = Number(a.ms);
        ms = Number.isFinite(m) && m >= 0 ? Math.floor(m) : undefined;
      } else {
        return res.status(400).json({ error: 'Invalid answer format.' });
      }
      if (kind === 'mcq' && optionIndex === undefined) {
        return res.status(400).json({ error: `Question ${i + 1} needs an option.` });
      }
      // A blank written answer (e.g. the per-question timer ran out) is a
      // wrong answer, not a 400 — the question was still answered.
      const correct = kind === 'written'
        ? gradeWrittenAnswer(text, q.answerText, q.keywords)
        : Number(optionIndex) === q.correct;
      // Written answers typed in under 2s are flagged (same 2000ms rule
      // as rp.isSuspiciousDuration) — flagged, never auto-rejected.
      const flagged = kind === 'written' && ms !== undefined && ms < 2000;
      records.push({ questionIndex: i, optionIndex, text, correct, flagged, ms });
    }
    let score = 0;
    for (const r of records) if (r.correct) score += 1;
    const total = quiz.questions.length;
    const perfect = score === total && total > 0;
    const id = `${userId}_${quizId}`;
    const existing = await QuizSubmission.findOne({ id }).lean();
    if (existing) return res.status(400).json({ error: 'Already submitted' });

    const submission = {
      id, userId, quizId, quizTitle: quiz.title, score, total,
      answers: records, completed: true, apGranted: false, timestamp: Date.now(),
    };
    // Duration + anti-cheat flag: under 2000ms per question is impossible.
    const dur = Number(durationMs) || (Number(startedAt) ? Date.now() - Number(startedAt) : null);
    const summedMs = records.reduce((s, r) => s + (Number(r.ms) || 0), 0);
    if (summedMs > 0) submission.durationMs = summedMs;
    else if (dur !== null && Number.isFinite(dur) && dur >= 0) submission.durationMs = Math.floor(dur);
    submission.flagged = rp.isSuspiciousDuration(submission.durationMs, total) || records.some(r => r.flagged);
    try {
      await QuizSubmission.create(submission);
    } catch (dupErr) {
      if (dupErr && dupErr.code === 11000) {
        return res.status(400).json({ error: 'Already submitted' });
      }
      throw dupErr;
    }

    // Perfect score: grant the quiz reward atomically (server-side only),
    // exactly once (apGranted guard — a later manual mark cannot re-pay).
    let rewardAp = 0;
    let newBalanceAp = null;
    let newTotalAp = null;
    if (perfect) {
      const grant = await grantPerfectAp(userId, quiz, id);
      rewardAp = grant.rewardAp;
      newBalanceAp = grant.newBalanceAp;
      newTotalAp = grant.newTotalAp;
    }
    res.json({ ...submission, perfect, rewardAp, newBalanceAp, newTotalAp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Quiz lifeline (site-features) ────────────────────────────────────
// POST /api/quizzes/:id/lifeline {type: 'fifty'|'time', questionIndex?}
// — 50 points, once per quiz per user per type (409 on repeat).
// 'fifty' returns 2 wrong option indexes removed for the question;
// 'time' returns +30s (the frontend enforces the display; the server
// records the usage). The deduction is atomic with a balance guard; a
// lost race (lifeline already used) refunds the deduction.
router.post('/:quizId/lifeline', authenticateToken, async (req, res) => {
  try {
    const LIFELINE_COST = 50;
    const { type, questionIndex } = req.body || {};
    if (!['fifty', 'time'].includes(type)) {
      return res.status(400).json({ error: "type must be 'fifty' or 'time'." });
    }
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found.' });
    if (!(await requireElitePlayer(req, res, quiz))) return;
    const existing = await QuizLifeline.findOne({ userId: req.user.id, quizId: quiz.id, type }).lean();
    if (existing) {
      return res.status(409).json({ error: `You already used the ${type} lifeline on this quiz.` });
    }
    let data = {};
    if (type === 'fifty') {
      const questions = quiz.questions || [];
      if (!questions.length) return res.status(400).json({ error: 'This quiz has no questions.' });
      const qi = Number.isInteger(questionIndex) ? questionIndex : 0;
      if (qi < 0 || qi >= questions.length) {
        return res.status(400).json({ error: 'questionIndex is out of range.' });
      }
      const q = questions[qi];
      const options = q.options || [];
      const wrong = options.map((_, i) => i).filter(i => i !== q.correct);
      const removedOptions = wrong.slice(0, 2);
      if (removedOptions.length < 2) {
        return res.status(400).json({ error: 'Not enough wrong options to remove.' });
      }
      data = { questionIndex: qi, removedOptions };
    } else {
      data = { extraSeconds: 30 };
    }
    const paid = await User.findOneAndUpdate(
      { id: req.user.id, points: { $gte: LIFELINE_COST } },
      { $inc: { points: -LIFELINE_COST } },
      { new: true }
    ).lean();
    if (!paid) {
      return res.status(400).json({ error: `Not enough points for a lifeline (${LIFELINE_COST} points).` });
    }
    const lifelineId = `ll_${req.user.id}_${quiz.id}_${type}`;
    const record = await QuizLifeline.findOneAndUpdate(
      { userId: req.user.id, quizId: quiz.id, type },
      { $setOnInsert: { id: lifelineId, userId: req.user.id, quizId: quiz.id, type, questionIndex: data.questionIndex, removedOptions: data.removedOptions || [], createdAt: Date.now() } },
      { upsert: true, new: true, includeResultMetadata: true }
    );
    if (record.lastErrorObject && record.lastErrorObject.updatedExisting) {
      // Lost a race: refund and report the repeat.
      await User.findOneAndUpdate({ id: req.user.id }, { $inc: { points: LIFELINE_COST } });
      return res.status(409).json({ error: `You already used the ${type} lifeline on this quiz.` });
    }
    res.json({ success: true, type, data, points: paid.points });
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
    if (!(await requireElitePlayer(req, res, quiz))) return;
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
module.exports.ELITE_QUIZ_POOL = ELITE_QUIZ_POOL;
module.exports.ELITE_QUIZ_PRIZES = ELITE_QUIZ_PRIZES;
