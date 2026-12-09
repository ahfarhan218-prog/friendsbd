const mongoose = require('mongoose');

// Moderator tasks (Moderator Tools P3, 2026-12-10).
// An admin creates a task, assigns it to a moderator and sets the
// reward (type + amount). The moderator updates progress; completing
// the task AUTO-GRANTS the admin-set reward exactly once, server-side
// (see server/utils/taskRewards.js) — the client never grants anything.
// Completion is an atomic status claim (only open/in-progress tasks can
// complete, so a re-complete is a 409 and can never grant twice).
// {_id:false} — write via findOneAndUpdate upsert, NEVER .create()/.save().
const modTaskSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  title: { type: String, required: true },
  description: String,
  assignedTo: { type: String, required: true },
  assignedToName: String,
  createdBy: String,
  createdByName: String,
  // Admin-set reward, granted on completion. Amount meaning per type:
  // RP = RP points, Taka = wallet taka, Premiumship = days of Premium,
  // Golden Coin / Silver Coin / Color Ball = that many coins/balls.
  rewardType: {
    type: String,
    enum: ['RP', 'Taka', 'Premiumship', 'Golden Coin', 'Silver Coin', 'Color Ball'],
    required: true,
  },
  rewardAmount: { type: Number, required: true },
  status: { type: String, enum: ['open', 'in-progress', 'completed', 'cancelled'], default: 'open', index: true },
  progress: { type: Number, default: 0 },
  progressNote: String,
  rewardGranted: { type: Boolean, default: false },
  rewardGrantedAt: Number,
  completedAt: Number,
  cancelledAt: Number,
  createdAt: { type: Number, default: () => Date.now() },
  updatedAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('ModTask', modTaskSchema);
