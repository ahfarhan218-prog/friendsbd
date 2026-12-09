// Word-filter enforcement + strike application (Phase 1, 2026-12-01).
//
// The word filter is server-side: shouts POST and forum thread/post POST
// call checkTextAgainstFilter() and reject blocked content with a 400
// before anything is stored. A block also records a violation via
// applyStrike(), shared with POST /users/:userId/strike.
//
// ── AUTO-MODERATION FIX (site-features, 2026-12-06) ──────────────────
// Live bug (2026-12-06 02:11): a filter entry saved fine (409 on dup)
// but a shout containing the word still went LIVE. Diagnosis from code:
//   1. The REST create path (shouts POST) DID check before insert —
//      the check itself was correct for a new top-level shout.
//   2. The REAL bypasses were elsewhere, and all three are fixed here:
//      a. Shout REPLIES were never checked: a non-owner re-POST appends
//         `replies[]`, and the filter only ever looked at `body.content`.
//         A blocked word inside a reply went straight into the feed.
//      b. Forum post EDITS (PATCH /posts/:postId) never called the
//         filter at all — editing a clean post into a blocked one went
//         live with no check.
//      c. The frontend adds the shout to local state OPTIMISTICALLY and
//         mongoService.addShout() swallows the 400, so the poster still
//         SEES the blocked shout in their feed (until the next 3s poll
//         replaces the list). Backend half of that fix: the block error
//         is now exactly {error:'blocked-word', word} (contract shape)
//         so the frontend can key on it and roll the optimistic shout
//         back — the frontend worker must implement that rollback.
//   3. `flag` action previously let content go LIVE (only a strike was
//      recorded). Per the contract, flag now inserts with status
//      'pending' + a mod-queue entry, and pending content is hidden
//      from the public feed until a moderator approves it.
// All content entry points now go through enforceText() below — one
// function, used by shouts, forum threads, forum posts and forum edits.
const WordFilter = require('../models/WordFilter');
const User = require('../models/User');
const { logAdminAction, notifyUser } = require('../middleware/admin');
const { sendModAlert } = require('./pushSender');

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Pure word-boundary match (exported for the harness regression test):
// case-insensitive, whole-word/phrase, so "spam" matches "this is
// spam!" but NOT "spammer".
function filterMatches(word, text) {
  if (!word || !text || typeof text !== 'string') return false;
  const re = new RegExp(`\\b${escapeRegExp(String(word).trim())}\\b`, 'i');
  return re.test(text);
}

// Returns { word, action } for the first matching filter entry, else null.
// Matching is case-insensitive, whole-word/phrase (word boundaries), so
// "spam" does not match "spammer". Only action === 'block' rejects;
// action === 'flag' is recorded by the caller as a violation without
// blocking (callers that only block pass through here too — see below).
async function checkTextAgainstFilter(text) {
  if (!text || typeof text !== 'string') return null;
  const filters = await WordFilter.find({}).lean();
  for (const f of filters) {
    if (!f.word) continue;
    if (filterMatches(f.word, text)) return { word: f.word, action: f.action || 'block' };
  }
  return null;
}

// ── Shared enforcement (site-features) ───────────────────────────────
// enforceText() is the ONE function every content entry point calls.
// Returns null when clean, else { word, action }.
// Callers MUST handle both actions:
//   block -> 400 {error:'blocked-word', word} and NO insert.
//   flag  -> insert with status 'pending' + queueModItem('spam-flag', …).
async function enforceText(text) {
  return checkTextAgainstFilter(text);
}

