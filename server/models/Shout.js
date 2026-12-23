const mongoose = require('mongoose');

const shoutReplySchema = new mongoose.Schema({
  id: String,
  userId: String,
  userName: String,
  userAvatar: String,
  content: String,
  timestamp: Number,
  // Reply reactions (2026-12-06): map userId -> reaction string.
  // Mixed + {} default keeps old rows (no reactions key) valid.
  reactions: { type: mongoose.Schema.Types.Mixed, default: {} },
  // Quote reply (idea 10, 2026-12-06): the quoted original shout
  // ({content, userName, ...}) sent inside the reply object. Without
  // this field Mongoose's strict subdocument casting strips it on
  // save, so the frontend's quote would silently vanish.
  quote: { type: mongoose.Schema.Types.Mixed, default: undefined }
}, { _id: false });

const shoutSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  displayId: Number,
  user: String,
  username: String,
  userId: String,
  avatar: String,
  content: String,
  time: String,
  timestamp: { type: Number, index: true },
  userReactions: { type: mongoose.Schema.Types.Mixed, default: {} },
  replies: [shoutReplySchema],
  isPremium: { type: Boolean, default: false },
  // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
  // Elite shout style: gold border + crown in the feed. Set ONLY by
  // the server, and only when the author is active Elite at post time
  // (server/routes/shouts.js) — a client-sent flag is never trusted.
  eliteStyle: { type: Boolean, default: false },
  isPinned: { type: Boolean, default: false },
  isClosed: { type: Boolean, default: false },
  pinExpiry: Number,
  isQuiz: Boolean,
  // ── Site features (2026-12-06) ──────────────────────────────────────
  status: { type: String, enum: ['live', 'pending'], default: 'live' }, // 'pending' = held by word-filter flag / spam / anon, hidden from feed
  boostUntil: Number, // shout boost: boosted-first while in future
  boostedBy: String,
  // ── AP delete-reversal (2026-12-11) ──────────────────────────────────
  // apReversed = this shout's recorded +0.3 grant was already reversed by
  // a delete — the atomic claim that makes double-delete deduct only
  // once. The grant record itself is the SHOUT_POSTED ApTransaction row
  // carrying this shout's id as sourceId (shout grants are client-side
  // via /api/ap/adjust, so the server has no grant flag of its own).
  apReversed: { type: Boolean, default: false },
  anonAuthorId: String, // anonymous shout: real author (never exposed to non-admins)
  // ── Special Day auto-wish (2026-12-16) ─────────────────────────────
  // Set ONLY by the server runner (utils/specialDays.js) on the official
  // auto shout: isOfficial drives the OFFICIAL badge in ShoutCard,
  // specialDayId records which catalog day it belongs to. A client-sent
  // flag is never stored (routes/shouts.js picks known fields only).
  isOfficial: { type: Boolean, default: false },
  specialDayId: String,
  // System shout (2026-12-23): District/winner announcements authored
  // by Chatgirl. Visible in feed, excluded from every member count.
  isSystem: { type: Boolean, default: false },
  systemSource: String,
  systemSubjectId: String
}, { _id: false });

module.exports = mongoose.model('Shout', shoutSchema);
