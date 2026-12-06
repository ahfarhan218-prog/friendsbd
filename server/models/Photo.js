const mongoose = require('mongoose');

const photoSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  url: String,
  caption: String,
  uploadedBy: String,
  likes: { type: Number, default: 0 },
  // ── Site features (2026-12-06): photo tagging.
  tags: [{
    userId: String,
    taggedBy: String,
    at: Number,
  }],
  timestamp: { type: Number, index: true }
}, { _id: false });

module.exports = mongoose.model('Photo', photoSchema);
