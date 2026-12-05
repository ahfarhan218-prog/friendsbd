// Host rating (Forum Quiz RP Reward System, 2026-12-06).
// One rating per user per quiz (upsert on id `${userId}_${quizId}`).
// {_id:false} — always write via findOneAndUpdate upsert.
const mongoose = require('mongoose');

const quizRatingSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true }, // `${userId}_${quizId}`
  userId: { type: String, required: true },
  quizId: { type: String, required: true },
  stars: { type: Number, required: true, min: 1, max: 5 },
  created_at: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('QuizRating', quizRatingSchema);
