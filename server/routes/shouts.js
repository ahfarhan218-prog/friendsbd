const express = require('express');
const { recordXpEarned } = require('../utils/xp');
const router = express.Router();
const Shout = require('../models/Shout');
const User = require('../models/User');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { hasModTool } = require('../middleware/admin');
const { blockWhenClosed } = require('./siteConfig');
const { checkTextAgainstFilter, applyStrike, enforceText, queueModItem, checkSpam, isRestricted, checkKeywordAlerts } = require('../utils/moderation');
const { deductBalance } = require('../utils/economy');
const { isPremiumActive } = require('../utils/membership');
const { isOnlineNow, presenceState, socketOnlineIds } = require('../utils/presence');
const { effectiveTick, goldDiscountedPrice } = require('../utils/verifiedTick');
// AP delete-reversal (2026-12-11): deducts a recorded shout grant from
// ap + totalAp + todayAp when the shout is deleted.
const { ApTransaction } = require('../models/ApTransaction');
const { reverseAp } = require('../utils/apReversal');
const Notification = require('../models/Notification');
const {
  normalizeUserReactions, shouldNotify, sendNotification, resolveNames,
  reactionGrouped, replyReactionMessage, milestoneMessage, blockedUserIds,
  notifyForNewReplies,
} = require('../utils/shoutNotifications');
const { firePush } = require('../utils/pushSender');
const { resolvePaging } = require('../utils/shoutPaging');
// Magic Mystery Castle progress: live shout create/delete deltas count
// toward a revealed shout target (best-effort hooks, never throw).
const { recordMmcShoutCreated, recordMmcShoutDeleted } = require('../utils/magicMysteryCastle');
const { dhakaWeekKey } = require('../utils/periodKeys');
const { reorderReplyShoutContent } = require('../utils/shoutReplyOrder');
const { todayShouterMatch, todayShouterPipeline, shapeTodayShouters } = require('../utils/todayShouters');
// Chatgirl system shouts never enter Top Shout / Most Loved lists.
function isSystemShout(s) { return !!s && (s.isSystem === true || s.userId === 'bot_chatgirl' || /^(dcshout_|sysshout_)/.test(String(s.id || ''))); }

// Shout boost price (contract): 50 golden OR 100 AP per 6h block
// (AP spend, economy group C — ~1 day of active AP earning). Longer
// boosts pay per started 6h block, so a console call cannot buy 72h
// for the 6h price. Gold Tick 50% off applies to both currencies;
// there is no Elite discount on boosts (same as the golden path).
const SHOUT_BOOST_COST_GOLDEN = 50;
const SHOUT_BOOST_COST_AP = 100;

