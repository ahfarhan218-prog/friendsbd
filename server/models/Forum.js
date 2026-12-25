const mongoose = require('mongoose');

const forumCategorySchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  name: String,
  slug: String,
  description: String,
  icon: String,
  color: String,
  subCategories: { type: Array, default: [] },
  isHidden: { type: Boolean, default: false },
  allowedRoles: [String],
  order: { type: Number, default: 0 }
}, { _id: false });

const forumThreadSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  categoryId: { type: String, index: true },
  subCategoryId: String,
  authorId: String,
  authorName: String,
  authorAvatar: String,
  title: String,
  tags: { type: [String], default: [] },
  isPinned: { type: Boolean, default: false },
  pinExpiry: Number,
  isLocked: { type: Boolean, default: false },
  // Topic Closed (2026-12-25): who closed it. Creator may reopen only
  // a topic they closed themselves; staff/system-closed stays staff-only.
  lockedBy: String,
  lockedAt: Number,
  // Topic replies hide (2026-12-24): header toggle hides every reply
  // from everyone except the topic creator (staff/admin moderation
  // exception). The main topic content stays visible and members can
  // still post while replies are hidden.
  repliesHidden: { type: Boolean, default: false },
  repliesHiddenBy: String,
  repliesHiddenAt: Number,
  views: { type: Number, default: 0 },
  replyCount: { type: Number, default: 0 },
  lastActivity: { type: Number, index: true },
  lastPostAuthor: String,
  createdAt: Number,
  // ── AP delete-reversal (2026-12-11) ──────────────────────────────────
  // apAwarded = AP actually paid when this thread was created (15, or 0
  // when capped/held/no grant). apReversed = that grant was already
  // reversed by a delete — the atomic claim that makes double-delete
  // deduct only once. Pre-change threads have apAwarded 0 (unset) and
  // deduct nothing on delete.
  apAwarded: { type: Number, default: 0 },
  apReversed: { type: Boolean, default: false },
  // ── XP delete-reversal (2026-12-13) ────────────────────────────────
  // xpAwarded = XP actually paid when this thread was created (1, or 0
  // when capped/held/no grant). xpReversed = that grant was already
  // reversed by a delete (atomic claim, same pattern as apReversed).
  xpAwarded: { type: Number, default: 0 },
  xpReversed: { type: Boolean, default: false },
  // ── Site features (2026-12-06): word-filter flag holds the thread pending.
  status: { type: String, enum: ['live', 'pending'], default: 'live' },
  // ── Cricket Match Fields ───────────────────────────────────────────────
  type: { type: String, default: 'normal' },            // 'normal' | 'cricket_match'
  cricketMatchData: { type: mongoose.Schema.Types.Mixed, default: null }, // full MatchState JSON
  cricketMatchPhase: { type: String, default: null },   // 'live' | 'innings_break' | 'complete'
  cricketMatchWinner: { type: String, default: '' },
  cricketTeam1Name: { type: String, default: '' },
  cricketTeam2Name: { type: String, default: '' },
}, { _id: false });

const forumPostSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  threadId: { type: String, index: true },
  authorId: String,
  authorName: String,
  authorAvatar: String,
  content: String,
  timestamp: { type: Number, index: true },
  updated_at: Number,
  is_deleted: { type: Boolean, default: false },
  // Topic post hide (2026-12-24): author/staff/admin can hide a post
  // without deleting it; content is stripped server-side for others.
  topicHidden: { type: Boolean, default: false },
  hiddenBy: String,
  hiddenAt: Number,
  editedBy: String,
  editedByAvatar: String,
  editedAt: Number,
  isSystemPost: { type: Boolean, default: false },
  systemAction: String,
  reactions: { type: Map, of: Number, default: {} },
  userReactions: { type: Map, of: String, default: {} },
  likedBy: { type: [String], default: [] },
  // ── Cricket Post Fields ────────────────────────────────────────────────
  postType: { type: String, default: 'text' },  // 'text' | 'bat_digit' | 'bowl_digit'
  isHidden: { type: Boolean, default: false },  // hidden until host reveals
  overNum: { type: Number, default: null },      // which over this digit post belongs to
  // ── AP delete-reversal (2026-12-11) ──────────────────────────────────
  // apAwarded = AP actually paid when this post was created (2, or 0 when
  // capped/held/no grant — the OP/first post earns no +2, only the thread
  // +15). apReversed = already reversed by a delete (atomic claim).
  // Pre-change posts have apAwarded 0 (unset) and deduct nothing.
  apAwarded: { type: Number, default: 0 },
  apReversed: { type: Boolean, default: false },
  // ── XP delete-reversal (2026-12-13): xpAwarded = XP actually paid
  // when this post was created (1, or 0 when capped/held — the OP/first
  // post earns none, its XP is on the thread). xpReversed = already
  // reversed by a delete (atomic claim).
  xpAwarded: { type: Number, default: 0 },
  xpReversed: { type: Boolean, default: false },
  // ── Site features (2026-12-06): word-filter flag / spam holds the post pending.
  status: { type: String, enum: ['live', 'pending'], default: 'live' },
}, { _id: false });

const ForumCategory = mongoose.model('ForumCategory', forumCategorySchema);
const ForumThread = mongoose.model('ForumThread', forumThreadSchema);
const ForumPost = mongoose.model('ForumPost', forumPostSchema);

module.exports = { ForumCategory, ForumThread, ForumPost };
