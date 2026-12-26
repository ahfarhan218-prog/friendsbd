// Moderator Tools list (P1, 2026-12-09) — server-enforced visibility.
//
// GET /api/mod-tools returns ONLY the tools the caller is permitted to
// see AND that are implemented (see server/utils/modTools.js). Admins get
// every implemented tool; a moderator gets exactly the implemented tools
// whose key is in their `modToolPermissions` array; members get 403 here
// (requireAdminOrMod) and never reach the list at all.
//
// The response contains no locked/disabled entries, no total counts and
// no names of other tools — a moderator with 10 of 26 permissions learns
// nothing about the other 16. The client renders exactly this list and
// holds no copy of the registry.
//
// P2 (2026-12-09) adds the per-tool endpoints below. EVERY endpoint
// enforces its own tool key server-side via requireModTool() (admin
// bypass; moderator needs the key in modToolPermissions; member → 403) —
// the list endpoint is never the only check. Where an older Power
// Checklist key already governed the same action, it is passed as a
// legacy fallback so staff who hold the power keep working.
const express = require('express');
const router = express.Router();
const Shout = require('../models/Shout');
const { ForumThread, ForumPost } = require('../models/Forum');
const User = require('../models/User');
const { presenceState } = require('../utils/presence');
const AdminLog = require('../models/AdminLog');
const ModQueue = require('../models/ModQueue');
const RpChallenge = require('../models/RpChallenge');
const Quiz = require('../models/Quiz');
const QuizQuestionProposal = require('../models/QuizQuestionProposal');
const ModTask = require('../models/ModTask');
const { authenticateToken } = require('../middleware/auth');
const { requireAdmin, requireAdminOrMod, requireModTool, hasModTool, hasPermission, logAdminAction, notifyUser } = require('../middleware/admin');
const { isActiveModerator } = require('../utils/modTools');
const { queueModItem } = require('../utils/moderation');
const { visibleModToolsFor, MOD_TOOL_REGISTRY } = require('../utils/modTools');
const { computeLinkedAccounts, ipForRole } = require('../utils/fakeId');
const { REWARD_TYPES, validateReward, describeReward, grantTaskReward } = require('../utils/taskRewards');
const { checkStaffPinUnlock } = require('../utils/staffPin');

