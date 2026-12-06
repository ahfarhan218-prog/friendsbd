// Unified moderation queue (site-features build, 2026-12-06).
// One row per item needing a human decision: reports, appeals,
// reward approvals, anonymous shouts, spam flags, verifications,
// duel disputes. {_id:false} — always write via findOneAndUpdate
// upsert, NEVER .create()/.save() (silent-write bug, PRs #48/#51/#56).
const mongoose = require('mongoose');

const modQueueSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  kind: {
    type: String,
    enum: ['report', 'appeal', 'reward-approval', 'anon-shout', 'spam-flag', 'verification', 'dispute'],
    required: true,
    index: true,
  },
  refId: { type: String, required: true, index: true }, // id of the underlying record
  summary: String,
  status: { type: String, enum: ['pending', 'resolved', 'dismissed'], default: 'pending', index: true },
  reportedBy: String, // user id that triggered it (reporter / author / flagger)
  meta: { type: mongoose.Schema.Types.Mixed, default: {} },
  resolvedBy: String,
  resolvedAt: Number,
  note: String,
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

module.exports = mongoose.model('ModQueue', modQueueSchema);
