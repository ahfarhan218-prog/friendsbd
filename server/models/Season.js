// RP season record (Forum Quiz RP Reward System, 2026-12-06).
// One doc per quarter season (id e.g. '2026-Q1'). {_id:false} — always
// write via findOneAndUpdate upsert, never .create()/.save().
const mongoose = require('mongoose');

const seasonSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true }, // e.g. '2026-Q1'
  name: String, // e.g. '2026 Season 1'
  startAt: Number,
  endAt: Number,
  status: { type: String, enum: ['active', 'closed'], default: 'active' },
  championUserId: String,
  championUsername: String,
  championRp: Number,
  closedAt: Number,
}, { _id: false });

module.exports = mongoose.model('Season', seasonSchema);
