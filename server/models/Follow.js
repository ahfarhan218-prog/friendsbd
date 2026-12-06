// Followed topic (site-features build, 2026-12-06). A user follows a
// forum category or a hashtag; new threads/posts on that topic notify
// them (Notification type FOLLOW). {_id:false} — write via
// findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const followSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  kind: { type: String, enum: ['category', 'hashtag'], required: true },
  value: { type: String, required: true },
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

followSchema.index({ userId: 1, kind: 1, value: 1 }, { unique: true });

module.exports = mongoose.model('Follow', followSchema);
