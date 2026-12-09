// Ban appeal (Phase 1, 2026-12-01).
// A banned user files an appeal (POST /api/appeals — the route uses a
// ban-tolerant auth check because authenticateToken rejects banned
// accounts, and a banned user could otherwise never appeal). Admins list
// appeals and approve (unbans + resets strikes) or reject.
const mongoose = require('mongoose');

const appealSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  username: String,
  reason: { type: String, required: true },
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Priority: true when the appellant is an active Elite member. Set
  // ONLY by the server in POST /api/appeals — never from the request.
  priority: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  createdAt: { type: Number, default: () => Date.now() },
  reviewedBy: String,
  reviewedByName: String,
  reviewedAt: Number,
  reviewNote: String,
}, { _id: false });

module.exports = mongoose.model('Appeal', appealSchema);
