// System shouts (2026-12-23): District Conquest events and winner-list
// messages are posted by Chatgirl/System, never as the member. They stay
// visible in the shout feed but carry isSystem so every Top Shouter /
// Highlights / activity / achievement count excludes them (no AP/XP is
// granted on this path either — it bypasses the member shout route).
const crypto = require('crypto');
const Shout = require('../models/Shout');
const User = require('../models/User');

const CHATGIRL_ID = 'bot_chatgirl';
const CHATGIRL_NAME = 'Chatgirl';
const CHATGIRL_USERNAME = 'chatgirl';
const { CHATGIRL_AVATAR } = require('./chatgirlAvatar');

// Legacy rows posted before isSystem existed: District shouts have the
// dcshout_ id prefix; quiz celebration shouts were authored by 'system'.
function isSystemShout(s) {
  if (!s) return false;
  if (s.isSystem === true) return true;
  const id = String(s.id || '');
  if (id.startsWith('dcshout_') || id.startsWith('sysshout_')) return true;
  if (s.userId === 'system' && /^🎉 .* finished .* — .* RP!$/.test(String(s.content || ''))) return true;
  return false;
}
// Mongo filter fragment excluding system + legacy system shouts.
const NOT_SYSTEM_SHOUT = {
  isSystem: { $ne: true },
  id: { $not: /^(dcshout_|sysshout_)/ },
};

async function postSystemShout({ content, source, dedupeKey, subjectId, timestamp } = {}) {
  const text = String(content || '').trim().slice(0, 500);
  if (!text) return null;
  const id = dedupeKey
    ? `sysshout_${crypto.createHash('sha256').update(String(dedupeKey)).digest('hex').slice(0, 32)}`
    : `sysshout_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  let avatar = CHATGIRL_AVATAR;
  try {
    const bot = await User.findOne({ id: CHATGIRL_ID }).select('avatar').lean();
    if (bot && bot.avatar && !String(bot.avatar).includes('picsum.photos')) avatar = bot.avatar;
  } catch (_) { /* fallback avatar */ }
  const doc = {
    id, user: CHATGIRL_NAME, username: CHATGIRL_USERNAME, userId: CHATGIRL_ID,
    avatar, content: text, time: 'now', timestamp: timestamp || Date.now(),
    userReactions: {}, replies: [], status: 'live',
    isSystem: true, isOfficial: true,
    systemSource: String(source || 'system').slice(0, 60),
    systemSubjectId: subjectId ? String(subjectId).slice(0, 120) : undefined,
  };
  // $setOnInsert: a retry with the same dedupeKey never duplicates and
  // never resets reactions/replies on the existing row.
  const saved = await Shout.findOneAndUpdate(
    { id }, { $setOnInsert: doc },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  try {
    if (global.__socketEmitter) global.__socketEmitter.emitToRoom('shouts', 'shout:created', saved);
  } catch (_) { /* live push best-effort; poller picks it up */ }
  return saved;
}

// One-time-safe migration: re-author identifiable legacy District /
// quiz-celebration shouts to Chatgirl + isSystem. Idempotent (matches
// only rows not yet marked), run at server start.
async function migrateLegacySystemShouts() {
  const set = {
    user: CHATGIRL_NAME, username: CHATGIRL_USERNAME, userId: CHATGIRL_ID,
    avatar: CHATGIRL_AVATAR, isSystem: true, isOfficial: true,
  };
  // Fix the seeded random photo avatar wherever it already landed.
  await User.updateOne(
    { id: CHATGIRL_ID, avatar: /picsum\.photos/ },
    { $set: { avatar: CHATGIRL_AVATAR } }
  ).catch(() => null);
  await Shout.updateMany(
    { userId: CHATGIRL_ID, avatar: /picsum\.photos/ },
    { $set: { avatar: CHATGIRL_AVATAR } }
  ).catch(() => null);
  const dc = await Shout.updateMany(
    { id: /^dcshout_/, isSystem: { $ne: true } },
    { $set: { ...set, systemSource: 'district-conquest' } }
  );
  const quiz = await Shout.updateMany(
    { userId: 'system', content: /^🎉 .* finished .* — .* RP!$/, isSystem: { $ne: true } },
    { $set: { ...set, systemSource: 'winner' } }
  );
  return { district: dc.modifiedCount || 0, winner: quiz.modifiedCount || 0 };
}

module.exports = {
  CHATGIRL_ID, CHATGIRL_NAME, isSystemShout, NOT_SYSTEM_SHOUT,
  postSystemShout, migrateLegacySystemShouts,
};
