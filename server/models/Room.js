// Group chat rooms (site-features build, 2026-12-06). REST-first:
// any logged-in user can create a room (creator = host); messages are
// read by polling GET /:id. {_id:false} — write via findOneAndUpdate
// upsert, NEVER .create()/.save().
const mongoose = require('mongoose');

const roomSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  topic: String,
  description: String,
  hostId: { type: String, required: true },
  memberIds: { type: [String], default: [] },
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite-only room (the Elite Lounge): only active Elite members may
  // join, read or post — enforced in server/routes/rooms.js.
  eliteOnly: { type: Boolean, default: false },
  createdAt: { type: Number, default: () => Date.now() },
}, { _id: false });

const roomMessageSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  roomId: { type: String, required: true, index: true },
  senderId: { type: String, required: true },
  senderName: String,
  text: { type: String, required: true },
  timestamp: { type: Number, default: () => Date.now(), index: true },
}, { _id: false });

module.exports = {
  Room: mongoose.model('Room', roomSchema),
  RoomMessage: mongoose.model('RoomMessage', roomMessageSchema),
};
