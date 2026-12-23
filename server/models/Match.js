const mongoose = require('mongoose');

// Match records for /tournament. Two kinds share the collection:
//   • kind 'tournament' — paid 1-vs-1 number-cricket matches created by
//     players (routes/matches.js /tournament/* + submit-move). Entry
//     fee, secret posts, server-decided result and payout state all
//     live here; `version` is the compare-and-swap counter every
//     state transition increments, so concurrent submits/timeouts can
//     never resolve or pay a match twice.
//   • kind 'forum' — official admin-created forum tournament records
//     (team names + scoreboard), no entry fee and no payout.
//
// The old schema only had legacy system-match fields
// (batting_team_id/max_overs/…) that no route wrote, so Mongoose
// stripped id/topicId/teams/scores from every save and the dashboard
// could only ever show empty matches. Legacy fields stay (optional)
// so old documents still load.
const playerSchema = new mongoose.Schema({
  id: String,
  name: String,
  username: String,
  avatar: String,
}, { _id: false });

const matchSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  kind: { type: String, enum: ['tournament', 'forum'], default: 'forum' },
  topicId: String,
  battingTeam: String,
  bowlingTeam: String,
  status: {
    type: String,
    enum: ['WAITING', 'STARTING', 'LIVE', 'COMPLETED', 'CANCELLED', 'REFUNDED'],
    default: 'WAITING',
  },
  innings: { type: Number, default: 1 },
  scores: { type: mongoose.Schema.Types.Mixed, default: {} },
  lineups: { type: mongoose.Schema.Types.Mixed, default: {} },
  currentOver: { type: mongoose.Schema.Types.Mixed, default: {} },
  logs: { type: [mongoose.Schema.Types.Mixed], default: [] },

  // ── Paid tournament match (kind 'tournament') ──
  player1: playerSchema,
  player2: playerSchema,
  entryFeeGolden: { type: Number, default: 0 },
  prizeGolden: { type: Number, default: 0 },
  paidBy: { type: [String], default: [] },
  // Secret 6-digit posts per innings; stripped from every response
  // until the innings resolves (utils/tournamentMatch.publicMatch).
  posts: { type: mongoose.Schema.Types.Mixed, default: {} },
  moveDeadlineAt: Number,
  winnerId: String,
  // 'score' | 'forfeit' | 'draw' | 'no_moves' | 'cancelled' | 'expired'
  resultReason: String,
  // 'none' (no money yet) | 'pending' (result decided, money owed) |
  // 'paid' (winner credited) | 'refunded' (both entries returned).
  // The pending -> paid/refunded flip is the atomic payout claim.
  payoutStatus: { type: String, enum: ['none', 'pending', 'paid', 'refunded'], default: 'none' },
  refunds: { type: mongoose.Schema.Types.Mixed, default: {} },
  joinAttempt: { type: Number, default: 0 },
  createKey: String,
  version: { type: Number, default: 0 },
  completedAt: Number,
  settledAt: Number,

  // ── Legacy system-match fields (old documents only) ──
  current_innings: { type: Number, default: 1 },
  batting_team_id: String,
  bowling_team_id: String,
  target: { type: Number, default: null },
  total_runs: { type: Number, default: 0 },
  total_wickets: { type: Number, default: 0 },
  total_overs: { type: Number, default: 0 },
  max_overs: Number,
  extras: { type: Number, default: 0 },
  current_batsman_index: { type: Number, default: 1 },
  current_bowler_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  backup_used: { type: Boolean, default: false },
  backup_privilege_lost: { type: Boolean, default: false },

  createdAt: { type: Number, default: () => Date.now() },
  updatedAt: { type: Number, default: () => Date.now() },
});

module.exports = mongoose.model('Match', matchSchema);
