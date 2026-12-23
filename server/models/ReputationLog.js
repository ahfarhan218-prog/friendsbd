const mongoose = require('mongoose');

const reputationLogSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  action: { type: String, required: true },
  points: { type: Number, required: true },
  source: String,
  sourceId: String,
  description: String,
  // Canonical RP-history fields (2026-12-23): every RP credit/debit
  // records actor, balance after, reference and an idempotency key so
  // Profile RP History shows wherever the RP came from, exactly once.
  actorId: String,
  actorName: String,
  balanceAfter: Number,
  referenceId: String,
  idempotencyKey: String,
  createdAt: { type: Number, default: () => Date.now() }
});

// Wallet audit E11: unique (userId, action, sourceId) so the 11000
// catch in POST /api/reputation/award can actually fire — two
// concurrent awards for the same event can no longer both credit.
// NOTE: if live data already holds duplicates, index creation fails
// until they are de-duplicated; that is a live-DB cleanup, not code.
reputationLogSchema.index({ userId: 1, action: 1, sourceId: 1 }, { unique: true });
reputationLogSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
reputationLogSchema.index({ userId: 1, createdAt: -1 });

reputationLogSchema.set('toJSON', {
  transform: function(doc, ret) {
    ret.id = ret._id.toString();
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('ReputationLog', reputationLogSchema);
