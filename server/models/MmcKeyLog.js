const mongoose = require('mongoose');

// Magic Mystery Castle key audit log. One row per key event; the key
// itself (plaintext or hash) is NEVER logged.
const mmcKeyLogSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, index: true },
  userId: { type: String, required: true, index: true }, // the player
  holderId: String, // who held the key for this event
  type: { type: String, enum: ['INITIAL', 'RESEND', 'INVALIDATED', 'UNLOCKED'], required: true },
  resendCount: { type: Number, default: 0 },
  createdAt: { type: Number, default: () => Date.now(), index: true },
}, { collection: 'mmc_key_logs' });

mmcKeyLogSchema.index({ sessionId: 1, createdAt: 1 });

module.exports = mongoose.model('MmcKeyLog', mmcKeyLogSchema);
