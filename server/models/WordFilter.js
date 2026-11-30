// Admin-managed word filter (Phase 1, 2026-12-01).
// Enforced server-side in shouts POST and forum thread/post POST.
// - action 'block': matching content is rejected with 400 and a strike
//   is recorded against the author.
// - action 'flag': matching content is allowed through but a strike is
//   still recorded (review queue via adminLogs).
const mongoose = require('mongoose');

const wordFilterSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  word: { type: String, required: true, index: true },
  action: { type: String, enum: ['block', 'flag'], default: 'block' },
  createdBy: String,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('WordFilter', wordFilterSchema);
