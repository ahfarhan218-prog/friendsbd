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
  startsAt: Number, // live rooms: submissions only inside [startsAt, endsAt]
  endsAt: Number,
  clanBattle: { type: mongoose.Schema.Types.Mixed, default: null }, // { clanAId, clanBId }
  isPinned: { type: Boolean, default: false },
  isClosed: { type: Boolean, default: false },
  questions: [{
    q: String,
    options: [String],
    correct: Number
  }],
  creatorId: String,
  creatorName: String,
  creatorAvatar: String,
  timestamp: { type: Number, default: Date.now }
});

module.exports = mongoose.model('Quiz', quizSchema, 'quizzes');