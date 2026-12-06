const mongoose = require('mongoose');

// User-uploaded smiley. {_id: false} — every write MUST be a
// findOneAndUpdate upsert (never .create()/.save(); see PRs #48/#51/#56).
// The 100 system/default smileys live in the CLIENT code
// (utils/defaultSmileys.ts) and are never stored in this collection.
const smileySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  code: { type: String, required: true, unique: true, index: true }, // 2-10 lowercase alnum, e.g. 'gm'
  name: { type: String, required: true },
  mime: { type: String, enum: ['image/jpeg', 'image/png', 'image/gif'], required: true },
  data: { type: String, required: true }, // raw base64 (no data: prefix); <= ~133 KB for a 100 KB file
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  size: { type: Number, required: true }, // decoded bytes, <= 100 KB
  hash: { type: String, index: true }, // sha256 of the decoded bytes — duplicate image check
  uploadedBy: { type: String, required: true }, // user id
  uploadedByUsername: String,
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
  rejectReason: String,
  useCount: { type: Number, default: 0 }, // all-time renders via :code: posts
  createdAt: { type: Number, default: () => Date.now() },
  actionedAt: Number,
  actionedBy: String,
}, { _id: false });

module.exports = mongoose.model('Smiley', smileySchema);