// Allow-list helper: only the named fields from `source` are kept.
function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// Fields a client may set on a shout. userId / user / username / avatar are
// server-derived from the token; userReactions is managed by PATCH /:id/react.
// FIX-13: `time` is NOT client-settable any more. It used to be a display
// string the client posted ("Just now") and the server stored verbatim, so
// every shout showed "Just now" in Admin forever. The authoritative time
// is `timestamp` (epoch ms, set server-side below); clients derive the
// label from it at render time (utils/formatTime.ts, and
// mongoService.listenShouts normalises it on every poll). Stored `time`
// values on old rows are ignored by every renderer.
// Delete orphaned reply-reaction notifications when a reply is removed
// by a later whole-shout re-POST (its id disappears from replies).
// Best-effort, never throws.
async function cleanupOrphanReplyReactions(shoutId, oldIds, newIds) {
  try {
    const deleted = [...oldIds].filter(id => id && !newIds.has(id));
    if (!deleted.length) return;
    const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^replyreact:${esc(shoutId)}:(${deleted.map(esc).join('|')}):`);
    await Notification.deleteMany({ id: re });
  } catch (err) {
    console.error('cleanupOrphanReplyReactions error:', err.message);
  }
}

const SHOUT_FIELDS = ['id', 'displayId', 'content', 'timestamp', 'replies', 'isPremium', 'isQuiz'];
// Privilege flags: only admins may pin/close a shout or set its pin expiry.
const SHOUT_ADMIN_FIELDS = ['isPinned', 'isClosed', 'pinExpiry'];

// H-4: shout creation limits — max content length, max 5 shouts per
// minute per user, and +2 points only for the first 50 shouts per
// rolling 24 h (creation itself is never blocked by the points cap).
const SHOUT_MAX_LENGTH = 2000;
const SHOUTS_PER_MINUTE = 5;
const SHOUT_POINTS_PER_DAY = 50;
const recentShouts = new Map(); // userId -> number[] (timestamps, last 60 s)
function allowShout(userId) {
  const now = Date.now();
  const times = (recentShouts.get(userId) || []).filter(t => now - t < 60 * 1000);
  if (times.length >= SHOUTS_PER_MINUTE) {
    recentShouts.set(userId, times);
    return false;
  }
  times.push(now);
  recentShouts.set(userId, times);
  return true;
}

// GET shouts. Default (no paging params): latest 50 array, exactly as
// before — Home/Highlights/Admin poll this. Paged mode
// (?paged=1&page=N[&filter=all|mine|pinned|quiz][&q=text], or
// ?paged=1&limit=&offset=): Shout History paging (2026-12-23) —
// page 1 = 50 shouts, every following page = 10, ALL older shouts
// reachable. Returns { shouts, total, page, limit, offset,
// totalPages, hasMore, counts } where total/counts use the SAME
// match (pending excluded, viewer's blocked authors excluded,
// search applied) so pager math never disagrees with the list.
// Order is stable newest-first with boosted shouts first, matching
// the legacy feed; id breaks timestamp ties across page boundaries.
router.get('/', optionalAuth, async (req, res) => {
  try {
    const now = Date.now();
    const paged = req.query.paged === '1' || req.query.page !== undefined
      || req.query.limit !== undefined || req.query.offset !== undefined;
    if (!paged) {
      const shouts = await Shout.find({ status: { $ne: 'pending' } }).sort({ timestamp: -1 }).limit(100).lean();
      let list = shouts;
      if (req.user) {
        const hidden = await blockedUserIds(req.user.id);
        if (hidden.size) list = list.filter(s => !hidden.has(s.userId));
      }
      list = list.sort((a, b) => {
        const ab = a.boostUntil && a.boostUntil > now ? 1 : 0;
        const bb = b.boostUntil && b.boostUntil > now ? 1 : 0;
        if (ab !== bb) return bb - ab;
        return (b.timestamp || 0) - (a.timestamp || 0);
      }).slice(0, 50);
      return res.json(await enrichShoutElite(list));
    }

    const hidden = req.user ? await blockedUserIds(req.user.id) : new Set();
    const base = { status: { $ne: 'pending' } };
    if (hidden.size) base.userId = { $nin: [...hidden] };
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      base.$or = [{ content: rx }, { user: rx }, { username: rx }];
    }
    const filter = ['mine', 'pinned', 'quiz'].includes(req.query.filter) ? req.query.filter : 'all';
    const match = { ...base };
    if (filter === 'mine') match.userId = req.user ? req.user.id : '__no_such_user__';
    if (filter === 'pinned') match.isPinned = true;
    if (filter === 'quiz') match.isQuiz = true;

    const [total, counts] = await Promise.all([
      Shout.countDocuments(match),
      (async () => {
        const [all, mine, pinned, quiz] = await Promise.all([
          Shout.countDocuments(base),
          req.user ? Shout.countDocuments({ ...base, userId: req.user.id }) : Promise.resolve(0),
          Shout.countDocuments({ ...base, isPinned: true }),
          Shout.countDocuments({ ...base, isQuiz: true }),
        ]);
        return { all, mine, pinned, quiz };
      })(),
    ]);
    const paging = resolvePaging(
      { page: req.query.page, limit: req.query.limit, offset: req.query.offset }, total);
    const rows = await Shout.aggregate([
      { $match: match },
      { $addFields: { _boosted: { $cond: [{ $gt: ['$boostUntil', now] }, 1, 0] } } },
      { $sort: { _boosted: -1, timestamp: -1, id: -1 } },
      { $skip: paging.offset },
      { $limit: paging.limit },
      { $project: { _boosted: 0 } },
    ]);
    return res.json({
      shouts: await enrichShoutElite(rows),
      total, page: paging.page, limit: paging.limit, offset: paging.offset,
      totalPages: paging.totalPages, hasMore: paging.hasMore, counts,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Elite Member Tools (Phase 2: IDENTITY) ─────────────────────────────
// Live Elite status for shout + reply authors. The stored isPremium is
// only a snapshot from post time, so the feed re-checks it on read: the
// crown badge shows only while the author is STILL active Elite.
// One User lookup for every distinct author id in the page.
async function enrichShoutElite(shouts) {
  const ids = new Set();
  for (const s of shouts || []) {
    if (s && s.userId) ids.add(s.userId);
    for (const r of (s && s.replies) || []) if (r && r.userId) ids.add(r.userId);
  }
  // Animated name (nameColor): paired with LIVE Elite status, exactly
  // like isPremium — a stored nameColor on a lapsed/non-Elite author is
  // suppressed (''), and an anonymous shout never leaks its author's.
  const byId = new Map(); // userId -> { elite, nameColor, online }
  if (ids.size) {
    const authors = await User.find({ id: { $in: [...ids] } }).lean()
      .select('id username isBot ghostMode isOnline lastActiveTime lastInteractionAt isPremium premiumExpiry premiumUntil activeCosmetics verifiedBlueApplied verifiedBought');
    const socketIds = socketOnlineIds();
    const now = Date.now();
    for (const a of authors) {
      const elite = isPremiumActive(a);
      byId.set(a.id, {
        elite,
        nameColor: elite ? (a.activeCosmetics?.nameColor || '') : '',
        // Presence (2026-12-13): real online state per the shared rule
        // (bot always online, ghost never, socket or fresh heartbeat).
        online: isOnlineNow(a, socketIds, now),
        presence: presenceState(a, socketIds, now),
        tick: effectiveTick(a, now),
      });
    }
  }
  const isAnon = (s) => s.userId === 'anonymous' || s.isAnonymous === true;
  return (shouts || []).map(s => ({
    ...s,
    // Legacy reply shouts render content → @tag → Reply link too.
    content: reorderReplyShoutContent(s.content),
    // Anonymous shout's real author id never leaves the server.
    anonAuthorId: undefined,
    isPremium: isAnon(s) ? false : (byId.has(s.userId) ? byId.get(s.userId).elite : !!s.isPremium),
    nameColor: isAnon(s) ? '' : (byId.get(s.userId)?.nameColor || ''),
    // Anonymous shouts get null — no presence indicator may leak the
    // hidden author's online state. Unknown/deleted author = offline.
    authorOnline: isAnon(s) ? null : (byId.get(s.userId)?.online === true),
    authorPresence: isAnon(s) ? null : (byId.get(s.userId)?.presence || 'offline'),
    authorVerifiedTick: isAnon(s) ? null : (byId.get(s.userId)?.tick || null),
    replies: (s.replies || []).map(r => ({
      ...r,
      isPremium: byId.get(r.userId)?.elite === true,
      nameColor: r.userId === 'anonymous' ? '' : (byId.get(r.userId)?.nameColor || ''),
      authorOnline: r.userId === 'anonymous' ? null : (byId.get(r.userId)?.online === true),
      authorPresence: r.userId === 'anonymous' ? null : (byId.get(r.userId)?.presence || 'offline'),
      authorVerifiedTick: r.userId === 'anonymous' ? null : (byId.get(r.userId)?.tick || null),
    })),
  }));
}

// Socket shout:updated payloads get the same live enrichment as the
// feed, so a just-posted/pinned/replied shout shows the animated name
// immediately instead of only after the next poll. Best-effort: on an
// enrichment error the raw shout still goes out (nameColor blanked).
async function emitShoutUpdated(shout) {
  if (!global.__socketEmitter) return;
  let payload = shout;
  try {
    payload = (await enrichShoutElite([shout]))[0] || shout;
  } catch (err) {
    console.error('emitShoutUpdated enrich error:', err.message);
    payload = { ...shout, nameColor: '', authorOnline: null, authorPresence: null, authorVerifiedTick: null,
      replies: (shout.replies || []).map(r => ({ ...r, authorOnline: null, authorPresence: null, authorVerifiedTick: null })) };
  }
  global.__socketEmitter.emitToRoom('shouts', 'shout:updated', payload);
}

// GET /api/shouts/count — FIX-03: the ONE authoritative shout total.
// Counts live shouts only (pending/held shouts are not in the feed).
router.get('/count', async (req, res) => {
  try {
    const total = await Shout.countDocuments({ status: { $ne: 'pending' } });
    res.json({ total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/shouts/today-top — server-authoritative Today's Top
// Shouters. Counts ALL of today's (Asia/Dhaka) eligible member
// shouts in Mongo; the feed's latest-50 window must never decide
// this count (a member with 17 shouts showed 7 once 50+ shouts
// existed today). System/anonymous/pending excluded; viewer's
// blocked authors excluded, matching the feed they see.
router.get('/today-top', optionalAuth, async (req, res) => {
  try {
    const hidden = req.user ? await blockedUserIds(req.user.id) : new Set();
    const rows = await Shout.aggregate(todayShouterPipeline(Date.now(), [...hidden]));
    const ids = rows.map(r => r._id).filter(Boolean);
    const users = ids.length
      ? await User.find({ id: { $in: ids } }).lean()
          .select('id name username avatar isPremium premiumExpiry premiumUntil')
      : [];
    const byId = new Map(users.map(u => [u.id, u]));
    res.json(shapeTodayShouters(rows, byId, isPremiumActive));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/shouts/today-top/:userId/shouts — ALL of one member's
// eligible shouts today, newest first, so the click-through list
// length always equals the Top Shouter count.
router.get('/today-top/:userId/shouts', optionalAuth, async (req, res) => {
  try {
    const hidden = req.user ? await blockedUserIds(req.user.id) : new Set();
    if (hidden.has(req.params.userId)) return res.json({ count: 0, shouts: [] });
    const match = { ...todayShouterMatch(Date.now(), [...hidden]), userId: req.params.userId };
    const rows = await Shout.find(match).sort({ timestamp: -1 }).lean();
    res.json({ count: rows.length, shouts: await enrichShoutElite(rows) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST create/upsert shout
// This endpoint doubles as the general shout-update path: the client re-POSTs
// a whole shout to edit it, to append a reply, and (admins) to pin/close it.
// So identity rules differ for create vs update:
//  - New shout: author is the token holder; pin/close flags are forced off
//    for non-admins; +2 points are awarded (see M7 reset fix below).
//  - Existing shout, owner or admin: full allow-listed update; the stored
//    owner is kept (a re-POST can never steal ownership).
//  - Existing shout, anyone else (e.g. replying to someone's shout): only a
//    replies-only change is accepted — content, owner, pin/close flags and
//    timestamps must be identical to the stored shout, otherwise 403.
router.post('/', authenticateToken, blockWhenClosed, async (req, res) => {
  try {
    const body = req.body || {};
    // Stored order is content → @tag → Reply link, even if an older
    // client still posts the legacy tag/link-first format.
    if (typeof body.content === 'string') body.content = reorderReplyShoutContent(body.content);
    const existing = body.id ? await Shout.findOne({ id: body.id }).lean() : null;
    const author = await User.findOne({ id: req.user.id }).lean();
    // Reply ids present before this save — a reply is "new" (and may
    // notify) only if its id is not in this set AND it is actually
    // stored after the filter pass below.
    const preSaveReplyIds = new Set((existing?.replies || []).map(r => r && r.id).filter(Boolean));
    const isAdmin = !!author && author.role === 'admin';
    // Power Checklist `shout.pin`: a moderator with this tick may change
    // ONLY the pin/close fields of a shout (handled in the update branch
    // below). Content edits stay owner-or-admin.
    const canPin = isAdmin || (!!author && author.role === 'moderator' && Array.isArray(author.permissions) && author.permissions.includes('shout.pin'));
    // H-4: content-length limit applies to creates and edits alike.
    if (typeof body.content === 'string' && body.content.length > SHOUT_MAX_LENGTH) {
      return res.status(400).json({ error: `Shout content must be at most ${SHOUT_MAX_LENGTH} characters.` });
    }

    // Restricted mode: a restricted user cannot post or edit shouts.
    if (isRestricted(author)) {
      return res.status(403).json({ error: 'restricted' });
    }

    // Word filter + spam (site-features auto-moderation fix): ONE shared
    // enforcement function for content AND new reply contents. Block ->
    // 400 {error:'blocked-word', word}, nothing stored. Flag -> the shout
    // is stored with status 'pending' + a mod-queue entry, hidden from
    // the feed until a moderator approves it.
    // `pendingHold` is set when a flag hit (or spam duplicate) holds this
    // shout for review; `heldReplies` counts flagged replies dropped
    // from a re-POST (a flagged reply is never stored, and never hides
    // the parent shout).
    let pendingHold = null;
    let heldReplies = 0;
    async function runFilter(text, source) {
      if (typeof text !== 'string' || !text.trim()) return null;
      const hit = await enforceText(text);
      if (!hit) return null;
      await applyStrike(req.user.id, {
        reason: `Word filter (${hit.action}): "${hit.word}" in shout${source ? ` (${source})` : ''}`,
        by: { id: 'system', name: 'System' },
      });
      if (hit.action === 'block') return { blocked: true, word: hit.word };
      pendingHold = pendingHold || { word: hit.word, action: 'flag', source: source || 'shout' };
      return { flagged: true, word: hit.word };
    }

    const isOwnerOfExisting = !!existing && existing.userId === req.user.id;
    const contentChanged = !existing || (typeof body.content === 'string' && body.content !== reorderReplyShoutContent(existing.content));
    if (typeof body.content === 'string' && body.content.trim() && contentChanged && (!existing || isOwnerOfExisting || isAdmin)) {
      const result = await runFilter(body.content, 'shout');
      if (result && result.blocked) {
        return res.status(400).json({ error: 'blocked-word', word: result.word });
      }
      // Keyword alerts fire on the text regardless of the filter outcome.
      await checkKeywordAlerts(body.content, { userId: req.user.id, source: 'shout' });
    }
    // FIX (auto-moderation): replies were NEVER checked — a blocked word
    // inside a reply went live. Any reply that is new (or whose content
    // changed) is checked too. A blocked reply rejects the whole re-POST;
    // a flagged reply is dropped from the update + queued for review.
    if (existing && Array.isArray(body.replies)) {
      const oldById = new Map((existing.replies || []).map(r => [r.id, r]));
      const checkedReplies = [];
      for (const r of body.replies) {
        const old = r && r.id ? oldById.get(r.id) : null;
        const isNewOrChanged = !old || (typeof r.content === 'string' && r.content !== old.content);
        if (!isNewOrChanged || typeof r.content !== 'string' || !r.content.trim()) {
          checkedReplies.push(r);
          continue;
        }
        const result = await runFilter(r.content, 'shout reply');
        if (result && result.blocked) {
          return res.status(400).json({ error: 'blocked-word', word: result.word });
        }
        if (result && result.flagged) {
          heldReplies += 1;
          await queueModItem('spam-flag', existing.id, `Flagged shout reply held for review (word "${result.word}")`, { authorId: req.user.id, word: result.word, source: 'shout reply', replyContent: String(r.content).slice(0, 500) });
          continue; // drop the flagged reply — never stored
        }
        checkedReplies.push(r);
      }
      body.replies = checkedReplies;
    }

    if (!existing) {
      // Spam detection (contract): exact repost within 60 s -> 409
      // {error:'duplicate'}; same text within 10 min or >10 posts/min
      // -> held for review; >20 posts/min -> 429.
      const spam = await checkSpam(
        () => Shout.find({ userId: req.user.id, timestamp: { $gte: Date.now() - 10 * 60 * 1000 } }).sort({ timestamp: -1 }).limit(25).lean(),
        body.content
      );
      if (spam.rate > 20) {
        return res.status(429).json({ error: 'Too many shouts. Please wait a minute.' });
      }
      if (spam.duplicate60) {
        return res.status(409).json({ error: 'duplicate' });
      }
      if (spam.duplicate10 || spam.rate > 10) {
        pendingHold = pendingHold || { word: '', action: 'flag', source: 'spam' };
      }
      if (!allowShout(req.user.id)) {
        return res.status(429).json({ error: 'Too many shouts. Please wait a minute.' });
      }
      const shout = {
        ...pick(body, SHOUT_FIELDS),
        id: body.id || ('sh_' + Date.now()),
        userId: req.user.id,
        user: author?.name || author?.username || body.user || body.username || 'Unknown',
        username: author?.username || author?.name || body.username || body.user || 'unknown',
        avatar: author?.avatar || body.avatar || '',
        isPremium: isPremiumActive(author),
        // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────
        // Elite shout style: the gold border + crown render ONLY when
        // the author is ACTIVE Elite at post time. A client-sent
        // eliteStyle flag from a non-Elite author is silently ignored
        // (never stored true) — the server decides, never the client.
        eliteStyle: body.eliteStyle === true && isPremiumActive(author),
        isPinned: false,
        isClosed: false,
        status: pendingHold ? 'pending' : 'live',
      };
      if (isAdmin) Object.assign(shout, pick(body, SHOUT_ADMIN_FIELDS));
      if (!shout.content) return res.status(400).json({ error: 'Shout content is required' });
      if (typeof shout.content !== 'string' || shout.content.length > SHOUT_MAX_LENGTH) {
        return res.status(400).json({ error: `Shout content must be at most ${SHOUT_MAX_LENGTH} characters.` });
      }
      if (!shout.timestamp) shout.timestamp = Date.now();

      await Shout.findOneAndUpdate(
        { id: shout.id },
        { $set: shout },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // A held shout goes to the mod queue instead of the feed.
      if (pendingHold) {
        await queueModItem('spam-flag', shout.id, `Shout held for review (${pendingHold.source === 'spam' ? 'spam detection' : `flagged word "${pendingHold.word}"`})`, { authorId: req.user.id, word: pendingHold.word || '', source: pendingHold.source || 'shout' });
        return res.json({ success: true, status: 'pending', held: true });
      }

      // +2 points, skipping the profile-picture system shout.
      // H-4: capped at 50 point-earning shouts per rolling 24 h.
      if (!shout.content?.includes('Updated their profile picture')) {
        const shoutsToday = await Shout.countDocuments({ userId: req.user.id, timestamp: { $gte: Date.now() - 24 * 60 * 60 * 1000 } });
        if (shoutsToday <= SHOUT_POINTS_PER_DAY) {
          const bd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
          const weekKey = dhakaWeekKey();
          const user = await User.findOne({ id: req.user.id }).lean();
          // M7 fix: when the reset date differs, the daily/weekly counters must
          // be ZEROED first — i.e. $set to the new increment — not $inc-ed on
          // top of last period's total (the old code $inc-ed in both branches).
          const update = { $inc: { points: 2 }, $set: {} };
          if (!user || user.lastDailyReset !== bd) {
            update.$set.lastDailyReset = bd;
            update.$set.dailyPoints = 2;
          } else {
            update.$inc.dailyPoints = 2;
          }
          if (!user || user.lastWeeklyReset !== weekKey) {
            update.$set.lastWeeklyReset = weekKey;
            update.$set.weeklyPoints = 2;
          } else {
            update.$inc.weeklyPoints = 2;
          }
          // Wallet audit E22: atomic filter on the credit itself — on a
          // same-day shout the update only applies while today's shout
          // points are still under the 50-shout cap (50 × 2 pts), so two
          // concurrent shouts past the cap cannot both credit.
          const shoutFilter = { id: req.user.id };
          if (user && user.lastDailyReset === bd) {
            shoutFilter.dailyPoints = { $lt: SHOUT_POINTS_PER_DAY * 2 };
          }
          const creditedShout = await User.findOneAndUpdate(shoutFilter, update);
          if (creditedShout) await recordXpEarned(req.user.id, 2);
        }
      }
      // Magic Mystery Castle: a live shout counts toward a revealed
      // shout target (system profile-picture shouts excluded).
      if (!shout.content?.includes('Updated their profile picture')) {
        await recordMmcShoutCreated(req.user.id, shout.id);
      }
      await emitShoutUpdated(shout);
      return res.json({ success: true });
    }

    // ── Update of an existing shout ──
    const isOwner = existing.userId === req.user.id;
    if (!isOwner && !isAdmin) {
      // Non-owner, non-admin: only appending/changing replies is allowed —
      // except a moderator with the `shout.pin` tick, who may change ONLY
      // the pin/close fields (content and every other protected field
      // still 403).
      const pinChanged = ['isPinned', 'isClosed', 'pinExpiry']
        .some(k => body[k] !== undefined && JSON.stringify(body[k]) !== JSON.stringify(existing[k]));
      // FIX (2026-12-06 live bug): `time` is NOT in this list any more.
      // It is a client-derived display label (FIX-13: the server never
      // stores it; the poller recomputes it from `timestamp` on every
      // poll), so it can never equal the stored value — every
      // non-owner/non-admin reply re-POST 403'd here and the optimistic
      // reply vanished at the next poll, reappearing only after a
      // refresh. Content/owner/timestamp still 403 exactly as before.
      const otherProtectedChanged = ['content', 'userId', 'user', 'username', 'avatar', 'displayId', 'timestamp', 'isPremium', 'isQuiz', 'eliteStyle']
        .some(k => body[k] !== undefined && JSON.stringify(body[k]) !== JSON.stringify(k === 'content' ? reorderReplyShoutContent(existing[k]) : existing[k]));
      if (otherProtectedChanged || (pinChanged && !canPin)) {
        return res.status(403).json({ error: 'Only the shout author or an admin can edit this shout.' });
      }
      if (pinChanged) {
        const shout = { ...pick(body, SHOUT_ADMIN_FIELDS), id: existing.id };
        await Shout.findOneAndUpdate({ id: existing.id }, { $set: shout }, { new: true });
        await emitShoutUpdated({ ...existing, ...shout });
        return res.json({ success: true });
      }
      const shout = { ...pick(body, ['replies']), id: existing.id };
      await Shout.findOneAndUpdate({ id: existing.id }, { $set: shout }, { new: true });
      // Reply notifications (non-owner replies-only path): only for
      // replies actually stored — blocked 400s return above and flagged
      // replies were dropped from body.replies, so they never notify.
      // Wrapped in the helper's own try/catch: never breaks the save.
      try {
        const savedIds = new Set((shout.replies || []).map(r => r && r.id).filter(Boolean));
        await cleanupOrphanReplyReactions(existing.id, preSaveReplyIds, savedIds);
        await notifyForNewReplies({
          shoutId: existing.id, ownerId: existing.userId,
          savedReplies: shout.replies || [], preSaveIds: preSaveReplyIds,
          senderId: req.user.id, senderUser: author,
        });
      } catch (err) { console.error('shout reply notify error:', err.message); }
      await emitShoutUpdated({ ...existing, ...shout });
      return res.json({ success: true, heldReplies: heldReplies || undefined });
    }

    const shout = {
      ...pick(body, SHOUT_FIELDS),
      id: existing.id,
      // Ownership never changes via re-POST.
      userId: existing.userId,
      user: existing.user,
      username: existing.username,
      avatar: existing.avatar,
      isPremium: existing.isPremium,
      // ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────
      // The owner may turn the Elite style on or off — but turning it
      // ON requires active Elite at edit time; a lapsed Elite (or a
      // forged flag) keeps the stored value. Non-owners cannot touch
      // it at all (it is in the protected list above).
      eliteStyle: body.eliteStyle === false
        ? false
        : (body.eliteStyle === true && isPremiumActive(author) ? true : (existing.eliteStyle || false)),
      // A flagged edit holds the whole shout for review.
      status: pendingHold ? 'pending' : (existing.status || 'live'),
    };
    if (isAdmin) Object.assign(shout, pick(body, SHOUT_ADMIN_FIELDS));
    else {
      shout.isPinned = existing.isPinned;
      shout.isClosed = existing.isClosed;
      shout.pinExpiry = existing.pinExpiry;
    }
    await Shout.findOneAndUpdate(
      { id: existing.id },
      { $set: shout },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (pendingHold) {
      await queueModItem('spam-flag', existing.id, `Shout edit held for review (flagged word "${pendingHold.word}")`, { authorId: req.user.id, word: pendingHold.word || '', source: 'shout edit' });
      return res.json({ success: true, status: 'pending', held: true });
    }
    // Reply notifications (owner full-update path) — same rules as the
    // non-owner path above. A held edit returns above, so it never notifies.
    try {
      const savedIds = new Set((shout.replies || []).map(r => r && r.id).filter(Boolean));
      await cleanupOrphanReplyReactions(existing.id, preSaveReplyIds, savedIds);
      await notifyForNewReplies({
        shoutId: existing.id, ownerId: existing.userId,
        savedReplies: shout.replies || [], preSaveIds: preSaveReplyIds,
        senderId: req.user.id, senderUser: author,
      });
    } catch (err) { console.error('shout reply notify error:', err.message); }
    await emitShoutUpdated(shout);
    res.json({ success: true, heldReplies: heldReplies || undefined });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/shouts/anonymous — max 1/day per user (409 if used). The
// shout always goes to the moderation queue as status 'pending'; after
// admin approval it appears as author "Anonymous". The real author is
// stored in anonAuthorId and NEVER exposed to non-admins (the public
// feed only ever sees userId 'anonymous').
router.post('/anonymous', authenticateToken, blockWhenClosed, async (req, res) => {
  try {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Shout text is required' });
    }
    if (text.length > SHOUT_MAX_LENGTH) {
      return res.status(400).json({ error: `Shout content must be at most ${SHOUT_MAX_LENGTH} characters.` });
    }
    const author = await User.findOne({ id: req.user.id }).lean();
    if (isRestricted(author)) {
      return res.status(403).json({ error: 'restricted' });
    }
    // Word filter still applies to anonymous shouts.
    const hit = await enforceText(text);
    if (hit) {
      await applyStrike(req.user.id, {
        reason: `Word filter (${hit.action}): "${hit.word}" in anonymous shout`,
        by: { id: 'system', name: 'System' },
      });
      if (hit.action === 'block') {
        return res.status(400).json({ error: 'blocked-word', word: hit.word });
      }
    }
    // 1/day guard (Asia/Dhaka day), claimed atomically so two parallel
    // requests cannot both pass.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    const claimed = await User.findOneAndUpdate(
      { id: req.user.id, $or: [{ anonShoutDay: { $ne: today } }, { anonShoutDay: { $exists: false } }] },
      { $set: { anonShoutDay: today, lastAnonShoutAt: Date.now() } }
    ).lean();
    if (!claimed) {
      return res.status(409).json({ error: 'You have already posted an anonymous shout today.' });
    }
    const shout = {
      id: `sh_anon_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId: 'anonymous',
      user: 'Anonymous',
      username: 'anonymous',
      avatar: '',
      content: text.trim(),
      timestamp: Date.now(),
      userReactions: {},
      replies: [],
      isPremium: false,
      isPinned: false,
      isClosed: false,
      status: 'pending',
      anonAuthorId: req.user.id,
    };
    await Shout.findOneAndUpdate(
      { id: shout.id },
      { $set: shout },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    await queueModItem('anon-shout', shout.id, `Anonymous shout awaiting approval: "${text.trim().slice(0, 120)}"`, { authorId: req.user.id, source: 'anonymous shout' });
    await checkKeywordAlerts(text, { userId: req.user.id, source: 'anonymous shout' });
    res.json({ success: true, shoutId: shout.id, status: 'pending' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/shouts/:id/boost — 50 golden or 100 AP per 6h block
// (default 6h). Sets boostUntil; the feed sorts boosted-first while
// boostUntil is in the future. Only the shout author (or an admin)
// may boost it. payWith is allow-listed to 'goldenCoins' / 'ap'
// (omitted = goldenCoins, pre-AP behaviour); any other currency is
// rejected and a client-sent price is never read.
router.post('/:id/boost', authenticateToken, async (req, res) => {
  try {
    const payWith = req.body?.payWith;
    if (payWith !== undefined && payWith !== 'goldenCoins' && payWith !== 'ap') {
      return res.status(400).json({ error: 'Invalid payment currency for a shout boost.' });
    }
    const field = payWith === 'ap' ? 'ap' : 'goldenCoins';
    const hours = Math.min(Math.max(Number(req.body?.hours) || 6, 1), 72);
    const blocks = Math.ceil(hours / 6);
    const shout = await Shout.findOne({ id: req.params.id }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found' });
    const me = await User.findOne({ id: req.user.id }).lean();
    const isAdmin = !!me && me.role === 'admin';
    if (shout.userId !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Only the shout author can boost it.' });
    }
    const listCost = (field === 'ap' ? SHOUT_BOOST_COST_AP : SHOUT_BOOST_COST_GOLDEN) * blocks;
    const boostCost = goldDiscountedPrice(listCost, me);
    // Atomic guarded debit (AP mirrors to balance_ap inside
    // deductBalance; wallet + AP history rows are written there too).
    const paid = await deductBalance(req.user.id, field, boostCost, `Shout boost ${shout.id} (${hours}h)`, { apActionType: 'SHOUT_BOOST', sourceId: shout.id });
    if (!paid) {
      const label = field === 'ap' ? 'AP' : 'golden coins';
      const have = Math.round((Number(me?.[field]) || 0) * 100) / 100;
      return res.status(400).json({ error: `Not enough ${label} for a shout boost (${boostCost} ${label} needed, you have ${have} ${label}).` });
    }
    const boostUntil = Date.now() + hours * 3600 * 1000;
    await Shout.findOneAndUpdate(
      { id: shout.id },
      { $set: { boostUntil, boostedBy: req.user.id } }
    );
    res.json({
      success: true,
      boostUntil,
      hours,
      payWith: field,
      paid: boostCost,
      chargedCost: boostCost,
      listCost,
      balance: paid[field],
      discountApplied: boostCost !== listCost,
      goldenCoins: paid.goldenCoins,
      ap: paid.ap,
      balance_ap: paid.balance_ap,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE shout — H-1: only the shout author, an admin, or a moderator
// with the Power Checklist `shout.delete` tick may delete it.
// P3 (Moderator Tools): a moderator holding the `shout-moderation` tool
// key may delete too — same action, same audit trail as the power.
router.delete('/:shoutId', authenticateToken, async (req, res) => {
  try {
    const shout = await Shout.findOne({ id: req.params.shoutId }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found' });
    const author = await User.findOne({ id: req.user.id }).lean();
    const isAdmin = !!author && author.role === 'admin';
    const hasDeletePower = !!author && author.role === 'moderator' && Array.isArray(author.permissions) && author.permissions.includes('shout.delete');
    const hasShoutTool = hasModTool(author, 'shout-moderation');
    const canDelete = isAdmin || hasDeletePower || hasShoutTool;
    if (shout.userId !== req.user.id && !canDelete) {
      return res.status(403).json({ error: 'Only the shout author, an admin, or a moderator with delete power can delete this shout.' });
    }
    // AP delete-reversal (2026-12-11): deduct the exact AP this shout
    // earned (0.3) from the AUTHOR — never from the deleter. The grant
    // record is the SHOUT_POSTED ApTransaction row carrying this shout's
    // id as sourceId (stamped by the client on grant, since shout grants
    // are client-side via /api/ap/adjust). No row = no grant recorded
    // (pre-change shout, held shout, or a grant that never landed) → the
    // delete deducts nothing, it never guesses. Anonymous shouts reverse
    // from the real author (anonAuthorId), not the 'anonymous' placeholder.
    // The apReversed claim is atomic, and reverseAp refuses a second
    // reversal row for the same shout, so a double delete deducts once.
    // (A second delete 404s above anyway — the shout is hard-deleted.)
    // The old client-side SHOUT_DELETED calls in Home/ShoutHistory were
    // removed with this change: the server is now the only deductor, so
    // the grant can never be deducted twice (once by client, once here).
    let apDeducted = 0;
    const grantAuthorId = shout.userId === 'anonymous' ? shout.anonAuthorId : shout.userId;
    if (grantAuthorId && !shout.apReversed) {
      const grant = await ApTransaction.findOne({
        user_id: grantAuthorId, action_type: 'SHOUT_POSTED', sourceId: shout.id,
      }).lean();
      const grantAmount = Number(grant?.amount_delta);
      if (grant && Number.isFinite(grantAmount) && grantAmount > 0) {
        const claimed = await Shout.findOneAndUpdate(
          { id: shout.id, apReversed: { $ne: true } },
          { $set: { apReversed: true } },
          { new: true }
        );
        if (claimed) {
          const r = await reverseAp({ userId: grantAuthorId, amount: grantAmount, actionType: 'SHOUT_DELETED', sourceId: shout.id });
          if (r.reversed) apDeducted = grantAmount;
        }
      }
    }
    await Shout.findOneAndDelete({ id: req.params.shoutId });
    // Magic Mystery Castle: deleting a counted shout subtracts 1 from
    // the AUTHOR's shout progress (hook no-ops for uncounted shouts).
    if (grantAuthorId) await recordMmcShoutDeleted(grantAuthorId, shout.id);
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('shouts', 'shout:deleted', req.params.shoutId);
    }
    res.json({ success: true, apDeducted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH reaction — the reacting user is the token holder.
// New writes store {reaction, at}; legacy string values are read via
// the normalizer (never rewritten). After the save, the shout owner
// gets ONE grouped REACTION notification per shout (id react:<shoutId>),
// recomputed from all current reactors; toggle-off with zero reactors
// left deletes it. 9 -> 10, 49 -> 50 and 99 -> 100 reactions each fire
// a once-only milestone (in-app + browser push, see below).
router.patch('/:id/react', authenticateToken, async (req, res) => {
  try {
    const { reaction } = req.body;
    const userId = req.user.id;
    if (!reaction) return res.status(400).json({ error: 'reaction required' });

    const shout = await Shout.findOne({ id: req.params.id }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found' });

    // Work with plain object (Mixed type). `raw` keeps legacy string
    // entries untouched in the DB (never rewrite legacy rows); only
    // the reacting user's entry is written, as {reaction, at}.
    const raw = { ...(shout.userReactions || {}) };
    const normalized = normalizeUserReactions(raw, shout.timestamp);
    const beforeCount = Object.keys(normalized).length;
    const wasSame = normalized[userId] && normalized[userId].reaction === reaction;
    const userReactions = { ...raw };
    if (wasSame) {
      delete userReactions[userId]; // toggle off same reaction
    } else {
      userReactions[userId] = { reaction, at: Date.now() };
    }
    const afterCount = Object.keys(userReactions).length;

    // Use findOneAndUpdate — save() does not work with _id:false schema
    await Shout.findOneAndUpdate(
      { id: req.params.id },
      { $set: { userReactions } }
    );

    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('shouts', 'shout:reacted', { id: req.params.id, userReactions });
    }

    // ── Reaction notifications (best-effort; never break the react) ──
    try {
      // Final normalized view (handles legacy strings + new objects).
      const finalNormalized = normalizeUserReactions(userReactions, shout.timestamp);
      const ownerId = shout.userId;
      const link = `/shouts?id=${req.params.id}`;
      if (!wasSame) {
        // Added or changed reaction.
        if (await shouldNotify({ ownerId, senderId: userId, shoutId: req.params.id, kind: 'reaction' })) {
          const resolved = await resolveNames(Object.keys(finalNormalized));
          const reactors = resolved.map(r => ({
            name: r.name,
            reaction: finalNormalized[r.userId] ? finalNormalized[r.userId].reaction : '',
          }));
          const me = await User.findOne({ id: userId }).lean();
          await sendNotification({
            id: `react:${req.params.id}`,
            userId: ownerId,
            senderId: userId,
            senderName: (me && (me.name || me.username)) || 'Someone',
            senderAvatar: (me && me.avatar) || '',
            type: 'REACTION',
            message: reactionGrouped(reactors),
            timestamp: Date.now(),
            link,
            shoutId: req.params.id,
          });
          // Browser push (fire-and-forget; the grouped text is the body).
          firePush(ownerId, 'shout-reaction', {
            title: reactionGrouped(reactors),
            body: String(shout.content || '').slice(0, 200),
            url: link,
            tag: `friendsbd:react:${req.params.id}`,
          });
        }
        // Milestones: exactly at 10 / 50 / 100 reactions (transition
        // 9 -> 10, 49 -> 50, 99 -> 100). One in-app notification + one
        // browser push per milestone, each once-only by its id.
        for (const milestone of [10, 50, 100]) {
          if (beforeCount === milestone - 1 && afterCount === milestone) {
            await sendNotification({
              id: `milestone:${req.params.id}:${milestone}`,
              userId: ownerId,
              senderId: 'system',
              senderName: 'FriendsBD',
              senderAvatar: '',
              type: 'SYSTEM',
              message: milestoneMessage(milestone),
              timestamp: Date.now(),
              link,
              shoutId: req.params.id,
            });
            firePush(ownerId, 'shout-milestone', {
              title: milestoneMessage(milestone),
              body: String(shout.content || '').slice(0, 200),
              url: link,
              tag: `friendsbd:milestone:${req.params.id}:${milestone}`,
            });
          }
        }
      } else if (afterCount === 0) {
        // Toggle-off left zero reactors: delete the grouped doc + toast.
        await Notification.findOneAndDelete({ id: `react:${req.params.id}` });
        if (global.__socketEmitter && typeof global.__socketEmitter.emitToUser === 'function') {
          try { global.__socketEmitter.emitToUser(ownerId, 'notification:removed', { id: `react:${req.params.id}` }); } catch (_) {}
        }
      } else {
        // Toggle-off with reactors remaining: refresh the grouped text
        // only if the doc already exists (never create one on toggle-off).
        const existingDoc = await Notification.findOne({ id: `react:${req.params.id}` }).lean();
        if (existingDoc) {
          const resolved = await resolveNames(Object.keys(finalNormalized));
          const reactors = resolved.map(r => ({
            name: r.name,
            reaction: finalNormalized[r.userId] ? finalNormalized[r.userId].reaction : '',
          }));
          await sendNotification({
            ...existingDoc,
            message: reactionGrouped(reactors),
            timestamp: Date.now(),
          });
        }
      }
    } catch (err) { console.error('shout reaction notify error:', err.message); }

    res.json({ success: true, userReactions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Shout notifications: who-reacted / reply reactions / mute / ─────
// ── top-reacted / leaderboard (2026-12-06) ──────────────────────────

// POST react to a reply — toggle, like the shout react handler.
// Notifies the REPLY owner only (self-skip applies when the reactor
// is the reply owner). Toggle-off sends nothing.
router.post('/:id/replies/:replyId/react', authenticateToken, async (req, res) => {
  try {
    const { reaction } = req.body || {};
    if (!reaction) return res.status(400).json({ error: 'reaction required' });
    const shout = await Shout.findOne({ id: req.params.id }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found' });
    const replies = [...(shout.replies || [])];
    const idx = replies.findIndex(r => r && r.id === req.params.replyId);
    if (idx === -1) return res.status(404).json({ error: 'Reply not found' });
    const reply = { ...replies[idx] };
    const reactions = { ...(reply.reactions || {}) };
    const wasSame = reactions[req.user.id] === reaction;
    if (wasSame) delete reactions[req.user.id];
    else reactions[req.user.id] = reaction;
    reply.reactions = reactions;
    replies[idx] = reply;
    await Shout.findOneAndUpdate({ id: req.params.id }, { $set: { replies } });
    if (global.__socketEmitter) {
      global.__socketEmitter.emitToRoom('shouts', 'shout:reply-reacted', { id: req.params.id, replyId: req.params.replyId, reactions });
    }
    if (!wasSame) {
      try {
        if (await shouldNotify({ ownerId: reply.userId, senderId: req.user.id, shoutId: req.params.id, kind: 'reaction' })) {
          const me = await User.findOne({ id: req.user.id }).lean();
          const senderName = (me && (me.name || me.username)) || 'Someone';
          await sendNotification({
            id: `replyreact:${req.params.id}:${req.params.replyId}:${req.user.id}`,
            userId: reply.userId,
            senderId: req.user.id,
            senderName,
            senderAvatar: (me && me.avatar) || '',
            type: 'REACTION',
            message: replyReactionMessage(senderName, reaction),
            timestamp: Date.now(),
            link: `/shouts?id=${req.params.id}`,
            shoutId: req.params.id,
          });
        }
      } catch (err) { console.error('reply reaction notify error:', err.message); }
    }
    res.json({ success: true, reactions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Per-shout mute (idea 6): POST adds, DELETE removes, GET lists mine.
router.post('/:id/mute', authenticateToken, async (req, res) => {
  try {
    const shout = await Shout.findOne({ id: req.params.id }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found' });
    await User.findOneAndUpdate({ id: req.user.id }, { $addToSet: { mutedShoutIds: req.params.id } });
    res.json({ success: true, muted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id/mute', authenticateToken, async (req, res) => {
  try {
    await User.findOneAndUpdate({ id: req.user.id }, { $pull: { mutedShoutIds: req.params.id } });
    res.json({ success: true, muted: false });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/muted/mine', authenticateToken, async (req, res) => {
  try {
    const me = await User.findOne({ id: req.user.id }).lean();
    res.json(me?.mutedShoutIds || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET top-reacted shout (idea 8): among live shouts, the one with the
// most reactions whose LATEST reaction `at` is within the period
// (day = 24h, week = 7d, default week). Tie -> latest shout timestamp.
router.get('/top-reacted', optionalAuth, async (req, res) => {
  try {
    const period = req.query.period === 'day' ? 'day' : 'week';
    const cutoff = Date.now() - (period === 'day' ? 24 * 3600 * 1000 : 7 * 24 * 3600 * 1000);
    const hidden = await blockedUserIds(req.user && req.user.id);
    const shouts = await Shout.find({ status: { $ne: 'pending' } }).sort({ timestamp: -1 }).limit(200).lean();
    let best = null;
    let bestCount = -1;
    for (const s of shouts) {
      if (hidden.has(s.userId) || isSystemShout(s)) continue;
      const normalized = normalizeUserReactions(s.userReactions, s.timestamp);
      const entries = Object.values(normalized);
      if (!entries.length) continue;
      const latestAt = Math.max(...entries.map(e => e.at || 0));
      if (latestAt < cutoff) continue;
      const count = entries.length;
      if (count > bestCount || (count === bestCount && (s.timestamp || 0) > (best?.timestamp || 0))) {
        best = s; bestCount = count;
      }
    }
    res.json({ shout: (await enrichShoutElite(best ? [best] : []))[0] || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET weekly reaction leaderboard (idea 13): top 10 users by reactions
// RECEIVED on their live shouts with reaction `at` within the period
// (default week; also accepts day). Real data only.
router.get('/leaderboard/reactions', optionalAuth, async (req, res) => {
  try {
    const period = req.query.period === 'day' ? 'day' : 'week';
    const cutoff = Date.now() - (period === 'day' ? 24 * 3600 * 1000 : 7 * 24 * 3600 * 1000);
    const hidden = await blockedUserIds(req.user && req.user.id);
    const shouts = await Shout.find({ status: { $ne: 'pending' } }).sort({ timestamp: -1 }).limit(500).lean();
    const totals = new Map(); // userId -> count
    for (const s of shouts) {
      if (hidden.has(s.userId) || isSystemShout(s)) continue;
      const normalized = normalizeUserReactions(s.userReactions, s.timestamp);
      const n = Object.values(normalized).filter(e => (e.at || 0) >= cutoff).length;
      if (n) totals.set(s.userId, (totals.get(s.userId) || 0) + n);
    }
    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const resolved = await resolveNames(ranked.map(([id]) => id));
    const byId = new Map(resolved.map(r => [r.userId, r]));
    res.json(ranked.map(([userId, reactions]) => {
      const r = byId.get(userId) || {};
      return { userId, name: r.name || 'Someone', username: r.username || undefined, avatar: r.avatar || undefined, isPremium: !!r.isPremium, nameColor: r.nameColor || '', reactions };
    }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});



// GET who reacted — [{userId, name, username, avatar, reaction, at}],
// latest reaction first. Users the requester blocked are excluded.
router.get('/:id/reactions', optionalAuth, async (req, res) => {
  try {
    const shout = await Shout.findOne({ id: req.params.id }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found' });
    const normalized = normalizeUserReactions(shout.userReactions, shout.timestamp);
    const hidden = await blockedUserIds(req.user && req.user.id);
    const resolved = await resolveNames(Object.keys(normalized));
    const list = resolved
      .filter(r => !hidden.has(r.userId))
      .map(r => ({
        userId: r.userId, name: r.name, username: r.username || undefined,
        avatar: r.avatar || undefined, isPremium: !!r.isPremium, nameColor: r.nameColor || '',
        reaction: normalized[r.userId].reaction, at: normalized[r.userId].at,
      }))
      .sort((a, b) => (b.at || 0) - (a.at || 0));
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
