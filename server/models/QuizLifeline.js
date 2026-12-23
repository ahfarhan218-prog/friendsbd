// Quiz lifeline usage (site-features build, 2026-12-06). One row per
// (user, quiz, type) — a lifeline costs 50 points and may be used once
// per quiz per user. {_id:false} — write via findOneAndUpdate upsert,
// NEVER .create()/.save().
const mongoose = require('mongoose');

const quizLifelineSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  quizId: { type: String, required: true, index: true },
  type: { type: String, enum: ['fifty', 'time'], required: true },
  questionIndex: Number,
  removedOptions: [Number],
  extraSeconds: { type: Number, default: 0 },
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

quizLifelineSchema.index({ userId: 1, quizId: 1, type: 1 }, { unique: true });

module.exports = mongoose.model('QuizLifeline', quizLifelineSchema);
