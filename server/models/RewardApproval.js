// Reward approval request (Phase 1, 2026-12-01).
// Persistent (Mongo) replacement for the old in-memory `approvals` array
// in routes/rewardApprovals.js, which lost every pending request on every
// Render restart/redeploy. Approving one now actually credits the target
// user atomically (see PATCH in that route) instead of only flipping a
// status flag while the frontend faked the credit with an unauthenticated
// PATCH that the C-3 allow-list silently dropped.
const mongoose = require('mongoose');

const rewardApprovalSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  requested_by_id: { type: String, required: true },
  requested_by_username: String,
  target_user_id: { type: String, required: true, index: true },
  target_username: String,
  transaction_type: { type: String, enum: ['ADD', 'MINUS'], default: 'ADD' },
  plusses_amount: { type: Number, default: 0 },
  rp_amount: { type: Number, default: 0 },
  reason: String,
  quiz_id: String,
  quiz_title: String,
  quiz_link: String,
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
  approved_by_id: String,
  approved_by_username: String,
  created_at: { type: Number, default: () => Date.now() },
  actioned_at: Number,
}, { _id: false });

module.exports = mongoose.model('RewardApproval', rewardApprovalSchema);
