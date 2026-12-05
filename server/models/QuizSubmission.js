const mongoose = require('mongoose');

const quizSubmissionSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: String,
  quizId: String,
  quizTitle: String,
  score: Number,
  // ── Forum Quiz RP Reward System (2026-12-06) ──────────────────────
  durationMs: Number, // total time the user took to answer
  flagged: { type: Boolean, default: false }, // anti-cheat: impossibly fast
  timestamp: { type: Number, default: Date.now }
});

module.exports = mongoose.model('QuizSubmission', quizSubmissionSchema, 'quiz_submissions');