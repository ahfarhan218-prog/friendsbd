const mongoose = require('mongoose');

// Magic Mystery Castle daily session (2026-12-23). One per user per
// Asia/Dhaka game date. The target id and the key HASH live here from
// ticket purchase / key generation, but neither is ever serialised to
// the player before its reveal moment (target) or at all (key — only
// the holder receives the plaintext, via inbox + notification).
const mmcSessionSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  gameDate: { type: String, required: true, index: true }, // Asia/Dhaka YYYY-MM-DD
  status: {
    type: String,
    enum: ['WAITING_FOR_TICKET', 'TICKET_WAITING_15M', 'TARGET_ACTIVE', 'ON_BUS_15M', 'WAITING_FOR_KEY', 'COMPLETED', 'EXPIRED'],
    default: 'WAITING_FOR_TICKET',
    index: true,
  },
  // Optimistic-concurrency version: every state transition is a CAS on
  // (status, version) so concurrent taps can never double-apply.
  version: { type: Number, default: 0 },
  ticketBoughtAt: Number,
  ticketReadyAt: Number,
  targetId: String, // hidden from the player until targetRevealedAt
  targetRevealedAt: Number,
  progress: {
    ap: { type: Number, default: 0 },
    shout: { type: Number, default: 0 },
    onlineMin: { type: Number, default: 0 },
  },
  // Shout ids counted toward progress, so deleting a shout that was
  // posted before the reveal (or never counted) cannot decrement it.
  progressShoutIds: { type: [String], default: [] },
  lastOnlineHeartbeatAt: Number,
  busBoardedAt: Number,
  busReadyAt: Number,
  keyHash: String, // sha256(sessionId:key) — plaintext never stored
  keyHolderId: String,
  keyHolderName: String,
  keyHolderUsername: String,
  keyHolderAvatar: String,
  keyGeneratedAt: Number,
  resendCount: { type: Number, default: 0 },
  unlockAttempts: { type: Number, default: 0 },
  unlockLockedUntil: Number,
  reward: mongoose.Schema.Types.Mixed,
  helperBonus: mongoose.Schema.Types.Mixed,
  helperId: String,
  completedAt: Number,
  expiredAt: Number,
  // Reward crediting is claimed-then-credited per recipient so a retry
  // (status poll / repeated unlock) can finish a half-done credit
  // without ever double-paying. Claims older than 2 minutes may be
  // re-claimed (process died between claim and credit).
  rewardCreditClaimedAt: Number,
  rewardCreditedAt: Number,
  helperCreditClaimedAt: Number,
  helperCreditedAt: Number,
  // Reward notification (Chatgirl inbox + notification) and the public
  // Recent Activity entry are stamped separately from the credit, so a
  // failed send is retried on the next status poll / unlock replay
  // without ever double-paying or double-posting (deterministic ids).
  rewardNotifiedAt: Number,
  helperNotifiedAt: Number,
  activityPostedAt: Number,
  createdAt: { type: Number, default: () => Date.now() },
  updatedAt: { type: Number, default: () => Date.now() },
}, { collection: 'mmc_sessions' });

mmcSessionSchema.index({ userId: 1, gameDate: 1 }, { unique: true });
mmcSessionSchema.index({ gameDate: 1, status: 1, completedAt: -1 });

module.exports = mongoose.model('MmcSession', mmcSessionSchema);
