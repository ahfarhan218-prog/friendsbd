// Mute / block (site-features build, 2026-12-06). One row per
// (user, target, kind). Enforced server-side: blocked/muted users'
// shouts are excluded from the viewer's GET /api/shouts feed, and
// blocked users cannot DM the blocker. {_id:false} — write via
// findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const blockSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true }, // who muted/blocked
  targetUserId: { type: String, required: true, index: true },
  kind: { type: String, enum: ['mute', 'block'], required: true },
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

blockSchema.index({ userId: 1, targetUserId: 1 }, { unique: true });

module.exports = mongoose.model('Block', blockSchema);
