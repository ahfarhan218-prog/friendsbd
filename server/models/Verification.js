// Verification application (site-features build, 2026-12-06).
// POST /api/verification/apply {reason} — one pending application at a
// time per user. Admin approves (sets User.isVerified=true) or rejects.
// Also surfaced in the mod queue as kind 'verification'. {_id:false} —
// write via findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const verificationSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  username: String,
  reason: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  reviewedBy: String,
  reviewedByName: String,
  reviewedAt: Number,
  note: String,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('Verification', verificationSchema);