router.get('/', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    // requireAdminOrMod already loaded the fresh DB record into
    // req.adminUser, so a permission change takes effect on the next
    // fetch with no re-login.
    res.json({ tools: visibleModToolsFor(req.adminUser) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Content search (#21) ────────────────────────────────────────────────
// GET /api/mod-tools/content-search?q=&userId=&from=&to=&type=
// Staff-only search over shouts + forum threads + forum posts. The public
// /api/search endpoint has no user/date filters and a 10-row limit; this
// one is the moderation view (50 rows per collection, author ids and
// held/pending status included). At least one of q / userId is required.
function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.get('/content-search', authenticateToken, requireModTool('content-search'), async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const userId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    const type = typeof req.query.type === 'string' ? req.query.type : 'all';
    if (!['all', 'shouts', 'threads', 'posts'].includes(type)) {
      return res.status(400).json({ error: "type must be 'all', 'shouts', 'threads' or 'posts'." });
    }
    if (!q && !userId) {
      return res.status(400).json({ error: 'Give a keyword (q) or a user id (userId) to search.' });
    }
    const from = Number(req.query.from);
    const to = Number(req.query.to);
    const range = {};
    if (Number.isFinite(from)) range.$gte = from;
    if (Number.isFinite(to)) range.$lte = to;
    const hasRange = Object.keys(range).length > 0;
    const regex = q ? new RegExp(escapeRegex(q), 'i') : null;

    const out = { shouts: [], threads: [], posts: [] };
    // Serial User ID display: author rows carry the serial (#N) so the
    // client never prints the internal author id string.
    const serialMapFor = async (ids) => {
      const unique = [...new Set((ids || []).filter(Boolean))];
      if (!unique.length) return new Map();
      const users = await User.find({ id: { $in: unique } }).select('id userId').lean();
      return new Map(users.map(u => [u.id, u.userId]));
    };
    if (type === 'all' || type === 'shouts') {
      const filter = {};
      if (regex) filter.$or = [{ content: regex }, { username: regex }, { user: regex }];
      if (userId) filter.userId = userId;
      if (hasRange) filter.timestamp = range;
      const rows = await Shout.find(filter).sort({ timestamp: -1 }).limit(50).lean();
      const serials = await serialMapFor(rows.map(s => s.userId));
      out.shouts = rows.map((s) => ({ id: s.id, content: s.content, userId: s.userId, authorSerialUserId: serials.get(s.userId), username: s.username || s.user, avatar: s.avatar, timestamp: s.timestamp, status: s.status || 'live', isPinned: !!s.isPinned }));
    }
    if (type === 'all' || type === 'threads') {
      const filter = {};
      if (regex) filter.$or = [{ title: regex }, { content: regex }, { authorName: regex }];
      if (userId) filter.authorId = userId;
      if (hasRange) filter.createdAt = range;
      const rows = await ForumThread.find(filter).sort({ createdAt: -1 }).limit(50).lean();
      const serials = await serialMapFor(rows.map(t => t.authorId));
      out.threads = rows.map((t) => ({ id: t.id, title: t.title, content: t.content, authorId: t.authorId, authorSerialUserId: serials.get(t.authorId), authorName: t.authorName, createdAt: t.createdAt, categoryId: t.categoryId, status: t.status || 'live' }));
    }
    if (type === 'all' || type === 'posts') {
      const filter = { is_deleted: { $ne: true } };
      if (regex) filter.$or = [{ content: regex }, { authorName: regex }];
      if (userId) filter.authorId = userId;
      if (hasRange) filter.timestamp = range;
      const rows = await ForumPost.find(filter).sort({ timestamp: -1 }).limit(50).lean();
      const serials = await serialMapFor(rows.map(p => p.authorId));
      out.posts = rows.map((p) => ({ id: p.id, threadId: p.threadId, content: p.content, authorId: p.authorId, authorSerialUserId: serials.get(p.authorId), authorName: p.authorName, timestamp: p.timestamp, status: p.status || 'live' }));
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Online members (#13) ───────────────────────────────────────────────
// GET /api/mod-tools/online-members — who is online right now.
// Ghost members show real presence everywhere (2026-12-16 rule; only
// their visited page is hidden) and are flagged ghost:true here for
// staff. Online is <5m since interaction; Idle 5–30m stays listed
// for staff with presence:"idle" and isOnline:false.
router.get('/online-members', authenticateToken, requireModTool('online-members'), async (req, res) => {
  try {
    const now = Date.now();
    const socketIds = (global.__socketEmitter && typeof global.__socketEmitter.getOnlineUsers === 'function')
      ? global.__socketEmitter.getOnlineUsers()
      : [];
    const users = await User.find({
      $or: [
        { isOnline: true },
        { lastInteractionAt: { $gte: now - 30 * 60 * 1000 } },
        { lastActiveTime: { $gte: now - 30 * 60 * 1000 } },
        ...(socketIds.length ? [{ id: { $in: socketIds } }] : []),
      ],
    }).limit(200).lean();
    const seen = new Set();
    const out = [];
    for (const u of users) {
      if (!u || !u.id || seen.has(u.id)) continue;
      seen.add(u.id);
      const ghost = u.ghostMode === true;
      const presence = presenceState(u, new Set(socketIds), now);
      const online = presence === 'online';
      if (presence === 'offline') continue;
      out.push({ id: u.id, name: u.name || u.username || '', username: u.username || '', avatar: u.avatar || '', role: u.role || 'user', isOnline: online, presence, ghost, lastActiveTime: u.lastActiveTime || null });
    }
    out.sort((a, b) => Number(a.ghost) - Number(b.ghost) || (b.lastActiveTime || 0) - (a.lastActiveTime || 0));
    res.json({ members: out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Warning system (#24) ───────────────────────────────────────────────
// GET /api/mod-tools/warnings — warnings sent, latest first. Warnings are
// written by POST /api/users/:userId/warn (widened in P2 to the
// `warning-system` tool) as a system notification to the user + an
// AdminLog row ('Warn User: <reason>'); this list reads those rows, so a
// warning is visible to staff after the fact. No strike, no ban.
router.get('/warnings', authenticateToken, requireModTool('warning-system', ['user.warn']), async (req, res) => {
  try {
    const rows = await AdminLog.find({ action: /^Warn User/ }).sort({ timestamp: -1 }).limit(100).lean();
    res.json({ warnings: rows.map((r) => ({ id: r.id, targetId: r.targetId, targetName: r.details || '', reason: (r.action || '').replace(/^Warn User:?\s*/, '') || r.details || '', byId: r.deletedBy, byName: r.deletedByName, timestamp: r.timestamp })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Banned list (#6, P1 destination-gap fix) ───────────────────────────
// GET /api/mod-tools/banned-list — banned + shout-banned users in one
// place. There is NO separate inbox-ban flag in the User model (stats.js
// treats isShadowBanned as the inbox-banned count too), so the list shows
// the two stored flags; the `inboxBanned` field mirrors isShadowBanned
// until a real inbox-ban flag exists.
router.get('/banned-list', authenticateToken, requireModTool('banned-list', ['user.ban']), async (req, res) => {
  try {
    const users = await User.find({ $or: [{ isBanned: true }, { isShadowBanned: true }] }).sort({ username: 1 }).limit(200).lean();
    res.json({ users: users.map((u) => ({ id: u.id, name: u.name || u.username || '', username: u.username || '', avatar: u.avatar || '', role: u.role || 'user', isBanned: !!u.isBanned, isShadowBanned: !!u.isShadowBanned, inboxBanned: !!u.isShadowBanned, strikes: u.strikes || 0 })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Bulk action (#23) ───────────────────────────────────────────────────
// POST /api/mod-tools/bulk-action { userIds[], action, reason } — ban /
// unban / shout-ban / shout-unban many users at once.
// Guard (decided from the existing ban powers): bulk ban is admin-only
// in the fake-ID build (POST /users/:id/bulk-ban, PR #105), BUT the
// Power Checklist already lets a moderator ban one user at a time
// (`user.ban`). A bulk action is many single bans, so a moderator may
// use it only when they hold BOTH the `bulk-action` tool AND the
// `user.ban` power (AND, not OR — requireModTool's OR fallback would let
// a `user.ban` holder bulk-ban without the tool grant). Admins pass.
// Staff accounts are never bulk-actioned (single-user flow instead) and
// are reported as skipped — same rule as the fake-ID bulk ban.
async function requireBulkAction(req, res, next) {
  try {
    const user = await User.findOne({ id: req.user.id }).lean();
    if (!user) return res.status(403).json({ error: 'This tool has not been assigned to you.' });
    const allowed = user.role === 'admin'
      || (isActiveModerator(user) && hasModTool(user, 'bulk-action') && hasPermission(user, 'user.ban'));
    if (allowed) {
      const pinCheck = checkStaffPinUnlock(req, user);
      if (!pinCheck.ok) return res.status(pinCheck.status).json({ error: pinCheck.error, code: pinCheck.code, lockUntil: pinCheck.lockUntil });
      req.adminUser = user;
      return next();
    }
    return res.status(403).json({ error: 'This tool has not been assigned to you.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post('/bulk-action', authenticateToken, requireBulkAction, async (req, res) => {
  try {
    const { userIds, action, reason } = req.body || {};
    if (!Array.isArray(userIds) || userIds.length === 0 || userIds.length > 50) {
      return res.status(400).json({ error: 'userIds must be an array of 1-50 user ids.' });
    }
    if (!['ban', 'unban', 'shadow-ban', 'unshadow-ban'].includes(action)) {
      return res.status(400).json({ error: "action must be 'ban', 'unban', 'shadow-ban' or 'unshadow-ban'." });
    }
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'reason is required.' });
    }
    const cleanReason = reason.trim();
    const actor = req.adminUser;
    const actorName = actor?.name || actor?.username || 'Admin';
    const results = [];
    for (const rawId of userIds) {
      const userId = String(rawId || '').trim();
      if (!userId) { results.push({ userId: rawId, ok: false, skipped: true, reason: 'Empty user id.' }); continue; }
      const target = await User.findOne({ id: userId }).lean();
      if (!target) { results.push({ userId, ok: false, skipped: true, reason: 'User not found.' }); continue; }
      if (target.role === 'admin' || target.role === 'moderator') {
        results.push({ userId, username: target.username || '', ok: false, skipped: true, reason: 'Staff accounts cannot be bulk-actioned — use the single-user ban flow.' });
        continue;
      }
      if (action === 'ban' && target.isBanned) { results.push({ userId, username: target.username || '', ok: false, skipped: true, reason: 'Already banned.' }); continue; }
      if (action === 'unban' && !target.isBanned) { results.push({ userId, username: target.username || '', ok: false, skipped: true, reason: 'Not banned.' }); continue; }
      if (action === 'shadow-ban' && target.isShadowBanned) { results.push({ userId, username: target.username || '', ok: false, skipped: true, reason: 'Already shout-banned.' }); continue; }
      if (action === 'unshadow-ban' && !target.isShadowBanned) { results.push({ userId, username: target.username || '', ok: false, skipped: true, reason: 'Not shout-banned.' }); continue; }
      if (action === 'ban') {
        await User.findOneAndUpdate({ id: userId }, { $set: { isBanned: true }, $inc: { tokenVersion: 1 } });
        await notifyUser(userId, `⛔ Your FriendsBD account has been banned. Reason: ${cleanReason}`);
        await logAdminAction({ byId: req.user.id, byName: actorName, action: 'Ban User (bulk)', targetId: userId, targetType: 'user', details: cleanReason });
      } else if (action === 'unban') {
        await User.findOneAndUpdate({ id: userId }, { $set: { isBanned: false } });
        await notifyUser(userId, '✅ Your FriendsBD account has been unbanned.');
        await logAdminAction({ byId: req.user.id, byName: actorName, action: 'Unban User (bulk)', targetId: userId, targetType: 'user', details: cleanReason });
      } else if (action === 'shadow-ban') {
        await User.findOneAndUpdate({ id: userId }, { $set: { isShadowBanned: true } });
        await notifyUser(userId, `⛔ Your shout privileges have been suspended. Reason: ${cleanReason}`);
        await logAdminAction({ byId: req.user.id, byName: actorName, action: 'Shout Ban User (bulk)', targetId: userId, targetType: 'user', details: cleanReason });
      } else {
        await User.findOneAndUpdate({ id: userId }, { $set: { isShadowBanned: false } });
        await notifyUser(userId, '✅ Your shout privileges have been restored.');
        await logAdminAction({ byId: req.user.id, byName: actorName, action: 'Shout Unban User (bulk)', targetId: userId, targetType: 'user', details: cleanReason });
      }
      results.push({ userId, username: target.username || '', ok: true });
    }
    res.json({ success: true, action, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Challenge disputes (#19) ───────────────────────────────────────────
// There was NO challenge-dispute flow: RpChallenge has no dispute field
// and nothing queues one (duel disputes are the only 'dispute' items in
// the mod queue). Minimal piece: a party to a challenge files a dispute
// (POST below), it lands in the mod queue as kind 'dispute' with
// meta.source 'challenge', and the review page settles it through the
// existing POST /api/mod-queue/dispute/:refId/action — whose dispute
// branch P2 extends for challenges (approve = force-complete + grant the
// +10 RP bonus to each party who submitted, reusing the complete flow;
// reject = dismiss, challenge unchanged).
router.get('/challenge-disputes', authenticateToken, requireModTool('challenge-dispute-review'), async (req, res) => {
  try {
    const filter = { kind: 'dispute', 'meta.source': 'challenge' };
    if (req.query.status) {
      if (!['pending', 'resolved', 'dismissed'].includes(req.query.status)) {
        return res.status(400).json({ error: 'Unknown status.' });
      }
      filter.status = req.query.status;
    }
    const items = await ModQueue.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ disputes: items });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/challenge-disputes', authenticateToken, async (req, res) => {
  try {
    const { challengeId, reason } = req.body || {};
    if (!challengeId || typeof challengeId !== 'string') {
      return res.status(400).json({ error: 'challengeId is required.' });
    }
    if (!reason || typeof reason !== 'string' || !reason.trim() || reason.trim().length < 3) {
      return res.status(400).json({ error: 'reason is required (min 3 characters).' });
    }
    const challenge = await RpChallenge.findOne({ id: challengeId }).lean();
    if (!challenge) return res.status(404).json({ error: 'Challenge not found.' });
    const isParty = req.user.id === challenge.challengerId || req.user.id === challenge.friendId;
    if (!isParty) return res.status(403).json({ error: 'Only the challenger or the friend can dispute this challenge.' });
    const existing = await ModQueue.findOne({ kind: 'dispute', refId: challengeId, status: 'pending', 'meta.source': 'challenge' }).lean();
    if (existing) return res.status(409).json({ error: 'A dispute is already pending for this challenge.', dispute: existing });
    const summary = `Challenge dispute (${challenge.quizTitle || challenge.quizId}): ${challenge.challengerUsername || challenge.challengerId} vs ${challenge.friendUsername || challenge.friendId} — ${reason.trim().slice(0, 200)}`;
    await queueModItem('dispute', challengeId, summary, { authorId: req.user.id, reportedBy: req.user.id, source: 'challenge', challengeId, quizId: challenge.quizId, quizTitle: challenge.quizTitle });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Quiz question review (#18) ─────────────────────────────────────────
// GET /api/mod-tools/quiz-questions?status=pending — the proposal queue.
// POST /api/mod-tools/quiz-questions — any member proposes a written
// question (the queue needs an intake; none existed). Approve / reject
// record the decision (+ AdminLog + notify the proposer); approving does
// NOT insert the question into a quiz — see the model comment.
router.get('/quiz-questions', authenticateToken, requireModTool('quiz-question-review'), async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    if (!['pending', 'approved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Unknown status.' });
    }
    const rows = await QuizQuestionProposal.find({ status }).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ questions: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/quiz-questions', authenticateToken, async (req, res) => {
  try {
    const { question, answerText, keywords, timeLimit } = req.body || {};
    if (!question || typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ error: 'question is required.' });
    }
    if (question.trim().length > 1000) return res.status(400).json({ error: 'question is too long (max 1000 characters).' });
    if (!answerText || typeof answerText !== 'string' || !answerText.trim()) {
      return res.status(400).json({ error: 'answerText is required for a written question.' });
    }
    const me = await User.findOne({ id: req.user.id }).lean();
    const id = `qqp_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const doc = await QuizQuestionProposal.findOneAndUpdate(
      { id },
      { $set: { id, question: question.trim(), kind: 'written', answerText: answerText.trim().slice(0, 1000), keywords: Array.isArray(keywords) ? keywords.map((k) => String(k).slice(0, 100)).slice(0, 20) : [], timeLimit: [15, 30, 60].includes(Number(timeLimit)) ? Number(timeLimit) : 30, submittedBy: req.user.id, submittedByName: me?.username || me?.name || '', status: 'pending', createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    res.json({ success: true, question: doc });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function decideQuizQuestion(req, res, status) {
  try {
    const { note } = req.body || {};
    const doc = await QuizQuestionProposal.findOne({ id: req.params.id }).lean();
    if (!doc) return res.status(404).json({ error: 'Question not found.' });
    if (doc.status !== 'pending') return res.status(409).json({ error: `Question is already ${doc.status}.` });
    const actor = req.adminUser;
    await QuizQuestionProposal.findOneAndUpdate(
      { id: doc.id },
      { $set: { status, reviewedBy: req.user.id, reviewedByName: actor?.name || actor?.username || 'Admin', reviewedAt: Date.now(), note: typeof note === 'string' ? note.slice(0, 500) : '' } }
    );
    await notifyUser(doc.submittedBy, status === 'approved'
      ? `Your written quiz question was approved by a moderator and is now in the question bank.`
      : `Your written quiz question was rejected. ${note || ''}`);
    await logAdminAction({
      byId: req.user.id, byName: actor?.name || actor?.username || 'Admin',
      action: status === 'approved' ? 'Quiz Question Approved' : 'Quiz Question Rejected',
      targetId: doc.id, targetType: 'quiz-question', details: doc.question.slice(0, 120),
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post('/quiz-questions/:id/approve', authenticateToken, requireModTool('quiz-question-review'), (req, res) => decideQuizQuestion(req, res, 'approved'));
router.post('/quiz-questions/:id/reject', authenticateToken, requireModTool('quiz-question-review'), (req, res) => decideQuizQuestion(req, res, 'rejected'));

// ── Signup alerts (#12, P3) ──────────────────────────────────────────
// GET /api/mod-tools/signup-alerts — the 'Fake-ID Signup Alert' AdminLog
// rows PR #105 writes when 3+ accounts are created from one IP/device
// within 24h (server/routes/auth.js). The alert itself is the row —
// there is no separate signup-alert store, so this is a filtered read
// of the activity log, not a new data source.
router.get('/signup-alerts', authenticateToken, requireModTool('signup-alert'), async (req, res) => {
  try {
    const rows = await AdminLog.find({ action: 'Fake-ID Signup Alert' }).sort({ timestamp: -1 }).limit(100).lean();
    res.json({ alerts: rows.map((r) => ({ id: r.id, action: r.action, details: r.details || '', targetId: r.targetId || '', targetType: r.targetType || '', byId: r.deletedBy, byName: r.deletedByName, timestamp: r.timestamp })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Shout moderation (#2, P3) ─────────────────────────────────────────
// GET /api/mod-tools/shouts?q=&userId=&status= — the shouts this tool
// may act on (own list, not content-search: that endpoint needs the
// content-search key, which a shout moderator may not hold).
// POST /hide + /unhide flip Shout.status ('pending' = held, hidden from
// the feed — the same flag the word-filter/mod-queue flows use).
// POST /users/:userId/shout-ban (+ /shout-unban) sets isShadowBanned,
// mirroring the bulk-action branch (staff accounts are never
// shout-banned from a tool — single-user admin flow instead).
// Deleting reuses DELETE /api/shouts/:shoutId, widened in P3 to admit
// the shout-moderation tool key (in addition to the shout.delete power).
router.get('/shouts', authenticateToken, requireModTool('shout-moderation', ['shout.delete']), async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const userId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    if (status && !['live', 'pending'].includes(status)) {
      return res.status(400).json({ error: "status must be 'live' or 'pending'." });
    }
    const filter = {};
    if (q) {
      const regex = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ content: regex }, { username: regex }, { user: regex }];
    }
    if (userId) filter.userId = userId;
    if (status) filter.status = status;
    const rows = await Shout.find(filter).sort({ timestamp: -1 }).limit(50).lean();
    const authorIds = [...new Set(rows.map(s => s.userId).filter(Boolean))];
    const authors = authorIds.length
      ? await User.find({ id: { $in: authorIds } }).select('id userId').lean()
      : [];
    const serialById = new Map(authors.map(u => [u.id, u.userId]));
    res.json({ shouts: rows.map((s) => ({ id: s.id, content: s.content, userId: s.userId, authorSerialUserId: serialById.get(s.userId), username: s.username || s.user, avatar: s.avatar, timestamp: s.timestamp, status: s.status || 'live', isPinned: !!s.isPinned })) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function setShoutVisibility(req, res, status) {
  try {
    const shout = await Shout.findOne({ id: req.params.id }).lean();
    if (!shout) return res.status(404).json({ error: 'Shout not found.' });
    const current = shout.status || 'live';
    if (current === status) {
      return res.status(409).json({ error: status === 'pending' ? 'Shout is already hidden.' : 'Shout is already visible.' });
    }
    await Shout.findOneAndUpdate({ id: shout.id }, { $set: { status } });
    const actor = req.adminUser;
    const actorName = actor?.name || actor?.username || 'Moderator';
    await notifyUser(shout.userId, status === 'pending'
      ? 'Your shout was hidden by a moderator.'
      : 'Your shout is visible again.');
    await logAdminAction({
      byId: req.user.id, byName: actorName,
      action: status === 'pending' ? 'Shout Hidden (mod-tools)' : 'Shout Unhidden (mod-tools)',
      targetId: shout.id, targetType: 'shout', details: (shout.content || '').slice(0, 120),
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post('/shouts/:id/hide', authenticateToken, requireModTool('shout-moderation', ['shout.delete']), (req, res) => setShoutVisibility(req, res, 'pending'));
router.post('/shouts/:id/unhide', authenticateToken, requireModTool('shout-moderation', ['shout.delete']), (req, res) => setShoutVisibility(req, res, 'live'));

async function setShoutBan(req, res, banned) {
  try {
    const { reason } = req.body || {};
    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'reason is required.' });
    }
    const target = await User.findOne({ id: req.params.userId }).lean();
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (target.role === 'admin' || target.role === 'moderator') {
      return res.status(400).json({ error: 'Staff accounts cannot be shout-banned from here — use the Admin Panel.' });
    }
    if (!!target.isShadowBanned === banned) {
      return res.status(409).json({ error: banned ? 'User is already shout-banned.' : 'User is not shout-banned.' });
    }
    const cleanReason = reason.trim();
    const actor = req.adminUser;
    const actorName = actor?.name || actor?.username || 'Moderator';
    await User.findOneAndUpdate({ id: target.id }, { $set: { isShadowBanned: banned } });
    await notifyUser(target.id, banned
      ? `⛔ Your shout privileges have been suspended. Reason: ${cleanReason}`
      : '✅ Your shout privileges have been restored.');
    await logAdminAction({
      byId: req.user.id, byName: actorName,
      action: banned ? 'Shout Ban User (mod-tools)' : 'Shout Unban User (mod-tools)',
      targetId: target.id, targetType: 'user', details: cleanReason,
    });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post('/users/:userId/shout-ban', authenticateToken, requireModTool('shout-moderation', ['user.ban']), (req, res) => setShoutBan(req, res, true));
router.post('/users/:userId/shout-unban', authenticateToken, requireModTool('shout-moderation', ['user.ban']), (req, res) => setShoutBan(req, res, false));

// ── Live quiz manage (#8, P3) ─────────────────────────────────────────
// GET /api/mod-tools/live-quizzes — the live-quiz management view:
// upcoming + live + recently closed live quizzes, newest first.
// Hosting actions reuse the existing staff flows unchanged (POST
// /api/quizzes to create, POST /:quizId/start + /:quizId/close —
// canManageQuiz: host, moderator or admin — and the RP approval queue
// at /mod-tools/rp-reward-approval for placements). Those endpoints
// were already open to every staff member, so narrowing them to one
// tool key would take hosting away from staff who hold it today;
// the tool adds the guarded management view instead.
router.get('/live-quizzes', authenticateToken, requireModTool('live-quiz-manage'), async (req, res) => {
  try {
    const rows = await Quiz.find({ type: 'live' }).sort({ createdAt: -1 }).limit(50).lean();
    res.json({
      quizzes: rows.map((q) => ({
        id: q.id, title: q.title || '', description: q.description || '', type: 'live',
        status: q.isClosed ? 'closed' : (q.startedAt ? 'live' : 'upcoming'),
        startsAt: q.startsAt || null, startedAt: q.startedAt || null, isClosed: !!q.isClosed,
        creatorId: q.creatorId || '', creatorName: q.creatorName || '',
        currentQuestion: q.currentQuestion ?? -1, questionCount: (q.questions || []).length,
        rpPool: q.rpPool ?? null, createdAt: q.createdAt || q.timestamp || null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── IP / device lookup (#22, P3) ───────────────────────────────────────
// GET /api/mod-tools/ip-lookup?ip=&device= — accounts sharing an IP or
// a device. At least one of ip / device is required. This does NOT
// duplicate the matcher: matches are found by direct IP/device equality
// and each match's linked set comes from computeLinkedAccounts() — the
// same fake-ID matcher GET /api/users/:id/linked-accounts uses. Raw IPs
// are never returned: admins see the full IP, moderators see it masked
// (ipForRole), and device fingerprints are never listed (only whether
// the queried device matched).
router.get('/ip-lookup', authenticateToken, requireModTool('ip-device-lookup'), async (req, res) => {
  try {
    const ip = typeof req.query.ip === 'string' ? req.query.ip.trim() : '';
    const device = typeof req.query.device === 'string' ? req.query.device.trim() : '';
    if (!ip && !device) {
      return res.status(400).json({ error: 'Give an IP address (ip) or a device id (device) to look up.' });
    }
    const isAdmin = req.adminUser?.role === 'admin';
    const all = await User.find({}).lean();
    const matched = [];
    for (const u of all) {
      if (!u || !u.id) continue;
      const matchedOn = [];
      if (ip && u.signupIp === ip) matchedOn.push('Same signup IP');
      if (ip && u.lastLoginIp === ip) matchedOn.push('Same last login IP');
      if (device && (u.deviceFingerprints || []).includes(device)) matchedOn.push('Same device');
      if (!matchedOn.length) continue;
      matched.push({ user: u, matchedOn });
      if (matched.length >= 20) break;
    }
    res.json({
      ip: ip ? ipForRole(ip, isAdmin) : '',
      device: device ? 'provided' : '',
      accounts: matched.map(({ user: u, matchedOn }) => {
        const links = computeLinkedAccounts(u, all);
        return {
          user: {
            id: u.id, userId: u.userId, username: u.username || '', avatar: u.avatar || '',
            createdAt: u.createdAt, lastActiveTime: u.lastActiveTime,
            isBanned: !!u.isBanned, isVerified: !!u.isVerified,
            signupIp: ipForRole(u.signupIp, isAdmin), lastLoginIp: ipForRole(u.lastLoginIp, isAdmin),
          },
          matchedOn,
          links: links.map((l) => ({
            user: {
              id: l.user.id, userId: l.user.userId, username: l.user.username || '',
              avatar: l.user.avatar || '', createdAt: l.user.createdAt,
              lastActiveTime: l.user.lastActiveTime, isBanned: !!l.user.isBanned,
              isVerified: !!l.user.isVerified,
            },
            reasons: l.reasons, strength: l.strength,
          })),
        };
      }),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Mod activity stats (#25, P3) ───────────────────────────────────────
// GET /api/mod-tools/mod-activity-stats — per-moderator action counts
// from AdminLog (who did what, how much). Grouped in JS over the log
// rows (no aggregation pipeline — the in-memory harness stubs only
// implement find). Roles come from the User records; actors whose
// account is gone keep their logged name with role 'unknown'.
router.get('/mod-activity-stats', authenticateToken, requireModTool('mod-activity-stats'), async (req, res) => {
  try {
    const rows = await AdminLog.find({}).lean();
    const byActor = new Map();
    const byAction = {};
    for (const r of rows) {
      const id = r.deletedBy || 'unknown';
      if (!byActor.has(id)) byActor.set(id, { userId: id, name: r.deletedByName || '', total: 0, byAction: {}, lastActive: 0 });
      const a = byActor.get(id);
      a.total += 1;
      a.byAction[r.action || '(no action)'] = (a.byAction[r.action || '(no action)'] || 0) + 1;
      if (r.timestamp && r.timestamp > a.lastActive) a.lastActive = r.timestamp;
      if (r.deletedByName && !a.name) a.name = r.deletedByName;
      byAction[r.action || '(no action)'] = (byAction[r.action || '(no action)'] || 0) + 1;
    }
    const ids = [...byActor.keys()].filter((id) => id !== 'unknown');
    const users = ids.length ? await User.find({ id: { $in: ids } }).lean() : [];
    const roleById = new Map(users.map((u) => [u.id, u.role || 'user']));
    const nameById = new Map(users.map((u) => [u.id, u.name || u.username || '']));
    const stats = [...byActor.values()].map((a) => ({
      ...a,
      name: a.name || nameById.get(a.userId) || '',
      role: a.userId === 'unknown' ? 'unknown' : (roleById.get(a.userId) || 'unknown'),
    })).sort((x, y) => y.total - x.total || (y.lastActive || 0) - (x.lastActive || 0));
    res.json({ stats, totals: { totalActions: rows.length, actors: stats.length, byAction } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Moderator tasks (P3 — the core of this phase) ──────────────────────
// POST /tasks (admin): create + assign + set the reward. GET /tasks:
// admin sees all, a moderator sees only their own. PATCH
// /tasks/:id/progress + POST /tasks/:id/complete: the assignee or an
// admin. Completion atomically claims the task (open/in-progress only)
// and then grants the admin-set reward via grantTaskReward() — exactly
// once; a re-complete is a 409 and a grant failure rolls the claim
// back. GET /tasks/history: completed + cancelled tasks (same scoping).
// POST /tasks/:id/cancel (admin): withdraw an open task.
function shapeTask(t) {
  if (!t) return null;
  return {
    id: t.id, title: t.title, description: t.description || '',
    assignedTo: t.assignedTo, assignedToName: t.assignedToName || '',
    createdBy: t.createdBy || '', createdByName: t.createdByName || '',
    rewardType: t.rewardType, rewardAmount: t.rewardAmount,
    status: t.status, progress: t.progress || 0, progressNote: t.progressNote || '',
    rewardGranted: !!t.rewardGranted, rewardGrantedAt: t.rewardGrantedAt || null,
    completedAt: t.completedAt || null, cancelledAt: t.cancelledAt || null,
    createdAt: t.createdAt, updatedAt: t.updatedAt,
  };
}

function taskId() {
  return `task_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
}

async function listTasks(req, res, historyOnly) {
  try {
    const caller = req.adminUser;
    const isAdmin = caller?.role === 'admin';
    const filter = {};
    if (historyOnly) {
      filter.status = { $in: ['completed', 'cancelled'] };
    } else if (req.query.status) {
      if (!['open', 'in-progress', 'completed', 'cancelled'].includes(req.query.status)) {
        return res.status(400).json({ error: 'Unknown status.' });
      }
      filter.status = req.query.status;
    }
    // A moderator only ever sees their own tasks — an assignedTo filter
    // from a moderator is ignored, never honoured.
    if (isAdmin) {
      if (typeof req.query.assignedTo === 'string' && req.query.assignedTo.trim()) {
        filter.assignedTo = req.query.assignedTo.trim();
      }
    } else {
      filter.assignedTo = req.user.id;
    }
    const rows = await ModTask.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    res.json({ tasks: rows.map(shapeTask) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.post('/tasks', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { title, description, assignedTo, rewardType, rewardAmount } = req.body || {};
    if (!title || typeof title !== 'string' || !title.trim() || title.trim().length > 200) {
      return res.status(400).json({ error: 'title is required (max 200 characters).' });
    }
    if (description !== undefined && (typeof description !== 'string' || description.length > 1000)) {
      return res.status(400).json({ error: 'description is at most 1000 characters.' });
    }
    if (!assignedTo || typeof assignedTo !== 'string') {
      return res.status(400).json({ error: 'assignedTo (moderator user id) is required.' });
    }
    const rewardErr = validateReward(rewardType, rewardAmount);
    if (rewardErr) return res.status(400).json({ error: rewardErr });
    const assignee = await User.findOne({ id: assignedTo }).lean();
    if (!assignee) return res.status(404).json({ error: 'Assigned moderator not found.' });
    if (assignee.role !== 'moderator') {
      return res.status(400).json({ error: 'Tasks can only be assigned to a moderator.' });
    }
    const admin = req.adminUser;
    const id = taskId();
    const doc = await ModTask.findOneAndUpdate(
      { id },
      {
        $set: {
          id, title: title.trim(), description: typeof description === 'string' ? description.trim() : '',
          assignedTo, assignedToName: assignee.name || assignee.username || '',
          createdBy: req.user.id, createdByName: admin?.name || admin?.username || 'Admin',
          rewardType, rewardAmount: Number(rewardAmount), status: 'open', progress: 0,
          createdAt: Date.now(), updatedAt: Date.now(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    await notifyUser(assignedTo, `New moderator task: "${title.trim()}" — complete it to earn ${describeReward(rewardType, Number(rewardAmount))}.`);
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Mod Task Created', targetId: assignedTo, targetType: 'user',
      details: `${title.trim()} — reward ${describeReward(rewardType, Number(rewardAmount))}`,
    });
    res.json({ success: true, task: shapeTask(doc) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/tasks', authenticateToken, requireAdminOrMod, (req, res) => listTasks(req, res, false));
router.get('/tasks/history', authenticateToken, requireAdminOrMod, (req, res) => listTasks(req, res, true));

async function loadTaskForActor(req, res) {
  const task = await ModTask.findOne({ id: req.params.id }).lean();
  if (!task) { res.status(404).json({ error: 'Task not found.' }); return null; }
  const caller = req.adminUser;
  if (caller?.role !== 'admin' && task.assignedTo !== req.user.id) {
    res.status(403).json({ error: 'This task is not assigned to you.' });
    return null;
  }
  return task;
}

router.patch('/tasks/:id/progress', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const task = await loadTaskForActor(req, res);
    if (!task) return;
    if (task.status !== 'open' && task.status !== 'in-progress') {
      return res.status(409).json({ error: `Task is already ${task.status}.` });
    }
    const { progress, note } = req.body || {};
    const p = Number(progress);
    if (!Number.isInteger(p) || p < 0 || p > 100) {
      return res.status(400).json({ error: 'progress must be a whole number from 0 to 100.' });
    }
    if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
      return res.status(400).json({ error: 'note is at most 500 characters.' });
    }
    const updated = await ModTask.findOneAndUpdate(
      { id: task.id },
      { $set: { progress: p, progressNote: typeof note === 'string' ? note.slice(0, 500) : (task.progressNote || ''), status: p > 0 ? 'in-progress' : task.status, updatedAt: Date.now() } },
      { new: true }
    ).lean();
    res.json({ success: true, task: shapeTask(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/tasks/:id/complete', authenticateToken, requireAdminOrMod, async (req, res) => {
  try {
    const task = await loadTaskForActor(req, res);
    if (!task) return;
    if (task.status === 'completed' || task.status === 'cancelled') {
      return res.status(409).json({ error: `Task is already ${task.status}.` });
    }
    const now = Date.now();
    // Atomic claim: only an open/in-progress task can flip to
    // completed. A second complete finds no open task and 409s, so
    // the reward below can never run twice for one task.
    const claimed = await ModTask.findOneAndUpdate(
      { id: task.id, status: { $in: ['open', 'in-progress'] } },
      { $set: { status: 'completed', completedAt: now, updatedAt: now } },
      { new: true }
    ).lean();
    if (!claimed) return res.status(409).json({ error: 'Task is already completed or cancelled.' });
    let rewardText;
    try {
      rewardText = await grantTaskReward(task.assignedTo, task.rewardType, task.rewardAmount, { taskId: task.id, title: task.title, actorId: req.user.id, actorName: req.adminUser?.name || req.adminUser?.username });
    } catch (grantErr) {
      // Grant failed (e.g. assignee deleted) — roll the claim back so
      // the task is open again and nothing was granted.
      await ModTask.findOneAndUpdate(
        { id: task.id },
        { $set: { status: task.status, completedAt: undefined, updatedAt: Date.now() } }
      );
      return res.status(500).json({ error: `Reward grant failed: ${grantErr.message}` });
    }
    await ModTask.findOneAndUpdate(
      { id: task.id },
      { $set: { rewardGranted: true, rewardGrantedAt: now } }
    );
    const actor = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: actor?.name || actor?.username || 'Moderator',
      action: 'Mod Task Completed', targetId: task.assignedTo, targetType: 'user',
      details: `${task.title} — ${rewardText} granted`,
    });
    await notifyUser(task.assignedTo, `Task completed: "${task.title}" — you earned ${rewardText}.`);
    const done = await ModTask.findOne({ id: task.id }).lean();
    res.json({ success: true, task: shapeTask(done), reward: rewardText });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/tasks/:id/cancel', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const task = await ModTask.findOne({ id: req.params.id }).lean();
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (task.status === 'completed' || task.status === 'cancelled') {
      return res.status(409).json({ error: `Task is already ${task.status}.` });
    }
    const updated = await ModTask.findOneAndUpdate(
      { id: task.id },
      { $set: { status: 'cancelled', cancelledAt: Date.now(), updatedAt: Date.now() } },
      { new: true }
    ).lean();
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: 'Mod Task Cancelled', targetId: task.assignedTo, targetType: 'user',
      details: task.title,
    });
    await notifyUser(task.assignedTo, `Moderator task cancelled: "${task.title}".`);
    res.json({ success: true, task: shapeTask(updated) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Admin permission management (P3) ───────────────────────────────────
// GET /moderators — admin only: every moderator with their current
// per-tool list, for the permission tick-list UI. GET /registry —
// admin only: the full 26-tool registry (labels included) that the
// tick-list renders. Both are admin-only: a moderator must never be
// able to enumerate the full registry or other moderators' grants.
router.get('/moderators', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const rows = await User.find({ role: 'moderator' }).sort({ username: 1 }).lean();
    res.json({
      moderators: rows.map((u) => ({
        id: u.id, name: u.name || u.username || '', username: u.username || '', avatar: u.avatar || '',
        role: u.role, modToolPermissions: Array.isArray(u.modToolPermissions) ? u.modToolPermissions : [],
        trialModeratorUntil: u.trialModeratorUntil || null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/registry', authenticateToken, requireAdmin, async (req, res) => {
  try {
    res.json({ tools: MOD_TOOL_REGISTRY });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
