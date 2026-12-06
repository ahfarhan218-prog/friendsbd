// Word-filter enforcement + strike application (Phase 1, 2026-12-01).
//
// The word filter is server-side: shouts POST and forum thread/post POST
// call checkTextAgainstFilter() and reject blocked content with a 400
// before anything is stored. A block also records a violation via
// applyStrike(), shared with POST /users/:userId/strike.
const WordFilter = require('../models/WordFilter');
const User = require('../models/User');
const { logAdminAction, notifyUser } = require('../middleware/admin');

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    const re = new RegExp(`\\b${escapeRegExp(f.word.trim())}\\b`, 'i');
    if (re.test(text)) return { word: f.word, action: f.action || 'block' };
  }
  return null;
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

module.exports = { checkTextAgainstFilter, applyStrike };
