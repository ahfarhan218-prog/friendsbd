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
  isPinned: { type: Boolean, default: false },
  isClosed: { type: Boolean, default: false },
  pinExpiry: Number,
  isQuiz: Boolean,
  // ── Site features (2026-12-06) ──────────────────────────────────────
  status: { type: String, enum: ['live', 'pending'], default: 'live' }, // 'pending' = held by word-filter flag / spam / anon, hidden from feed
  boostUntil: Number, // shout boost: boosted-first while in future
  boostedBy: String,
  anonAuthorId: String // anonymous shout: real author (never exposed to non-admins)
}, { _id: false });

module.exports = mongoose.model('Shout', shoutSchema);
