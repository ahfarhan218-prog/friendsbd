// Weekly digest snapshot (site-features build, 2026-12-06).
// One row per week (weekStart = Monday 00:00 Asia/Dhaka, epoch ms).
// GET /api/digest computes live; the shared due-runner stores the
// snapshot for the current week so GET /api/digest/latest is stable.
// {_id:false} — write via findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const digestSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true }, // `digest_<weekStart>`
  weekStart: { type: Number, required: true, index: true },
  data: { type: mongoose.Schema.Types.Mixed, default: {} },
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('Digest', digestSchema);
