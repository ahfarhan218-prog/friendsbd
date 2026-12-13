const mongoose = require('mongoose');

const photoSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  url: String,
  caption: String,
  uploadedBy: String,
  likes: { type: Number, default: 0 },
  // ── Gallery redesign (2026-12-14): privacy + kind + love/comments.
  // Legacy photos have no privacy field and count as public.
  privacy: { type: String, enum: ['public', 'friends', 'private'], default: 'public' },
  kind: { type: String, enum: ['gallery', 'profile'], default: 'gallery' },
  lovedBy: [{ type: String }],
  comments: [{
    id: String,
    userId: String,
    text: String,
    at: Number,
  }],
  downloads: { type: Number, default: 0 },
  // ── Site features (2026-12-06): photo tagging.
  tags: [{
    userId: String,
    taggedBy: String,
    at: Number,
  }],
  timestamp: { type: Number, index: true }
}, { _id: false });

module.exports = mongoose.model('Photo', photoSchema);
