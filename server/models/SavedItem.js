// Saved post (site-features build, 2026-12-06). {_id:false} — write via
// findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const savedItemSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  kind: { type: String, enum: ['shout', 'forum', 'photo'], required: true },
  targetId: { type: String, required: true },
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

savedItemSchema.index({ userId: 1, kind: 1, targetId: 1 }, { unique: true });

module.exports = mongoose.model('SavedItem', savedItemSchema);
