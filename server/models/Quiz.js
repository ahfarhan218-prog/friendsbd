const mongoose = require('mongoose');

const quizSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  title: { type: String, required: true },
  description: String,
  type: { type: String, enum: ['standard', 'live'], default: 'standard' },
  rewardAp: { type: Number, default: 50 },
  // ── Forum Quiz RP Reward System (2026-12-06) ──────────────────────
  category: { type: String, enum: ['general', 'sports', 'entertainment', 'other'], default: 'general' },
  difficulty: { type: String, enum: ['easy', 'normal', 'hard'], default: 'normal' },
  rpPool: { type: Number, default: 220, min: 0, max: 5000 }, // total RP budget for this quiz
  rpPoolSpent: { type: Number, default: 0 }, // RP already approved against the pool
  forumThreadId: String,
  forumLink: String, // in-app path only, e.g. '/forum/thread/<id>'
  isDaily: { type: Boolean, default: false },
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite-only quiz: only active Elite members may see it, join it or
  // submit answers (enforced in server/routes/quizzes.js). Elite
  // quizzes are always difficulty 'hard' with an RP pool of at least
  // 440, so the existing close flow awards 1st 200 / 2nd 140 / 3rd 100
  // RP through the normal RP approval path — no parallel reward path.
  eliteOnly: { type: Boolean, default: false },
  startsAt: Number, // live rooms: submissions only inside [startsAt, endsAt]
  endsAt: Number,
  clanBattle: { type: mongoose.Schema.Types.Mixed, default: null }, // { clanAId, clanBId }
  isPinned: { type: Boolean, default: false },
  isClosed: { type: Boolean, default: false },
  // ── Live Quiz: written questions + live-room state ────────────────────
  // currentQuestion: index of the open live question (-1 = room not started).
  // startedAt: when the host actually started the room. startNotified /
  // reminderSent: watcher dedupe flags for the GAME_ALERT fan-out.
  currentQuestion: { type: Number, default: -1 },
  startedAt: Number,
  startNotified: { type: Boolean, default: false },
  reminderSent: { type: Boolean, default: false },
  questions: [{
    // kind 'mcq' (default) keeps the old shape; 'written' questions are
    // answered by typing. answerText/keywords are NEVER sent to players
    // (stripAnswers in routes/quizzes.js) — only staff see them.
    kind: { type: String, enum: ['mcq', 'written'], default: 'mcq' },
    q: String,
    options: [String],
    correct: Number,
    answerText: String,
    keywords: [String],
    timeLimit: { type: Number, default: 30 }, // seconds per written question (15/30/60)
  }],
  creatorId: String,
  creatorName: String,
  creatorAvatar: String,
  timestamp: { type: Number, default: Date.now }
});

module.exports = mongoose.model('Quiz', quizSchema, 'quizzes');