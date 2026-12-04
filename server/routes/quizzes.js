const express = require('express');
const router = express.Router();
const Quiz = require('../models/Quiz');
const QuizSubmission = require('../models/QuizSubmission');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');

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
const QUIZ_UPDATE_FIELDS = ['title', 'description', 'type', 'rewardAp', 'isPinned', 'isClosed', 'questions'];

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

// GET single quiz (correct answers stripped for players)
router.get('/:quizId', optionalAuth, async (req, res) => {
  try {
    const quiz = await Quiz.findOne({ id: req.params.quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    const staff = await isStaff(req.user && req.user.id);
    res.json(staff ? quiz : stripAnswers(quiz));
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
    const { quizId, answers } = req.body;
    if (!quizId || typeof quizId !== 'string') {
      return res.status(400).json({ error: 'quizId required.' });
    }
    if (!Array.isArray(answers)) {
      return res.status(400).json({ error: 'answers (array of chosen option indexes) required.' });
    }
    const quiz = await Quiz.findOne({ id: quizId }).lean();
    if (!quiz) return res.status(404).json({ error: 'Quiz not found' });
    if (quiz.isClosed) return res.status(400).json({ error: 'Quiz is closed.' });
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

module.exports = router;
