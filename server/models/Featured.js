// Featured member (site-features build, 2026-12-06). Admin picks one
// member per week; the previous pick is archived (status 'archived').
// {_id:false} — write via findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const featuredSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  weekStart: { type: Number, required: true, index: true }, // Monday 00:00 Asia/Dhaka
  status: { type: String, enum: ['current', 'archived'], default: 'current', index: true },
  setBy: String,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('Featured', featuredSchema);
