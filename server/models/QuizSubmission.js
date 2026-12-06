const mongoose = require('mongoose');

const quizSubmissionSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: String,
  quizId: String,
  quizTitle: String,
  score: Number,
  // ── Live Quiz: written questions ──────────────────────────────────────
  // Per-question answers (MCQ option index and/or typed written text).
  // Stored so the host can review + manually mark written answers, and so
  // the close/placements flow reads the same server-computed score.
  answers: [{
    questionIndex: Number,
    optionIndex: Number, // MCQ
    text: String, // written answer as typed (max 1000 chars)
    correct: Boolean,
    flagged: { type: Boolean, default: false }, // typed implausibly fast (<2s)
    ms: Number, // time the player took on this question
  }],
  apGranted: { type: Boolean, default: false }, // perfect-score AP already granted
  completed: { type: Boolean, default: false }, // every question answered
  // ── Forum Quiz RP Reward System (2026-12-06) ──────────────────────
  durationMs: Number, // total time the user took to answer
  flagged: { type: Boolean, default: false }, // anti-cheat: impossibly fast
  timestamp: { type: Number, default: Date.now }
});

module.exports = mongoose.model('QuizSubmission', quizSubmissionSchema, 'quiz_submissions');