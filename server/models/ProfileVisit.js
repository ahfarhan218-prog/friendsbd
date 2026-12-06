// Profile visit (site-features build, 2026-12-06). One row per
// (viewer, profile, day) — same viewer+day dedupes. Ghost-mode viewers
// are recorded with visitorId 'hidden' (identity never stored) so the
// profile owner sees "Hidden" instead of a name; self-visits are never
// recorded. {_id:false} — write via findOneAndUpdate upsert, NEVER
// .create()/.save().
const mongoose = require('mongoose');

const profileVisitSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  visitorId: { type: String, required: true, index: true }, // 'hidden' for ghost-mode viewers
  profileUserId: { type: String, required: true, index: true },
  day: { type: String, required: true, index: true }, // Asia/Dhaka YYYY-MM-DD
  visitedAt: { type: Number, default: () => Date.now() },
}, { _id: false });

profileVisitSchema.index({ visitorId: 1, profileUserId: 1, day: 1 }, { unique: true });

module.exports = mongoose.model('ProfileVisit', profileVisitSchema);
