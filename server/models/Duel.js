// Game duel (site-features build, 2026-12-06; real server game added in
// Apps partial fixes, Group D). A challenge between two users for
// ludo / cricket / colorball — the label is the arena; the contest
// itself is now played ON the server: hidden number 1–6, best-of-5
// rounds (first to 3 round wins; a tied round is replayed and does not
// count). Both players secretly pick a number each round, the higher
// number wins the round, and the server — never a client report —
// decides the winner and awards +20 RP + 10 golden (Elite double),
// subject to the existing economy caps (utils/economyCaps).
// Pending moves are NEVER sent to either client (routes/duels.js
// serializeDuel strips them; only submitted/not-submitted flags and
// completed, revealed rounds leave the server).
// Legacy duels created before the server game have no `match` field:
// an already-accepted legacy duel keeps the old self-report flow
// (agree → complete, disagree → disputed → admin settles), while a
// legacy PENDING duel gets the server game when it is accepted.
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
  status: { type: String, enum: ['pending', 'accepted', 'declined', 'completed', 'disputed', 'cancelled', 'expired'], default: 'pending', index: true },
  winnerId: String,
  // ── Real server game (Group D): hidden number 1–6, best-of-5 ─────
  // NOTE: this field is named `match` because `game` above is the
  // arena label (ludo/cricket/colorball) kept for existing clients.
  match: {
    enabled: { type: Boolean, default: false },
    round: { type: Number, default: 1 },
    challengerWins: { type: Number, default: 0 },
    opponentWins: { type: Number, default: 0 },
    // Secret current-round picks. Server-only: stripped from every
    // API response (see serializeDuel in routes/duels.js).
    pendingMoves: {
      challenger: { type: Number, default: null },
      opponent: { type: Number, default: null },
    },
    // Completed rounds, both numbers revealed after the round closes.
    rounds: [{
      round: Number,
      challengerMove: Number,
      opponentMove: Number,
      winnerId: String, // null on a tied (replayed) round
      at: Number,
    }],
    startedAt: Number,
    finishedAt: Number,
  },
  // Pending challenges expire (48h) — enforced lazily on read/act in
  // routes/duels.js. Legacy rows without expiresAt derive it from
  // createdAt + 48h.
  expiresAt: Number,
  cancelledAt: Number,
  expiredAt: Number,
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
