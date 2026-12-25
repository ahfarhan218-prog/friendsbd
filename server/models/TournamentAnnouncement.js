const mongoose = require('mongoose');

// Tournament Announcement (2026-12-25): staff create a tournament
// (teams, captain/vice, player lists), then add matches synced to it.
// Adding a match auto-creates its forum topic in the FBD Tournament
// category. A match carries NO reward — reward is given after the
// tournament ends, outside this system (user rule 2026-12-25).
const personSchema = new mongoose.Schema({
  userId: String,
  name: String,
  username: String,
  avatar: String,
}, { _id: false });

const teamSchema = new mongoose.Schema({
  id: String,
  name: String,
  captain: { type: personSchema, default: null },
  viceCaptain: { type: personSchema, default: null },
  // Full squad, captain + vice included.
  players: { type: [personSchema], default: [] },
}, { _id: false });

const tournamentSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  fullName: { type: String, required: true },
  shortName: { type: String, required: true },
  season: { type: Number, required: true, index: true },
  teams: { type: [teamSchema], default: [] },
  createdById: String,
  createdByName: String,
  createdAt: { type: Number, default: () => Date.now() },
  updatedAt: { type: Number, default: () => Date.now() },
}, { _id: false });

const matchSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  tournamentId: { type: String, required: true, index: true },
  tournamentFullName: String,
  tournamentShortName: String,
  season: Number,
  matchNo: { type: Number, required: true },
  // Team snapshots taken from the tournament at create/edit time, so a
  // later tournament edit never rewrites a scheduled match.
  team1: { type: teamSchema, default: null },
  team2: { type: teamSchema, default: null },
  playerNumber: { type: Number, enum: [4, 5, 6], required: true },
  startAt: { type: Number, required: true, index: true },
  topicId: { type: String, required: true, unique: true, index: true },
  topicTitle: String,
  hostId: String,
  hostName: String,
  closedAt: Number,
  closedById: String,
  closedByName: String,
  cancelledAt: Number,
  cancelledById: String,
  winnerTeamId: String,
  winnerTeamName: String,
  winnerSetById: String,
  winnerSetAt: Number,
  captainPushSentAt: Number,
  memberPushSentAt: Number,
  startedPushSentAt: Number,
  createdAt: { type: Number, default: () => Date.now() },
  updatedAt: { type: Number, default: () => Date.now() },
}, { _id: false });

const Tournament = mongoose.model('TournamentAnnouncement', tournamentSchema);
const TournamentMatch = mongoose.model('TournamentMatchAnnouncement', matchSchema);
module.exports = { Tournament, TournamentMatch };
