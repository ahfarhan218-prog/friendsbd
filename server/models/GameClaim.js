// Wallet audit F6/#11: server-side record of every coin claim, so the
// winners lists on the coin pages can be served from the server with
// the REAL apAwarded per claim (Elite pays double) instead of hardcoded
// +5/+10 AP chips over per-browser localStorage lists. One row is
// written by POST /users/:id/claim-coin AFTER the credit succeeds
// (best-effort — a failed write must never break the claim itself).
const mongoose = require('mongoose');

const gameClaimSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  name: String,
  username: String,
  avatar: String,
  type: { type: String, enum: ['golden', 'silver', 'color'], required: true, index: true },
  apAwarded: { type: Number, required: true },
  createdAt: { type: Number, default: () => Date.now() },
});

module.exports = mongoose.model('GameClaim', gameClaimSchema, 'game_claims');
