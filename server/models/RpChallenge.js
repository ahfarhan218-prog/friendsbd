// Friend challenge (Forum Quiz RP Reward System, 2026-12-06).
// One user challenges a friend to a quiz; when both have submitted,
// each earns a +10 RP bonus approval (Pending, admin-approved like all
// RP). {_id:false} — always write via findOneAndUpdate upsert.
const mongoose = require('mongoose');

const rpChallengeSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  challengerId: { type: String, required: true },
  challengerUsername: String,
  friendId: { type: String, required: true },
  friendUsername: String,
  quizId: { type: String, required: true },
  quizTitle: String,
  message: String,
  status: { type: String, enum: ['Pending', 'Accepted', 'Completed'], default: 'Pending' },
  bonusGranted: { type: Boolean, default: false },
  created_at: { type: Number, default: () => Date.now() },
  completed_at: Number,
}, { _id: false });

module.exports = mongoose.model('RpChallenge', rpChallengeSchema);
