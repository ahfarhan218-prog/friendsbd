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
  status: { type: String, enum: ['pending', 'accepted', 'declined', 'completed', 'disputed'], default: 'pending', index: true },
  winnerId: String,
  reports: [{
    userId: String,
    winnerId: String,
    at: Number,
  }],
  createdAt: { type: Number, default: () => Date.now() },
  completedAt: Number,
}, { _id: false });

module.exports = mongoose.model('Duel', duelSchema);
