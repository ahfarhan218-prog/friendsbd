const express = require('express');
const router = express.Router();
const { ForumCategory, ForumThread, ForumPost } = require('../models/Forum');
const User = require('../models/User');
const RewardApproval = require('../models/RewardApproval');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { blockWhenClosed } = require('./siteConfig');
const { checkTextAgainstFilter, applyStrike, enforceText, queueModItem, checkSpam, isRestricted, checkKeywordAlerts } = require('../utils/moderation');
const { isPremiumActive } = require('../utils/membership');
const { effectiveTick } = require('../utils/verifiedTick');
const { checkStaffPinUnlock } = require('../utils/staffPin');
// Template Shop (2026-12-10): "Today Active Point" tracking — AP earned
// today (Dhaka day), reused from the existing grant paths.
const { recordApEarned } = require('../utils/apToday');
const { dhakaWeekKey } = require('../utils/periodKeys');
// AP delete-reversal (2026-12-11): deducts a recorded grant from ap +
// totalAp + todayAp when the earning content is deleted.
const { reverseAp } = require('../utils/apReversal');
// XP (2026-12-13): +1 XP per forum post (thread and reply), granted in
// the same atomic award as the forum AP and reversed on delete (see
// server/utils/xp.js).
const { FORUM_POST_XP, xpGrantSet, notifyLevelUpAfterGrant, reverseXp } = require('../utils/xp');
// Follow-topic notifications (lazy require: follows.js does not import
// forum.js, but keep the require inside the hook call sites anyway — see
// notifyTopicFollowers below).
function notifyTopicFollowers(kind, value, payload) {
  try {
    const { notifyTopicFollowers: notify } = require('./follows');
    notify(kind, value, payload).catch(() => {});
  } catch (_) { /* best-effort only */ }
}
function extractHashtags(text) {
  const tags = new Set();
  for (const m of String(text || '').matchAll(/#([\p{L}\p{N}_]{1,50})/gu)) tags.add(m[1].toLowerCase());
  return [...tags];
}

// Admin check, matching the pattern in routes/users.js: verify the role
// against the DB record, never trust the JWT role claim alone.
async function requireAdmin(req, res, next) {
  try {
    const adminUser = await User.findOne({ id: req.user.id }).lean();
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    // Staff PIN gate: admin-only writes also need a PIN unlock.
    const pinCheck = checkStaffPinUnlock(req, adminUser);
    if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// Allow-list helper: only the named fields from `source` are kept.
function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

const CATEGORY_FIELDS = ['name', 'slug', 'description', 'icon', 'color', 'subCategories', 'isHidden', 'allowedRoles', 'order'];
// Fields a client may supply when creating a thread (author/stats are server-set).
const THREAD_CREATE_FIELDS = ['categoryId', 'subCategoryId', 'title', 'tags', 'type', 'cricketMatchData', 'cricketMatchPhase', 'cricketMatchWinner', 'cricketTeam1Name', 'cricketTeam2Name'];
// H-1: thread PATCH fields are split — the thread owner may edit these;
// moderation / stat fields below are moderator-only and must never be
// settable by the owner or a random authenticated user.
// Topic Closed option (2026-12-25): the topic creator may close/reopen
// their own topic (isLocked), same as staff. Pin/views/stats stay mod-only.
const THREAD_OWNER_PATCH_FIELDS = [...THREAD_CREATE_FIELDS, 'isLocked'];
const THREAD_MOD_PATCH_FIELDS = ['views', 'isPinned', 'pinExpiry', 'isLocked', 'lastActivity', 'lastPostAuthor'];

// H-1: DB-role check — admin or any moderator tier (never the JWT claim).
const MODERATOR_ROLES = ['admin', 'moderator', 'senior_moderator', 'head_moderator', 'junior_moderator'];
async function isModerator(userId) {
  const u = await User.findOne({ id: userId }).lean();
  return !!u && MODERATOR_ROLES.includes(u.role);
}
// Staff Panel (Apps partial fix A2): the T-STAFF thread is staff-only.
// ONLY DB role 'admin' or 'moderator' (exact — never the JWT claim, never
// user_role, never the wider moderator tiers) may read/post/delete/react
// there. The thread is also excluded from every public thread list.
const STAFF_THREAD_ID = 'T-STAFF';
const STAFF_ROLES = ['admin', 'moderator'];
function isStaffRole(role) { return STAFF_ROLES.includes(role); }
async function isStaffDb(userId) {
  if (!userId) return false;
  const u = await User.findOne({ id: userId }).lean();
  return !!u && isStaffRole(u.role);
}
// Sends 403 and returns false when threadId is T-STAFF and the caller is
// not DB staff. Returns true when the caller may proceed.
async function requireStaffForThread(req, res, threadId) {
  if (threadId !== STAFF_THREAD_ID) return true;
  if (await isStaffDb(req.user?.id)) return true;
  res.status(403).json({ error: 'Staff only.' });
  return false;
}
// Power Checklist: does this user hold one moderator power? Admins hold
// every power; a moderator needs the exact tick in their DB record.
async function hasModPermission(userId, key) {
  const u = await User.findOne({ id: userId }).lean();
  if (!u) return false;
  if (u.role === 'admin') return true;
  if (u.role !== 'moderator') return false;
  return Array.isArray(u.permissions) && u.permissions.includes(key);
}
async function canModerateThread(req, thread) {
  if (!thread) return false;
  if (thread.authorId === req.user.id) return true;
  return isModerator(req.user.id);
}
// Topic replies hide (2026-12-24): while repliesHidden is on, only the
// topic creator can see replies (staff/admin keep a moderation view).
// Everyone else receives only the main topic content from the server —
// reply rows are omitted entirely, never sent and hidden client-side.
async function canSeeHiddenReplies(req, thread) {
  if (!thread?.repliesHidden) return true;
  if (req.user?.id && thread.authorId === req.user.id) return true;
  return isStaffDb(req.user?.id);
}
function threadForViewer(thread, canSeeReplies) {
  if (!thread?.repliesHidden || canSeeReplies) return thread;
  return { ...thread, replyCount: 0, lastPostAuthor: '' };
}

// H-4: tiny in-memory per-user per-minute rate limiter for creation
// endpoints (thread/post creation). Timestamps older than 60 s are dropped.
const recentActions = new Map(); // key `${userId}:${action}` -> number[]
function allowAction(userId, action, maxPerMinute) {
  const key = `${userId}:${action}`;
  const now = Date.now();
  const times = (recentActions.get(key) || []).filter(t => now - t < 60 * 1000);
  if (times.length >= maxPerMinute) {
    recentActions.set(key, times);
    return false;
  }
  times.push(now);
  recentActions.set(key, times);
  return true;
}
// Start of the rolling 24 h window, for daily AP caps.
function dayAgo() { return Date.now() - 24 * 60 * 60 * 1000; }

// ── Best-effort post-save side effects ───────────────────────────────
// A reply/thread that is already persisted must NEVER become a 500
// because a counter update afterwards failed. Legacy rows can store a
// counter (replyCount, ap, balance_ap, ...) as a STRING, and MongoDB's
// $inc throws "Cannot apply $inc to a value of non-numeric type" on
// those rows — the post was saved, so the client showed "Failed to post
// reply" for a reply that was already visible (false error). These
// helpers log, self-heal the stored value once, and never throw, so the
// client always gets a 2xx with the saved content.
async function safeIncReplyCount(threadId, delta, extraSet = {}) {
  try {
    // AP delete-reversal (2026-12-11): replyCount is clamped at 0 in the
    // pipeline — threads are created with replyCount 0 while the OP post
    // never increments it, so an unconditional -1 on deleting the OP post
    // used to drive it to -1 (rendered raw on the thread page).
    await ForumThread.findOneAndUpdate(
      { id: threadId },
      [{ $set: {
        replyCount: { $max: [{ $add: [{ $ifNull: ['$replyCount', 0] }, delta] }, 0] },
        lastActivity: Date.now(), ...extraSet,
      } }]
    );
  } catch (err) {
    console.error('[forum] replyCount $inc failed for thread', threadId, err.message);
    try {
      // Self-heal: recompute from the real (non-deleted) post count.
      const count = await ForumPost.countDocuments({ threadId, is_deleted: { $ne: true } });
      await ForumThread.findOneAndUpdate(
        { id: threadId },
        { $set: { replyCount: Math.max(count, 0), lastActivity: Date.now(), ...extraSet } }
      );
    } catch (repairErr) {
      console.error('[forum] replyCount repair failed for thread', threadId, repairErr.message);
    }
  }
}

// Awards `amount` AP plus FORUM_POST_XP XP in the same atomic write
// (XP rides the AP award: same cap gate at the call site, same
// lastClaimId idempotency, held/capped content earns neither).
// Returns true only when the award actually landed.
async function safeAwardAp(userId, amount, claimId) {
  // E14 follow-up: weeklyAp must reset on week rollover (Monday, Dhaka)
  // in the SAME atomic write — a plain $inc lets the Monday global reset
  // (server/index.js resetLeaderboardPoints) wipe the week's first forum
  // award when it lands before the reset tick stamps lastWeeklyReset.
  // Aggregation-pipeline update, same FIX-07 2-decimal rounding as
  // /api/ap/adjust (ap.js) and the monster/quiz grants.
  const weekKey = dhakaWeekKey();
  const round2 = (field, delta) => ({ $round: [{ $add: [{ $ifNull: [`$${field}`, 0] }, delta] }, 2] });
  const awardPipeline = [{ $set: {
    ...xpGrantSet(FORUM_POST_XP),
    ap: round2('ap', amount),
    balance_ap: round2('balance_ap', amount),
    totalAp: round2('totalAp', amount),
    weeklyAp: { $cond: [{ $eq: ['$lastWeeklyReset', weekKey] }, round2('weeklyAp', amount), { $round: [amount, 2] }] },
    lastWeeklyReset: weekKey,
    lastClaimId: claimId,
  } }];
  try {
    // Wallet audit E22: lastClaimId is checked AS A FILTER, not just
    // set — a retry/concurrent call with the same claimId matches
    // nothing and returns false instead of paying twice.
    const awarded = await User.findOneAndUpdate(
      { id: userId, lastClaimId: { $ne: claimId } },
      awardPipeline,
      { new: true }
    );
    if (!awarded) return false;
    // Level-up push via the existing path (fire-and-forget).
    notifyLevelUpAfterGrant(userId, awarded.points || 0, FORUM_POST_XP);
    // Template Shop: track AP earned today (Dhaka day) for the identity
    // card's "Today Active Point" box. Best-effort — never breaks the award.
    await recordApEarned(userId, amount);
    return true;
  } catch (err) {
    console.error('[forum] AP award $inc failed for user', userId, err.message);
    try {
      // Self-heal legacy string AP fields, then retry the award once.
      const u = await User.findOne({ id: userId }).lean();
      const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
      await User.findOneAndUpdate({ id: userId }, { $set: {
        ap: num(u?.ap), balance_ap: num(u?.balance_ap),
        weeklyAp: num(u?.weeklyAp), totalAp: num(u?.totalAp),
        points: num(u?.points),
      } });
      const awarded = await User.findOneAndUpdate(
        { id: userId, lastClaimId: { $ne: claimId } },
        awardPipeline,
        { new: true }
      );
      if (!awarded) return false;
      notifyLevelUpAfterGrant(userId, awarded.points || 0, FORUM_POST_XP);
      // Template Shop: same "Today Active Point" tracking as the first
      // attempt above — the award landed here, so todayAp must too.
      await recordApEarned(userId, amount);
      return true;
    } catch (repairErr) {
      console.error('[forum] AP award repair failed for user', userId, repairErr.message);
      return false;
    }
  }
}

const DEFAULT_CATEGORIES = [
  { id: '1', name: 'General Forum',      description: 'Discuss anything and everything here',            slug: 'general-forum',       icon: '🌍', color: 'indigo', subCategories: [], order: 1 },
  { id: '2', name: 'Site Official',      description: 'Official FriendsBD news, updates & announcements', slug: 'site-official',       icon: '📢', color: 'blue',   subCategories: [], order: 2 },
  { id: '3', name: 'Entertainment Forum',description: 'Movies, music, memes, fun & everything entertainment', slug: 'entertainment-forum', icon: '🎬', color: 'orange', subCategories: [], order: 3 },
  { id: '4', name: 'Tech Forum',         description: 'Gadgets, software, apps & technology discussions',  slug: 'tech-forum',          icon: '💻', color: 'rose',   subCategories: [], order: 4 },
  { id: '5', name: 'Culture n People',   description: 'Culture, society, lifestyle & people',             slug: 'culture-n-people',   icon: '🏛️', color: 'teal',   subCategories: [], order: 5 },
  { id: '6', name: 'FriendsBD Rules',     description: 'Community guidelines, rules & policies',           slug: 'friendsbd-rules',      icon: '📜', color: 'amber',  subCategories: [], order: 6 },
  { id: '7', name: 'FriendsBD All Quiz',  description: 'Quizzes, trivia challenges & knowledge tests',     slug: 'friendsbd-all-quiz',   icon: '🧠', color: 'violet', subCategories: [], order: 7 },
  { id: '8', name: 'FriendsBD Game',      description: 'Gaming discussions, reviews & community games',    slug: 'friendsbd-game',       icon: '🎮', color: 'green',  subCategories: [], order: 8 },
  { id: 'cricket', name: 'Cricket Matches', description: 'Live cricket match forum threads & score tracking', slug: 'cricket-matches', icon: '🏏', color: 'teal', subCategories: [], order: 9 },
  { id: 'fbd-tournament', name: 'FBD Tournament', description: 'FriendsBD tournament match topics & schedules', slug: 'fbd-tournament', icon: '🏆', color: 'blue', subCategories: [], order: 10 },
];

// ── CATEGORIES ─────────────────────────────────────

// Force reseed all categories with DEFAULT_CATEGORIES — admin only:
// this wipes the whole collection (deleteMany({})), so it must never be
// callable by an arbitrary authenticated (or unauthenticated) user.
router.post('/categories/seed', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await ForumCategory.deleteMany({});
    await ForumCategory.insertMany(DEFAULT_CATEGORIES);
    res.json({ success: true, count: DEFAULT_CATEGORIES.length, categories: DEFAULT_CATEGORIES });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/categories', async (req, res) => {
  try {
    let cats = await ForumCategory.find({}).lean();
    if (cats.length === 0) {
      await ForumCategory.insertMany(DEFAULT_CATEGORIES);
      cats = DEFAULT_CATEGORIES;
    }

    // Auto-add any new default categories that don't exist in DB yet
    const existingIds = new Set(cats.map(c => c.id));
    const missing = DEFAULT_CATEGORIES.filter(d => !existingIds.has(d.id));
    if (missing.length > 0) {
      await ForumCategory.insertMany(missing);
      cats = [...cats, ...missing];
    }

    cats.sort((a, b) => (a.order || parseInt(a.id)) - (b.order || parseInt(b.id)));
    res.json(cats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/categories', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (!req.body.id) return res.status(400).json({ error: 'Category id is required' });
    const cat = pick(req.body, CATEGORY_FIELDS);
    await ForumCategory.findOneAndUpdate({ id: req.body.id }, { $set: cat }, { upsert: true, new: true });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/categories', authenticateToken, requireAdmin, async (req, res) => {
  try {
    if (!Array.isArray(req.body)) return res.status(400).json({ error: 'Expected an array of categories' });
    await Promise.all(req.body.filter(c => c && c.id).map(c =>
      ForumCategory.findOneAndUpdate({ id: c.id }, { $set: pick(c, CATEGORY_FIELDS) }, { upsert: true })
    ));
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/categories/:catId', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await ForumCategory.findOneAndUpdate({ id: req.params.catId }, { $set: pick(req.body, CATEGORY_FIELDS) });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/categories/:catId', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await ForumCategory.findOneAndDelete({ id: req.params.catId });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── THREADS ────────────────────────────────────────

// Pending (held for moderation) threads are hidden from the public list
// unless the requester is the author or an admin.
router.get('/threads', optionalAuth, async (req, res) => {
  try {
    const filter = { status: { $ne: 'pending' }, id: { $ne: STAFF_THREAD_ID } };
    if (req.query.categoryId) filter.categoryId = req.query.categoryId;
    if (req.query.type) filter.type = req.query.type;
    // Bandwidth Phase 1: ?count=1 returns just the number (Apps header
    // polled the full thread list every 30s to read .length).
    if (req.query.count === '1') {
      return res.json({ count: await ForumThread.countDocuments(filter) });
    }
    const threads = await ForumThread.find(filter).lean();
    const staffViewer = await isStaffDb(req.user?.id);
    res.json(threads.map(t => threadForViewer(t, !t.repliesHidden || staffViewer || t.authorId === req.user?.id)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/threads/:threadId', optionalAuth, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    if (thread.status === 'pending') {
      const requester = req.user ? await User.findOne({ id: req.user.id }).lean() : null;
      const isAuthor = requester && thread.authorId === req.user.id;
      const isAdmin = requester && requester.role === 'admin';
      if (!isAuthor && !isAdmin) return res.status(404).json({ error: 'Thread not found' });
    }
    res.json(threadForViewer(thread, await canSeeHiddenReplies(req, thread)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/threads/:threadId/related', optionalAuth, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.json([]);
    const related = await ForumThread.find({
      categoryId: thread.categoryId,
      id: { $nin: [thread.id, STAFF_THREAD_ID] }
    }).sort({ lastActivity: -1 }).limit(4).lean();
    res.json(related);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/forum/threads/:threadId/winners — public: approved forum
// topic placement rewards for this topic (decoupled from the Quiz
// Board; quiz_id is '' on these rows, forum_thread_id identifies the
// topic). givenByRole is null on legacy rows (granted_by_role unset).
router.get('/threads/:threadId/winners', optionalAuth, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    const wins = await RewardApproval.find({
      forum_thread_id: thread.id, status: 'Approved', bonusType: null, position: { $ne: null },
    }).sort({ position: 1 }).lean();
    const users = await User.find(
      { id: { $in: wins.map(w => w.target_user_id) } },
      { id: 1, username: 1, name: 1, avatar: 1 }
    ).lean();
    const byId = new Map(users.map(u => [u.id, u]));
    res.json(wins.map(w => {
      const u = byId.get(w.target_user_id) || {};
      const isOwner = !!req.user?.id && req.user.id === w.target_user_id;
      return {
        id: w.id,
        // Certificate privacy (2026-12-22): owner only, admin included
        // in "everyone else" — RP fields below stay public.
        canViewCertificate: isOwner,
        certificate: isOwner ? {
          id: w.id, userId: w.target_user_id, username: w.target_username || '',
          position: w.position, rp_amount: w.rp_amount,
          plusses_amount: w.plusses_amount ?? 0, reason: w.reason,
          forum_thread_id: w.forum_thread_id || null,
          forum_thread_title: w.forum_thread_title || null,
          created_at: w.created_at, actioned_at: w.actioned_at,
        } : null,
        position: w.position, userId: w.target_user_id,
        username: w.target_username || u.username || u.name || '',
        avatar: u.avatar || '',
        rp: w.rp_amount, rp_amount: w.rp_amount,
        plusses_amount: w.plusses_amount ?? 0,
        reason: w.reason,
        approvedAt: w.actioned_at, actioned_at: w.actioned_at,
        created_at: w.actioned_at ?? w.created_at,
        threadTitle: w.forum_thread_title || thread.title || '',
        givenByName: w.approved_by_username || '',
        givenByRole: w.granted_by_role || null,
      };
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/threads', authenticateToken, blockWhenClosed, async (req, res) => {
  try {
    // H-4: at most 2 threads per minute per user (creation spam / AP farm).
    if (!allowAction(req.user.id, 'thread:create', 2)) {
      return res.status(429).json({ error: 'Too many threads. Please wait a minute.' });
    }
    // NOTE: any client-supplied userId / currentAp / currentTotalAp is ignored.
    // The author and the +15 AP award are derived from the token (req.user.id).
    const { thread = {}, firstPost } = req.body;
    if (!thread.title) return res.status(400).json({ error: 'Thread title is required' });

    const threadAuthor = await User.findOne({ id: req.user.id }).lean();
    // Restricted mode: a restricted user cannot post forum content.
    if (isRestricted(threadAuthor)) {
      return res.status(403).json({ error: 'restricted' });
    }

    // Shared word-filter enforcement (same function as shouts): block ->
    // 400 {error:'blocked-word', word}, nothing stored; flag -> the
    // thread + first post are stored with status 'pending' + a mod-queue
    // entry, hidden until a moderator approves them.
    let pendingHold = null;
    for (const text of [thread.title, firstPost?.content]) {
      if (typeof text === 'string' && text.trim()) {
        const hit = await enforceText(text);
        if (hit) {
          await applyStrike(req.user.id, {
            reason: `Word filter (${hit.action}): "${hit.word}" in forum thread`,
            by: { id: 'system', name: 'System' },
          });
          if (hit.action === 'block') {
            return res.status(400).json({ error: 'blocked-word', word: hit.word });
          }
          pendingHold = pendingHold || { word: hit.word };
        }
        await checkKeywordAlerts(text, { userId: req.user.id, source: 'forum thread' });
      }
    }
    // Spam detection: same normalised text within 10 min -> hold;
    // exact repost within 60 s -> 409 {error:'duplicate'}.
    if (firstPost?.content) {
      const spam = await checkSpam(
        () => ForumPost.find({ authorId: req.user.id, timestamp: { $gte: Date.now() - 10 * 60 * 1000 } }).sort({ timestamp: -1 }).limit(25).lean(),
        firstPost.content
      );
      if (spam.duplicate60) {
        return res.status(409).json({ error: 'duplicate' });
      }
      if (spam.duplicate10 || spam.rate > 10) {
        pendingHold = pendingHold || { word: '', spam: true };
      }
    }

    const author = threadAuthor;
    const now = Date.now();

    const lastThread = await ForumThread.findOne().sort({ id: -1 }).collation({ locale: 'en_US', numericOrdering: true });
    let nextId = 1;
    if (lastThread && lastThread.id && !isNaN(parseInt(lastThread.id))) {
      nextId = parseInt(lastThread.id) + 1;
    }

    const safeThread = {
      ...pick(thread, THREAD_CREATE_FIELDS),
      id: nextId.toString(),
      authorId: req.user.id,
      authorName: author?.name || author?.username || thread.authorName || 'Anonymous',
      authorAvatar: author?.avatar || thread.authorAvatar || '',
      isPinned: false,
      isLocked: false,
      views: 0,
      replyCount: 0,
      lastActivity: now,
      createdAt: now,
      status: pendingHold ? 'pending' : 'live',
    };

    let safeFirstPost = null;
    if (firstPost) {
      if (!firstPost.content || !String(firstPost.content).trim()) {
        return res.status(400).json({ error: 'First post content is required' });
      }
      safeFirstPost = {
        ...pick(firstPost, ['content', 'postType', 'isHidden', 'overNum']),
        id: firstPost.id || ('P' + now),
        threadId: safeThread.id,
        authorId: req.user.id,
        authorName: safeThread.authorName,
        authorAvatar: safeThread.authorAvatar,
        content: String(firstPost.content).trim(),
        timestamp: now,
        reactions: {},
        userReactions: {},
        likedBy: [],
        status: pendingHold ? 'pending' : 'live',
      };
    }

    await ForumThread.findOneAndUpdate({ id: safeThread.id }, { $set: safeThread }, { upsert: true, new: true });

    if (safeFirstPost) {
      await ForumPost.findOneAndUpdate({ id: safeFirstPost.id }, { $set: safeFirstPost }, { upsert: true, new: true });
    }

    if (pendingHold) {
      await queueModItem('spam-flag', safeThread.id, `Forum thread held for review (${pendingHold.spam ? 'spam detection' : `flagged word "${pendingHold.word}"`}): "${safeThread.title}"`, { authorId: req.user.id, word: pendingHold.word || '', source: 'forum thread' });
      return res.json({ success: true, threadId: safeThread.id, status: 'pending', held: true });
    }

    // Follow-topic hook: notify followers of this category + hashtags.
    notifyTopicFollowers('category', safeThread.categoryId, { actorId: req.user.id, actorName: safeThread.authorName, title: safeThread.title, link: `/forum/thread/${safeThread.id}` });
    for (const tag of [...(safeThread.tags || []), ...extractHashtags(safeThread.title), ...extractHashtags(firstPost?.content)]) {
      notifyTopicFollowers('hashtag', String(tag).toLowerCase(), { actorId: req.user.id, actorName: safeThread.authorName, title: safeThread.title, link: `/forum/thread/${safeThread.id}` });
    }

    // H-4: the +15 AP is capped at 5 threads per rolling 24 h — beyond
    // that the thread is still created, but no AP is awarded.
    // Best-effort (see safeAwardAp): a failed award must never turn this
    // saved thread into a 500.
    let apAwarded = false;
    try {
      const threadsToday = await ForumThread.countDocuments({ authorId: req.user.id, createdAt: { $gte: dayAgo() } });
      if (threadsToday < 5) {
        apAwarded = await safeAwardAp(req.user.id, 15, `thread_${safeThread.id}`);
      } else {
        await User.findOneAndUpdate({ id: req.user.id }, { $set: { lastClaimId: `thread_${safeThread.id}` } });
      }
    } catch (err) {
      console.error('[forum] AP cap check failed for user', req.user.id, err.message);
    }
    // AP delete-reversal (2026-12-11): record the grant on the thread so
    // a later delete can reverse exactly what was paid (15 only when the
    // award actually landed; capped/held threads keep apAwarded 0 and
    // deduct nothing on delete).
    if (apAwarded) {
      await ForumThread.findOneAndUpdate({ id: safeThread.id }, { $set: { apAwarded: 15, xpAwarded: FORUM_POST_XP } });
    }

    res.json({ success: true, threadId: safeThread.id, apAwarded, xpAwarded: apAwarded ? FORUM_POST_XP : 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/threads/:threadId', authenticateToken, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    // Views carve-out: the thread page bumps `views` by 1 on every view
    // (any viewer, not just the author). A views-only PATCH is allowed
    // for any authenticated user but is CLAMPED to at most stored+1, so
    // nobody can set an arbitrary view count — that is the abuse the
    // moderator-only rule exists to stop. Any other field requires the
    // author or a moderator (below).
    const bodyKeys = Object.keys(req.body || {});
    if (bodyKeys.length === 1 && bodyKeys[0] === 'views') {
      const current = thread.views || 0;
      const wanted = typeof req.body.views === 'number' ? req.body.views : current;
      const next = Math.max(current, Math.min(wanted, current + 1));
      if (next !== current) {
        await ForumThread.findOneAndUpdate({ id: req.params.threadId }, { $set: { views: next } });
      }
      return res.json({ success: true });
    }
    // H-1: only the thread author or a moderator may edit a thread.
    // Moderation / stat fields (isPinned, pinExpiry, isLocked,
    // lastActivity, lastPostAuthor) are moderator-only — a non-moderator
    // attempting to set one gets 403, not a silent strip.
    const moderator = await isModerator(req.user.id);
    const isOwner = thread.authorId === req.user.id;
    if (!isOwner && !moderator) {
      return res.status(403).json({ error: 'Only the thread author or a moderator can edit this thread.' });
    }
    const attemptedModFields = THREAD_MOD_PATCH_FIELDS.filter(f => f !== 'isLocked' && req.body[f] !== undefined);
    if (attemptedModFields.length > 0 && !moderator) {
      return res.status(403).json({ error: 'Only a moderator can change moderation fields.' });
    }
    if (req.body.isLocked !== undefined && typeof req.body.isLocked !== 'boolean') {
      return res.status(400).json({ error: 'isLocked must be true or false.' });
    }
    // Creator reopen guard: only a topic the creator closed themselves
    // (lockedBy === creator) may be reopened by them. Staff/system/legacy
    // closes (lockedBy someone else or unset) reopen by staff only.
    if (!moderator && req.body.isLocked === false && thread.isLocked && thread.lockedBy !== req.user.id) {
      return res.status(403).json({ error: 'This topic was closed by staff. Only staff can reopen it.' });
    }
    const updates = pick(req.body, moderator ? [...THREAD_OWNER_PATCH_FIELDS, ...THREAD_MOD_PATCH_FIELDS] : THREAD_OWNER_PATCH_FIELDS);
    if (updates.isLocked !== undefined) {
      updates.lockedBy = updates.isLocked ? req.user.id : '';
      updates.lockedAt = updates.isLocked ? Date.now() : 0;
    }
    if (Object.keys(updates).length === 0) return res.json({ success: true });
    await ForumThread.findOneAndUpdate({ id: req.params.threadId }, { $set: updates });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Header hide/show toggle: hide every reply in this topic while the
// main topic content stays visible and posting stays open. Only the
// topic creator or DB staff/admin may toggle it.
router.post('/threads/:threadId/replies-visibility', authenticateToken, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    if (thread.authorId !== req.user.id && !(await isStaffDb(req.user.id))) {
      return res.status(403).json({ error: 'Only the topic creator, staff, or admin can hide replies.' });
    }
    const hidden = req.body?.hidden === true;
    await ForumThread.findOneAndUpdate(
      { id: thread.id },
      { $set: { repliesHidden: hidden, repliesHiddenBy: hidden ? req.user.id : '', repliesHiddenAt: hidden ? Date.now() : 0 } }
    );
    res.json({ success: true, repliesHidden: hidden });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/threads/:threadId', authenticateToken, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    // H-1: only the thread author, an admin, or a moderator with the
    // Power Checklist `forum.thread.delete` tick may delete a thread.
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    if (thread.authorId !== req.user.id && !(await hasModPermission(req.user.id, 'forum.thread.delete'))) {
      return res.status(403).json({ error: 'Only the thread author, an admin, or a moderator with thread-delete power can delete this thread.' });
    }
    // AP delete-reversal (2026-12-11): deduct the exact grants this thread
    // earned — the thread's own +15 from its author, plus each reply
    // post's +2 from its author where recorded. Only recorded grants
    // reverse (pre-change threads/posts have apAwarded 0). Each reversal
    // is claimed atomically via apReversed, and reverseAp itself refuses
    // a second reversal row for the same item, so a double delete can
    // never deduct twice. A second delete of the same thread 404s above
    // (the thread is hard-deleted below), so this is belt-and-braces.
    let apDeducted = 0;
    const apDeductedByUser = {};
    const noteReversal = (userId, amount) => {
      apDeducted = Math.round((apDeducted + amount) * 100) / 100;
      apDeductedByUser[userId] = Math.round(((apDeductedByUser[userId] || 0) + amount) * 100) / 100;
    };
    // XP delete-reversal (2026-12-13): same pattern for the +1 forum XP
    // — only a recorded xpAwarded reverses, claimed atomically via
    // xpReversed so a double delete deducts only once. The thread's XP
    // lives on the thread doc (the OP post carries none), each reply's
    // XP on its post doc.
    let xpDeducted = 0;
    const xpDeductedByUser = {};
    const noteXpReversal = (userId, amount) => {
      xpDeducted += amount;
      xpDeductedByUser[userId] = (xpDeductedByUser[userId] || 0) + amount;
    };
    if ((thread.xpAwarded || 0) > 0 && !thread.xpReversed) {
      const claimed = await ForumThread.findOneAndUpdate(
        { id: thread.id, xpReversed: { $ne: true } },
        { $set: { xpReversed: true } },
        { new: true }
      );
      if (claimed) {
        const r = await reverseXp({ userId: thread.authorId, amount: thread.xpAwarded });
        if (r.reversed) noteXpReversal(thread.authorId, thread.xpAwarded);
      }
    }
    if ((thread.apAwarded || 0) > 0 && !thread.apReversed) {
      const claimed = await ForumThread.findOneAndUpdate(
        { id: thread.id, apReversed: { $ne: true } },
        { $set: { apReversed: true } },
        { new: true }
      );
      if (claimed) {
        const r = await reverseAp({ userId: thread.authorId, amount: thread.apAwarded, actionType: 'FORUM_THREAD_DELETED', sourceId: thread.id });
        if (r.reversed) noteReversal(thread.authorId, thread.apAwarded);
      }
    }
    const posts = await ForumPost.find({ threadId: req.params.threadId }).lean();
    for (const p of posts) {
      if ((p.xpAwarded || 0) > 0 && !p.xpReversed) {
        const claimedXp = await ForumPost.findOneAndUpdate(
          { id: p.id, xpReversed: { $ne: true } },
          { $set: { xpReversed: true } },
          { new: true }
        );
        if (claimedXp) {
          const rx = await reverseXp({ userId: p.authorId, amount: p.xpAwarded });
          if (rx.reversed) noteXpReversal(p.authorId, p.xpAwarded);
        }
      }
      if (!((p.apAwarded || 0) > 0) || p.apReversed) continue;
      const claimed = await ForumPost.findOneAndUpdate(
        { id: p.id, apReversed: { $ne: true } },
        { $set: { apReversed: true } },
        { new: true }
      );
      if (!claimed) continue;
      const r = await reverseAp({ userId: p.authorId, amount: p.apAwarded, actionType: 'FORUM_POST_DELETED', sourceId: p.id });
      if (r.reversed) noteReversal(p.authorId, p.apAwarded);
    }
    await ForumThread.findOneAndDelete({ id: req.params.threadId });
    await ForumPost.deleteMany({ threadId: req.params.threadId });
    res.json({ success: true, apDeducted, apDeductedByUser, xpDeducted, xpDeductedByUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CRICKET MATCH — Update match state on an existing thread ──────────────

router.patch('/threads/:threadId/cricket-match', authenticateToken, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    // H-1: only the thread author or a moderator may change match state
    // (including declaring the winner).
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    if (!(await canModerateThread(req, thread))) {
      return res.status(403).json({ error: 'Only the thread author or a moderator can update this match.' });
    }
    const { matchData, phase, winner, team1Name, team2Name } = req.body;
    const updateFields = {
      cricketMatchData: matchData,
      cricketMatchPhase: phase,
      lastActivity: Date.now()
    };
    if (winner !== undefined) updateFields.cricketMatchWinner = winner;
    if (team1Name !== undefined) updateFields.cricketTeam1Name = team1Name;
    if (team2Name !== undefined) updateFields.cricketTeam2Name = team2Name;

    await ForumThread.findOneAndUpdate(
      { id: req.params.threadId },
      { $set: updateFields }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CRICKET MATCH — Reveal all hidden posts for a thread (e.g. on complete) ──

router.post('/threads/:threadId/reveal-all', authenticateToken, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    // H-1: only the thread author or a moderator may unmask hidden posts.
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    if (!(await canModerateThread(req, thread))) {
      return res.status(403).json({ error: 'Only the thread author or a moderator can reveal hidden posts.' });
    }
    await ForumPost.updateMany(
      { threadId: req.params.threadId, isHidden: true },
      { $set: { isHidden: false } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CRICKET MATCH — Reveal specific hidden posts by overNum ──────────────

router.post('/threads/:threadId/reveal-over', authenticateToken, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.params.threadId))) return;
    // H-1: only the thread author or a moderator may unmask hidden posts.
    const thread = await ForumThread.findOne({ id: req.params.threadId }).lean();
    if (!thread) return res.status(404).json({ error: 'Thread not found' });
    if (!(await canModerateThread(req, thread))) {
      return res.status(403).json({ error: 'Only the thread author or a moderator can reveal hidden posts.' });
    }
    const { overNum } = req.body;
    await ForumPost.updateMany(
      { threadId: req.params.threadId, overNum, isHidden: true },
      { $set: { isHidden: false } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── POSTS ──────────────────────────────────────────

// GET posts — hidden posts are only revealed to their author or an admin.
// Identity comes from the token (optionalAuth): the client-supplied
// `requesterId` query param is ignored, so it can no longer be spoofed to
// unmask another user's hidden cricket posts. Anonymous readers still get
// the public posts, with hidden ones masked.
router.get('/posts', optionalAuth, async (req, res) => {
  try {
    if (!(await requireStaffForThread(req, res, req.query.threadId))) return;
    const requesterId = req.user ? req.user.id : null;
    let isAdmin = false;
    let isStaffViewer = false;
    let requester = null;
    if (req.user) {
      requester = await User.findOne({ id: req.user.id }).lean();
      isAdmin = !!requester && requester.role === 'admin';
      isStaffViewer = !!requester && isStaffRole(requester.role);
    }
    // Profile Activity Posts are Only Me (2026-12-24): an author-scoped
    // read (?authorId=) is served only to the owner or an admin (fresh
    // DB role — moderators/members/guests get 403, no data, no count).
    // The plain forum read (thread view / bulk) is unchanged: posts stay
    // visible inside their threads; only the profile list is private.
    let filter;
    if (req.query.authorId) {
      const author = await User.findOne({ $or: [{ id: req.query.authorId }, { username: req.query.authorId }] }).lean();
      const authorId = author ? author.id : req.query.authorId;
      const isOwner = !!requesterId && (requesterId === authorId || (requester && author && requester.username === author.username));
      if (!isOwner && !isAdmin) {
        return res.status(403).json({ error: 'Profile posts are private.' });
      }
      filter = { authorId, threadId: { $ne: STAFF_THREAD_ID } };
    } else {
      // Bulk read (no threadId) never carries staff posts.
      filter = req.query.threadId ? { threadId: req.query.threadId } : { threadId: { $ne: STAFF_THREAD_ID } };
    }

    const posts = await ForumPost.find(filter).sort({ timestamp: 1 }).lean();

    // Topic-level replies hide: for every hidden-replies topic in this
    // read, non-creator/non-staff viewers get only the main (first,
    // non-system) post. Reply rows are omitted server-side on thread,
    // bulk and profile reads alike, so API/console cannot reveal them.
    const postThreadIds = [...new Set(posts.map(p => p.threadId).filter(Boolean))];
    const hiddenThreads = postThreadIds.length
      ? await ForumThread.find({ id: { $in: postThreadIds }, repliesHidden: true }).lean()
      : [];
    const hiddenThreadById = new Map(hiddenThreads.map(t => [t.id, t]));
    const mainPostIdByThread = new Map();
    if (hiddenThreads.length) {
      const hiddenThreadPosts = await ForumPost.find({ threadId: { $in: hiddenThreads.map(t => t.id) } })
        .sort({ timestamp: 1 }).lean().select('id threadId timestamp isSystemPost');
      for (const hp of hiddenThreadPosts) {
        if (!hp.isSystemPost && !mainPostIdByThread.has(hp.threadId)) {
          mainPostIdByThread.set(hp.threadId, hp.id);
        }
      }
    }

    const filtered = posts.map(p => {
      const hiddenThread = hiddenThreadById.get(p.threadId);
      if (hiddenThread && p.id !== mainPostIdByThread.get(p.threadId)
        && !(requesterId && (hiddenThread.authorId === requesterId || isStaffViewer))) {
        return null;
      }
      // Pending (held for moderation) posts are hidden from everyone
      // except the author and admins.
      if (p.status === 'pending' && !(requesterId && (p.authorId === requesterId || isAdmin))) {
        return null;
      }
      // Topic-hidden post: only its author or staff/admin receive the
      // content. Everyone else gets a compact placeholder with the
      // content and reactions stripped server-side.
      if (p.topicHidden && !(requesterId && (p.authorId === requesterId || isStaffViewer))) {
        return { ...p, content: '', reactions: {}, userReactions: {}, likedBy: [], _isHiddenFromViewer: true };
      }
      if (!p.isHidden) return p;
      // Hidden post: reveal content only to the author or an admin (host).
      if (requesterId && (p.authorId === requesterId || isAdmin)) return p;
      // Otherwise return post with content masked
      return { ...p, content: '__HIDDEN__', _isHiddenFromViewer: true };
    }).filter(Boolean);

    // Elite Tools (Phase 2): live Elite status per author, so the forum
    // can show the crown badge next to Elite authors' names (active
    // Elite only — the flag alone is not enough). Forum redesign
    // (2026-12-13): also attach the author's ACTUAL profile status
    // fields (username / role / user_role — all already public in
    // routes/users.js PUBLIC_FIELDS) so the post card can show the
    // author's real status badge instead of an "OP" badge. A missing
    // author (deleted account) yields nulls, never a crash.
    const authorIds = [...new Set(filtered.map(p => p.authorId).filter(Boolean))];
    const authors = authorIds.length
      ? await User.find({ id: { $in: authorIds } }).lean().select('id username role user_role isPremium premiumExpiry premiumUntil verifiedBlueApplied verifiedBought')
      : [];
    const authorById = new Map(authors.map(a => [a.id, a]));
    res.json(filtered.map(p => {
      const a = authorById.get(p.authorId) || null;
      return {
        ...p,
        authorIsPremium: a ? isPremiumActive(a) : false,
        authorUsername: a ? (a.username || null) : null,
        authorRole: a ? (a.role || null) : null,
        authorUserRole: a ? (a.user_role || null) : null,
        authorVerifiedTick: a ? effectiveTick(a) : null,
      };
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/posts', authenticateToken, blockWhenClosed, async (req, res) => {
  try {
    // H-4: at most 10 posts per minute per user (reply spam / AP farm).
    if (!allowAction(req.user.id, 'post:create', 10)) {
      return res.status(429).json({ error: 'Too many posts. Please wait a minute.' });
    }
    // NOTE: any client-supplied author.id / currentAp / currentTotalAp is
    // ignored. The author and the +5 AP award come from the token.
    const { threadId, author = {}, content, postType, isHidden, overNum } = req.body;
    if (!threadId) return res.status(400).json({ error: 'threadId is required' });
    if (!content || !String(content).trim()) return res.status(400).json({ error: 'Post content is required' });
    if (!(await requireStaffForThread(req, res, threadId))) return;

    const postAuthor = await User.findOne({ id: req.user.id }).lean();
    // Topic Closed (2026-12-25): a closed topic takes no new replies,
    // enforced server-side (was UI-only). Staff/admin may still reply.
    const targetThread = await ForumThread.findOne({ id: threadId }).lean();
    if (!targetThread) return res.status(404).json({ error: 'Thread not found' });
    if (targetThread.isLocked && !(postAuthor && MODERATOR_ROLES.includes(postAuthor.role))) {
      return res.status(403).json({ error: 'topic-closed', message: 'This topic is closed. New replies are disabled.' });
    }
    // Restricted mode: a restricted user cannot post forum content.
    if (isRestricted(postAuthor)) {
      return res.status(403).json({ error: 'restricted' });
    }

    // Shared word-filter enforcement (same function as shouts): block ->
    // 400 {error:'blocked-word', word}; flag -> status 'pending' + mod
    // queue, hidden until approved.
    let pendingHold = null;
    const hit = await enforceText(String(content));
    if (hit) {
      await applyStrike(req.user.id, {
        reason: `Word filter (${hit.action}): "${hit.word}" in forum post`,
        by: { id: 'system', name: 'System' },
      });
      if (hit.action === 'block') {
        return res.status(400).json({ error: 'blocked-word', word: hit.word });
      }
      pendingHold = { word: hit.word };
    }
    await checkKeywordAlerts(String(content), { userId: req.user.id, source: 'forum post' });
    // Spam detection: exact repost within 60 s -> 409; same text within
    // 10 min or >10 posts/min -> held for review; >20/min -> 429.
    const spam = await checkSpam(
      () => ForumPost.find({ authorId: req.user.id, timestamp: { $gte: Date.now() - 10 * 60 * 1000 } }).sort({ timestamp: -1 }).limit(25).lean(),
      String(content)
    );
    if (spam.rate > 20) {
      return res.status(429).json({ error: 'Too many posts. Please wait a minute.' });
    }
    if (spam.duplicate60) {
      return res.status(409).json({ error: 'duplicate' });
    }
    if (spam.duplicate10 || spam.rate > 10) {
      pendingHold = pendingHold || { word: '', spam: true };
    }

    const authorUser = postAuthor;
    const newPost = {
      id: 'P' + Date.now(),
      threadId,
      authorId: req.user.id,
      authorName: authorUser?.name || authorUser?.username || author.username || author.name || 'Anonymous',
      authorAvatar: authorUser?.avatar || author.avatar || 'https://picsum.photos/seed/anon/200',
      content: String(content).trim(),
      timestamp: Date.now(),
      reactions: {},
      userReactions: {},
      likedBy: [],
      postType: postType || 'text',
      isHidden: isHidden === true,
      overNum: overNum || null,
      status: pendingHold ? 'pending' : 'live',
    };

    await ForumPost.findOneAndUpdate({ id: newPost.id }, { $set: newPost }, { upsert: true, new: true });

    if (pendingHold) {
      await queueModItem('spam-flag', newPost.id, `Forum post held for review (${pendingHold.spam ? 'spam detection' : `flagged word "${pendingHold.word}"`})`, { authorId: req.user.id, word: pendingHold.word || '', source: 'forum post', threadId });
      return res.json({ ...newPost, held: true });
    }

    // Follow-topic hook: notify hashtag followers of this post.
    for (const tag of extractHashtags(content)) {
      notifyTopicFollowers('hashtag', tag, { actorId: req.user.id, actorName: newPost.authorName, title: String(content).slice(0, 120), link: `/forum/thread/${threadId}` });
    }

    // Best-effort (see safeIncReplyCount): a failed counter update must
    // never turn this saved post into a 500. Same $inc + lastActivity /
    // lastPostAuthor as the branch's raw update, plus self-heal.
    await safeIncReplyCount(threadId, 1, { lastPostAuthor: newPost.authorName });

    // H-4: the +2 AP is capped at 20 posts per rolling 24 h — beyond
    // that the post is still created, but no AP is awarded.
    let apAwarded = false;
    try {
      const postsToday = await ForumPost.countDocuments({ authorId: req.user.id, timestamp: { $gte: dayAgo() } });
      if (postsToday < 20) {
        apAwarded = await safeAwardAp(req.user.id, 2, `post_${newPost.id}`);
      } else {
        await User.findOneAndUpdate({ id: req.user.id }, { $set: { lastClaimId: `post_${newPost.id}` } });
      }
    } catch (err) {
      console.error('[forum] AP cap check failed for user', req.user.id, err.message);
    }
    // AP delete-reversal (2026-12-11): record the grant on the post so a
    // later delete can reverse exactly what was paid (2 only when the
    // award actually landed; capped/held posts keep apAwarded 0).
    if (apAwarded) {
      await ForumPost.findOneAndUpdate({ id: newPost.id }, { $set: { apAwarded: 2, xpAwarded: FORUM_POST_XP } });
    }

    res.json({ ...newPost, apAwarded, xpAwarded: apAwarded ? FORUM_POST_XP : 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/posts/:postId', authenticateToken, async (req, res) => {
  try {
    // H-1: only the post author or a moderator may rewrite a post.
    const existingPost = await ForumPost.findOne({ id: req.params.postId }).lean();
    if (!existingPost) return res.status(404).json({ error: 'Post not found' });
    if (!(await requireStaffForThread(req, res, existingPost.threadId))) return;
    if (existingPost.authorId !== req.user.id && !(await isModerator(req.user.id))) {
      return res.status(403).json({ error: 'Only the post author or a moderator can edit this post.' });
    }
    // Mass-assignment fix: the old code spread `...rest` of the body into
    // $set, so a caller could overwrite authorId, isSystemPost, reactions,
    // etc. Only the post content may be edited here; editor identity comes
    // from the token, not the body.
    const { isMainPost, content } = req.body;
    if (content === undefined) return res.status(400).json({ error: 'Post content is required' });
    const now = Date.now();

    // FIX (auto-moderation): edits were NEVER filtered — editing a clean
    // post into a blocked one went live. Same shared enforcement as
    // creates: block -> 400 {error:'blocked-word', word}; flag -> the
    // post is held pending + queued.
    let pendingHold = null;
    if (typeof content === 'string' && content.trim() && content !== existingPost.content) {
      const editorUser = await User.findOne({ id: req.user.id }).lean();
      if (isRestricted(editorUser)) {
        return res.status(403).json({ error: 'restricted' });
      }
      const hit = await enforceText(String(content));
      if (hit) {
        await applyStrike(req.user.id, {
          reason: `Word filter (${hit.action}): "${hit.word}" in forum post edit`,
          by: { id: 'system', name: 'System' },
        });
        if (hit.action === 'block') {
          return res.status(400).json({ error: 'blocked-word', word: hit.word });
        }
        pendingHold = { word: hit.word };
      }
      await checkKeywordAlerts(String(content), { userId: req.user.id, source: 'forum post edit' });
    }

    const editor = await User.findOne({ id: req.user.id }).lean();
    const editedBy = editor?.name || editor?.username || req.body.editedBy;
    const editedByAvatar = editor?.avatar || req.body.editedByAvatar;

    // Update the post itself
    await ForumPost.findOneAndUpdate(
      { id: req.params.postId },
      { $set: { content, editedBy, editedByAvatar, editedAt: now, updated_at: now, ...(pendingHold ? { status: 'pending' } : {}) } }
    );

    if (pendingHold) {
      await queueModItem('spam-flag', req.params.postId, `Forum post edit held for review (flagged word "${pendingHold.word}")`, { authorId: req.user.id, word: pendingHold.word, source: 'forum post edit' });
      return res.json({ success: true, status: 'pending', held: true });
    }

    // If editing the MAIN (first) post, auto-create a system edit-log post
    if (isMainPost && editedBy) {
      const post = await ForumPost.findOne({ id: req.params.postId }).lean();
      if (post && post.threadId) {
        const editedDate = new Date(now);
        const formattedTime = editedDate.toLocaleString('en-US', {
          hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
          weekday: 'short', day: '2-digit', month: 'short', year: '2-digit'
        });

        const systemPost = {
          id: 'SYS_EDIT_' + now,
          threadId: post.threadId,
          authorId: 'friendsbd_system',
          authorName: 'FriendsBDTeam',
          authorAvatar: '',
          content: `__EDIT_LOG__:${editedBy}:${editedByAvatar || ''}:${now}`,
          timestamp: now,
          isSystemPost: true,
          systemAction: 'TOPIC_EDITED',
          reactions: {},
          userReactions: {},
          likedBy: []
        };

        await ForumPost.findOneAndUpdate(
          { id: systemPost.id },
          { $set: systemPost },
          { upsert: true, new: true }
        );

        // Update thread lastActivity without incrementing replyCount
        await ForumThread.findOneAndUpdate(
          { id: post.threadId },
          { $set: { lastActivity: now } }
        );
      }
    }

    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── TOPIC POST HIDE ──────────────────────────────────
// Hide/unhide one topic post without deleting it. Only the post
// author or DB staff/admin may toggle; GET /posts strips the content
// for every other viewer while topicHidden is true.
router.post('/posts/:postId/hide', authenticateToken, async (req, res) => {
  try {
    const post = await ForumPost.findOne({ id: req.params.postId }).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (!(await requireStaffForThread(req, res, post.threadId))) return;
    if (post.isSystemPost || post.is_deleted) {
      return res.status(400).json({ error: 'This post cannot be hidden.' });
    }
    if (post.authorId !== req.user.id && !(await isStaffDb(req.user.id))) {
      return res.status(403).json({ error: 'Only the post author, staff, or admin can hide this post.' });
    }
    const hidden = req.body?.hidden === true;
    await ForumPost.findOneAndUpdate(
      { id: post.id },
      { $set: { topicHidden: hidden, hiddenBy: hidden ? req.user.id : '', hiddenAt: hidden ? Date.now() : 0 } }
    );
    res.json({ success: true, topicHidden: hidden });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/posts/:postId', authenticateToken, async (req, res) => {
  try {
    // H-1: only the post author, an admin, or a moderator with the Power
    // Checklist `forum.post.delete` tick may delete a post.
    const post = await ForumPost.findOne({ id: req.params.postId }).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (!(await requireStaffForThread(req, res, post.threadId))) return;
    if (post.authorId !== req.user.id && !(await hasModPermission(req.user.id, 'forum.post.delete'))) {
      return res.status(403).json({ error: 'Only the post author, an admin, or a moderator with reply-delete power can delete this post.' });
    }
    // Idempotency: a soft-deleted post is already gone — a second delete
    // must not deduct AP again or decrement replyCount again.
    if (post.is_deleted) return res.json({ success: true, alreadyDeleted: true, apDeducted: 0, xpDeducted: 0 });
    // AP delete-reversal (2026-12-11): deduct the exact AP this post
    // earned (apAwarded, stamped at creation only when the award actually
    // landed). Pre-change posts have apAwarded 0 and deduct nothing.
    // The apReversed claim is atomic: a concurrent second delete matches
    // nothing and reverses nothing.
    let apDeducted = 0;
    if ((post.apAwarded || 0) > 0 && !post.apReversed) {
      const claimed = await ForumPost.findOneAndUpdate(
        { id: post.id, apReversed: { $ne: true } },
        { $set: { apReversed: true } },
        { new: true }
      );
      if (claimed) {
        const r = await reverseAp({ userId: post.authorId, amount: post.apAwarded, actionType: 'FORUM_POST_DELETED', sourceId: post.id });
        if (r.reversed) apDeducted = post.apAwarded;
      }
    }
    // XP delete-reversal (2026-12-13): deduct the exact +1 XP this post
    // earned, same recorded-grant + atomic-claim pattern as AP above.
    // (Deleting the OP post alone does not reverse the thread's XP —
    // that grant lives on the thread and reverses on thread delete,
    // exactly like the thread's +15 AP.)
    let xpDeducted = 0;
    if ((post.xpAwarded || 0) > 0 && !post.xpReversed) {
      const claimed = await ForumPost.findOneAndUpdate(
        { id: post.id, xpReversed: { $ne: true } },
        { $set: { xpReversed: true } },
        { new: true }
      );
      if (claimed) {
        const r = await reverseXp({ userId: post.authorId, amount: post.xpAwarded });
        if (r.reversed) xpDeducted = post.xpAwarded;
      }
    }
    await ForumPost.findOneAndUpdate({ id: req.params.postId }, { $set: { is_deleted: true } });
    // Best-effort (see safeIncReplyCount): the post is already deleted;
    // a failed counter update must not turn the delete into a 500.
    // safeIncReplyCount clamps replyCount at 0 (deleting the OP post used
    // to drive it to -1).
    await safeIncReplyCount(post.threadId, -1);
    res.json({ success: true, apDeducted, xpDeducted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── REACTIONS ──────────────────────────────────────

router.post('/posts/:postId/reactions', authenticateToken, async (req, res) => {
  try {
    // The reacting user is the token holder; a client-supplied userId is ignored.
    const { emoji } = req.body;
    const userId = req.user.id;
    if (!emoji) return res.status(400).json({ error: 'emoji is required' });
    const post = await ForumPost.findOne({ id: req.params.postId }).lean();
    if (!post) return res.status(404).json({ error: 'Post not found' });
    if (!(await requireStaffForThread(req, res, post.threadId))) return;
    const reactionThread = await ForumThread.findOne({ id: post.threadId }).lean();
    if (reactionThread?.repliesHidden && !(await canSeeHiddenReplies(req, reactionThread))) {
      const mainPost = await ForumPost.findOne({ threadId: post.threadId, isSystemPost: { $ne: true } }).sort({ timestamp: 1 }).lean();
      if (!mainPost || mainPost.id !== post.id) {
        return res.status(403).json({ error: 'Replies are hidden in this topic.' });
      }
    }

    const userReactions = post.userReactions instanceof Map
      ? Object.fromEntries(post.userReactions)
      : (post.userReactions || {});
    const reactions = post.reactions instanceof Map
      ? Object.fromEntries(post.reactions)
      : (post.reactions || {});

    const prevEmoji = userReactions[userId];

    if (prevEmoji === emoji) {
      // Toggle off
      delete userReactions[userId];
      reactions[emoji] = Math.max((reactions[emoji] || 1) - 1, 0);
      if (reactions[emoji] === 0) delete reactions[emoji];
    } else {
      // Remove old if exists
      if (prevEmoji) {
        reactions[prevEmoji] = Math.max((reactions[prevEmoji] || 1) - 1, 0);
        if (reactions[prevEmoji] === 0) delete reactions[prevEmoji];
      }
      // Add new
      userReactions[userId] = emoji;
      reactions[emoji] = (reactions[emoji] || 0) + 1;
    }

    await ForumPost.findOneAndUpdate(
      { id: req.params.postId },
      { $set: { reactions, userReactions } }
    );

    res.json({ reactions, userReactions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── STATS ──────────────────────────────────────────

router.get('/stats', async (req, res) => {
  try {
    const threads = await ForumThread.find({ id: { $ne: STAFF_THREAD_ID } }).lean();
    const posts = await ForumPost.find({ is_deleted: { $ne: true }, threadId: { $ne: STAFF_THREAD_ID } }).lean();
    const userCount = await User.countDocuments();

    const oneWeekAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
    const recentPosts = posts.filter(p => p.timestamp > oneWeekAgo && p.authorName !== 'Anonymous');

    let weeklyTopPoster = 'No activity', weeklyTopPosts = 0;
    if (recentPosts.length > 0) {
      const counts = recentPosts.reduce((acc, p) => {
        acc[p.authorName] = (acc[p.authorName] || 0) + 1;
        return acc;
      }, {});
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (top) { weeklyTopPoster = `${top[0]} (${top[1]} posts)`; weeklyTopPosts = top[1]; }
    }

    const sortedThreads = [...threads].sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
    const lastPostThread = sortedThreads[0] || null;
    const randomTopic = threads.length > 0 ? threads[Math.floor(Math.random() * threads.length)] : null;

    res.json({
      weeklyTopPoster,
      lastPost: lastPostThread ? `In: "${lastPostThread.title}"` : 'None',
      lastPostThreadId: lastPostThread ? lastPostThread.id : null,
      randomTopic: randomTopic ? randomTopic.title : 'None',
      randomTopicId: randomTopic ? randomTopic.id : null,
      totalUsers: userCount,
      totalThreads: threads.length,
      totalPosts: posts.length,
      totalPostsDisplay: threads.length + posts.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.STAFF_THREAD_ID = STAFF_THREAD_ID;
module.exports.STAFF_ROLES = STAFF_ROLES;
module.exports.isStaffRole = isStaffRole;
