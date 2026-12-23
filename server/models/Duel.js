// Game duel (site-features build, 2026-12-06). A challenge between two
// users for ludo / cricket / colorball. Either participant may report a
// result; if both report differently the duel becomes 'disputed' and an
// admin decides via the mod queue. On an agreed result the server awards
// the winner +20 RP + 10 golden (loser 0) — never client-supplied.
// {_id:false} — write via findOneAndUpdate upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const duelSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  challengerId: { type: String, required: true, index: true },
  opponentId: { type: String, required: true, index: true },
  game: { type: String, enum: ['ludo', 'cricket', 'colorball'], required: true },
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite duel arena: both duelists must be active Elite (enforced in
  // server/routes/duels.js). The winner of an Elite duel gets double
  // prizes (+40 RP + 20 golden vs the normal +20 RP + 10 golden).
  eliteOnly: { type: Boolean, default: false },
  status: { type: String, enum: ['pending', 'accepted', 'declined', 'completed', 'disputed'], default: 'pending', index: true },
  winnerId: String,
  // Economy caps (2026-12-23): the one reward decision for this duel.
  // rewardClaimed flips atomically in utils/economyCaps.awardDuelWinner
  // so agreed-result and mod-settlement paths can never both pay.
  rewardClaimed: { type: Boolean, default: false },
  rewardClaimedAt: Number,
  rewardDate: String, // Dhaka day the reward decision was made
  rewardRp: Number, // RP actually paid (0 when capped)
  rewardGolden: Number, // golden actually paid (0 when capped)
  rewardReason: String, // 'awarded' | 'daily-cap' | 'pair-already-rewarded'
  reports: [{
    userId: String,
    winnerId: String,
    at: Number,
  }],
  createdAt: { type: Number, default: () => Date.now() },
  completedAt: Number,
}, { _id: false });

module.exports = mongoose.model('Duel', duelSchema);
