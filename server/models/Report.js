const mongoose = require('mongoose');

const reportSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  reporterId: String,
  reporterName: String,
  targetId: String,
  targetName: String,
  targetType: { type: String, enum: ['user', 'shout', 'forum_post', 'forum_thread', 'message'], default: 'user' },
  reason: String,
  details: String,
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Priority: true when the reporter is an active Elite member. Set
  // ONLY by the server in POST /api/reports — never from the request.
  priority: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'resolved', 'dismissed'], default: 'pending' },
  resolvedBy: String,
  resolvedAt: Number,
  createdAt: { type: Number, default: () => Date.now() }
}, { _id: false });

module.exports = mongoose.model('Report', reportSchema);