// Create a mod-queue entry (best-effort: never throws). `kind` is one of
// the ModQueue kinds; `meta` carries whatever the action handler needs
// (authorId, word, source collection, …).
//
// ── Elite Member Tools (Phase 4: SOCIAL) ──────────────────────────
// Priority: an item filed by an ACTIVE Elite member is flagged
// priority=true and sorts first in GET /api/mod-queue. The filer id is
// taken from meta.reportedBy / meta.authorId / meta.reporterId and the
// Elite status is re-checked against the live User doc — the flag is
// NEVER read from the request body, so a reporter cannot set it (or
// clear it) for themselves. Items with no identifiable filer (system
// flags, spam detection on an unknown author) stay priority=false.
async function queueModItem(kind, refId, summary, meta) {
  try {
    const ModQueue = require('../models/ModQueue');
    const { isPremiumActive } = require('./membership');
    const filerId = (meta && (meta.reportedBy || meta.authorId || meta.reporterId)) || '';
    let priority = false;
    if (filerId) {
      try {
        const filer = await User.findOne({ id: filerId }).lean();
        priority = isPremiumActive(filer);
      } catch { priority = false; }
    }
    const id = `mq_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    await ModQueue.findOneAndUpdate(
      { id },
      { $set: { id, kind, refId, summary: String(summary || '').slice(0, 500), status: 'pending', reportedBy: (meta && meta.reportedBy) || (meta && meta.authorId) || '', priority, meta: meta || {}, createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    // Browser push to staff only (admins + moderators, fire-and-forget).
    // This is the single funnel: reports, appeals, verification flags,
    // spam flags and duel disputes all queue through here.
    sendModAlert({
      title: 'Moderation alert',
      body: String(summary || 'A new item needs review.').slice(0, 200),
      url: '/mod-queue',
    }).catch(() => {});
    return id;
  } catch (err) {
    console.warn('Mod-queue write failed (non-fatal):', err.message);
    return null;
  }
}

// ── Spam detection (site-features) ───────────────────────────────────
// Pure helpers (normalise / window math) are exported for the harness;
// checkSpam() needs the DB. `docs` are the author's recent items
// ({text, timestamp}) already fetched by the caller.
//   - exact repost of the same normalised text within 60 s -> duplicate60
//   - same normalised text within 10 min -> duplicate10 (auto-flag)
//   - posts in the last 60 s -> rate count (>10 flag, >20 -> 429)
function normalizeText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function spamWindows(recentDocs, text, now = Date.now()) {
  const norm = normalizeText(text);
  let duplicate60 = false;
  let duplicate10 = false;
  let rate = 0;
  for (const d of recentDocs || []) {
    const ts = d.timestamp || d.createdAt || 0;
    if (now - ts < 60 * 1000) rate += 1;
    if (norm && normalizeText(d.content || d.text || '') === norm) {
      if (now - ts < 60 * 1000) duplicate60 = true;
      if (now - ts < 10 * 60 * 1000) duplicate10 = true;
    }
  }
  return { duplicate60, duplicate10, rate };
}

// DB-backed spam check for one author. `fetchRecent` is a caller-supplied
// async fn returning the author's items from the last 10 minutes.
// Returns { duplicate60, duplicate10, rate }.
async function checkSpam(fetchRecent, text, now = Date.now()) {
  const docs = await fetchRecent();
  return spamWindows(docs, text, now);
}

// ── Restricted mode (site-features) ──────────────────────────────────
// A restricted user (restrictedUntil in the future) may not post shouts
// or forum content: callers return 403 {error:'restricted'}.
function isRestricted(user, now = Date.now()) {
  return !!user && !!user.restrictedUntil && Number(user.restrictedUntil) > now;
}

// ── Keyword alerts (site-features) ───────────────────────────────────
// Distinct from word filters: alerts never block, they only notify every
// admin (Notification type KEYWORD_ALERT) + an AdminLog entry. Best
// effort — never throws, never blocks the post.
async function checkKeywordAlerts(text, { userId, source }) {
  try {
    if (!text || typeof text !== 'string') return;
    const KeywordAlert = require('../models/KeywordAlert');
    const Notification = require('../models/Notification');
    const alerts = await KeywordAlert.find({}).lean();
    if (!alerts.length) return;
    const lower = text.toLowerCase();
    const matched = alerts.filter(a => a.keyword && lower.includes(String(a.keyword).toLowerCase()));
    if (!matched.length) return;
    const admins = await User.find({ role: 'admin' }).lean().select('id');
    const author = await User.findOne({ id: userId }).lean();
    const who = author ? (author.username || author.name || userId) : userId;
    for (const m of matched) {
      const msg = `Keyword alert: "${m.keyword}" posted by ${who} (${source || 'content'}).`;
      for (const admin of admins) {
        const id = `kw_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
        await Notification.findOneAndUpdate(
          { id },
          { $set: { id, userId: admin.id, senderId: 'system', senderName: 'System Admin', type: 'KEYWORD_ALERT', message: msg, timestamp: Date.now(), isRead: false } },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        ).catch(() => {});
      }
      await logAdminAction({
        byId: 'system', byName: 'System',
        action: 'Keyword Alert', targetId: userId || '', targetType: 'user',
        details: msg,
      });
    }
  } catch (err) {
    console.warn('Keyword alert failed (non-fatal):', err.message);
  }
}

// Increment a user's strikes by 1. At 3 strikes the user is auto-banned
// (isBanned + tokenVersion bump, so all of their JWTs are revoked at once
// — same revocation rule as admin-update/force-logout) and notified.
// Returns { strikes, banned } or null when the user does not exist.
// `by` is { id, name } of the acting admin, or { id: 'system', name: 'System' }
// for automatic (word-filter) violations.
//
// Admins are exempt from AUTOMATIC strikes: an admin tripping the word
// filter (e.g. while testing it) must never be auto-banned by the system.
// The offending post is still blocked by the caller (400) — only the
// strike/ban consequence is skipped. Manual strikes issued by an acting
// admin (by.id !== 'system') still apply to admins.
async function applyStrike(userId, { reason, by }) {
  const actor = by || { id: 'system', name: 'System' };
  if (actor.id === 'system') {
    const target = await User.findOne({ id: userId }).lean();
    if (target && target.role === 'admin') {
      return { strikes: target.strikes || 0, banned: false };
    }
  }
  const updated = await User.findOneAndUpdate(
    { id: userId },
    { $inc: { strikes: 1 } },
    { new: true }
  ).lean();
  if (!updated) return null;
  const strikes = updated.strikes || 0;
  let banned = !!updated.isBanned;
  if (strikes >= 3 && !updated.isBanned) {
    await User.findOneAndUpdate(
      { id: userId },
      { $set: { isBanned: true }, $inc: { tokenVersion: 1 } }
    );
    banned = true;
  }
  await logAdminAction({
    byId: actor.id,
    byName: actor.name,
    action: banned && strikes >= 3 ? 'Strike issued — auto-banned at 3 strikes' : 'Strike issued',
    targetId: userId,
    targetType: 'user',
    details: reason || '',
  });
  await notifyUser(
    userId,
    banned
      ? `You received a strike (${strikes}/3) and your account has been banned. Reason: ${reason || 'Community guidelines violation'}. You can appeal from the login page.`
      : `You received a strike (${strikes}/3). Reason: ${reason || 'Community guidelines violation'}. 3 strikes results in a ban.`
  );
  return { strikes, banned };
}

module.exports = {
  checkTextAgainstFilter,
  enforceText,
  filterMatches,
  queueModItem,
  normalizeText,
  spamWindows,
  checkSpam,
  isRestricted,
  checkKeywordAlerts,
  applyStrike,
};
