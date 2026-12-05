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
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Revoked'], default: 'Pending' },
  approved_by_id: String,
  approved_by_username: String,
  created_at: { type: Number, default: () => Date.now() },
  actioned_at: Number,
  // ── Forum Quiz RP Reward System (2026-12-06) ──────────────────────
  position: Number, // 1..10 placement for quiz grants; null for generic/bonus
  difficulty: String, // 'easy' | 'normal' | 'hard' snapshot at grant time
  category: String, // 'general' | 'sports' | 'entertainment' | 'other'
  groupId: String, // shared id for bulk / quiz-close batches
  adminNote: String, // note left by the approver/rejecter
  // Bonus kind: null = placement grant, otherwise the bonus type.
  // ('clan'/'challenge' added for clan-battle and friend-challenge
  // bonuses so they never collide with the placement dedupe, which only
  // matches bonusType null.)
  bonusType: { type: String, enum: ['participation', 'streak', 'first_win', 'clan', 'challenge'], default: null },
  // Anti-cheat flag copied from the target's submission at grant time.
  flagged: { type: Boolean, default: false },
  flagReason: String,
  // Dispute (24h window after approval).
  disputed: { type: Boolean, default: false },
  disputeReason: String,
  disputeBy: String,
  disputedAt: Number,
  // Appeal (user who feels they deserved a reward).
  appealReason: String,
  appealAt: Number,
  appealBy: String,
  appealStatus: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: null },
  // Revoke (admin only, Approved -> Revoked).
  revokeReason: String,
  revokedBy: String,
  revokedAt: Number,
}, { _id: false });

module.exports = mongoose.model('RewardApproval', rewardApprovalSchema);
