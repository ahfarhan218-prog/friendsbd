// Shout notifications — shared server-side helper (2026-12-06).
// Central gate + send + English message builders for shout reaction /
// reply / mention / reply-reaction notifications. All notification
// writes use Notification.findOneAndUpdate upsert ({_id:false} schema —
// never .create()/.save()). sendNotification never throws: a failed
// notification must never break the shout save that triggered it.
const Notification = require('../models/Notification');
const User = require('../models/User');
const Block = require('../models/Block');
const { isPremiumActive } = require('./membership');
const { firePush } = require('./pushSender');

// Pref key on User.notifPrefs per notification kind. Missing key (or
// missing notifPrefs entirely) defaults to true — notifications on
// unless the owner explicitly turned that kind off.
const PREF_KEY = { reaction: 'shoutReaction', reply: 'shoutReply', mention: 'shoutMention' };

// Normalise one userReactions entry. Legacy rows store a bare reaction
// string; new writes store {reaction, at}. Never rewrite legacy rows.
function normalizeEntry(value, fallbackAt) {
  if (value && typeof value === 'object') {
    return { reaction: String(value.reaction || ''), at: Number(value.at) || fallbackAt || 0 };
  }
  return { reaction: String(value || ''), at: fallbackAt || 0 };
}

// Normalise a whole userReactions map: {userId -> {reaction, at}}.
// Exported so every reader (react handler, who-reacted, top-reacted,
// leaderboard) sees the same shape.
function normalizeUserReactions(map, fallbackAt) {
  const out = {};
  for (const [userId, value] of Object.entries(map || {})) {
    if (!value) continue;
    const n = normalizeEntry(value, fallbackAt);
    if (n.reaction) out[userId] = n;
  }
  return out;
}

// Central gate. Returns false when no notification should be sent:
// self-action, anonymous either side, owner blocked the sender, owner
// muted this shout, or the owner's server-enforced pref for this kind
// is off. All DB reads lean.
async function shouldNotify({ ownerId, senderId, shoutId, kind }) {
  try {
    if (!ownerId || !senderId) return false;
    if (ownerId === senderId) return false; // self — never notify
    if (ownerId === 'anonymous' || senderId === 'anonymous') return false;
    const owner = await User.findOne({ id: ownerId }).lean();
    if (!owner) return false;
    // Owner blocked the sender (any Block row: block or mute).
    const blocked = await Block.findOne({ userId: ownerId, targetUserId: senderId }).lean();
    if (blocked) return false;
    // Owner muted this shout.
    if (Array.isArray(owner.mutedShoutIds) && shoutId && owner.mutedShoutIds.includes(shoutId)) return false;
    // Server-enforced prefs (default true when missing).
    const key = PREF_KEY[kind];
    if (key && owner.notifPrefs && owner.notifPrefs[key] === false) return false;
    return true;
  } catch (err) {
    console.error('shouldNotify error:', err.message);
    return false;
  }
}

// Upsert one notification doc by (userId, id), then push an instant
// toast to the recipient if they are online. Never throws.
async function sendNotification(doc) {
  try {
    if (!doc || !doc.id || !doc.userId) return null;
    const saved = await Notification.findOneAndUpdate(
      { userId: doc.userId, id: doc.id },
      { $set: { ...doc, isRead: false } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    if (global.__socketEmitter && typeof global.__socketEmitter.emitToUser === 'function') {
      try { global.__socketEmitter.emitToUser(doc.userId, 'notification:new', saved || doc); } catch (_) { /* toast is best-effort */ }
    }
    return saved || doc;
  } catch (err) {
    console.error('sendNotification error:', err.message);
    return null;
  }
}

// Resolve display names for a list of user ids. Unknown / deleted
// users fall back to 'Someone' (no fake data, no avatar).
async function resolveNames(userIds) {
  const users = await User.find({ id: { $in: userIds } }).lean().select('id name username avatar isPremium premiumExpiry premiumUntil activeCosmetics');
  const byId = new Map(users.map(u => [u.id, u]));
  return userIds.map(id => {
    const u = byId.get(id);
    // Elite Tools (Phase 2): live Elite status rides along so the
    // who-reacted list can show the crown badge (active Elite only —
    // an expired Elite's flag alone is not enough).
    const elite = isPremiumActive(u);
    // Animated name rides with live Elite only ('' otherwise), same
    // gating as the shout feed — who-reacted / leaderboard render it.
    return { userId: id, name: (u && (u.name || u.username)) || 'Someone', username: u ? u.username : undefined, avatar: u ? u.avatar : undefined, isPremium: elite, nameColor: elite ? (u?.activeCosmetics?.nameColor || '') : '' };
  });
}

// ── English message builders ────────────────────────────────────────
// Grouped reaction text: 1 / 2 / 3+ reactors.
function reactionGrouped(reactors) {
  // reactors: [{name, reaction}] — first reactor's emoji is used for the
  // single-reactor form; the grouped forms name reactors only.
  const names = reactors.map(r => r.name);
  if (names.length === 1) {
    const emoji = reactors[0].reaction ? ` ${reactors[0].reaction}` : '';
    return `${names[0]} reacted${emoji} to your shout`;
  }
  if (names.length === 2) return `${names[0]} and ${names[1]} reacted to your shout`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} ${names.length - 2 === 1 ? 'other' : 'others'} reacted to your shout`;
}
function replyMessage(senderName) { return `${senderName} replied to your shout`; }
function mentionMessage(senderName) { return `${senderName} mentioned you in a reply`; }
function replyReactionMessage(senderName, reaction) {
  return `${senderName} reacted ${reaction || '❤️'} to your reply`;
}
function milestoneMessage(count) { return `🎉 Your shout got ${count} reactions!`; }

// @username tokens, lower-cased, de-duplicated (mirrors the client-side
// handleMentions regex in services/notificationService.ts).
function parseMentions(content) {
  if (typeof content !== 'string') return [];
  const matches = [...content.matchAll(/@([a-zA-Z0-9_]+)/g)];
  return Array.from(new Set(matches.map(m => m[1].toLowerCase())));
}

// Resolve @usernames to User docs, case-insensitive.
async function resolveMentionedUsers(usernames) {
  if (!usernames.length) return [];
  const users = await User.find({ username: { $in: usernames } })
    .collation({ locale: 'en', strength: 2 }).lean().select('id name username avatar');
  return users;
}

// Blocked-user ids for a viewer (same Block filter as the feed).
async function blockedUserIds(viewerId) {
  if (!viewerId) return new Set();
  const blocks = await Block.find({ userId: viewerId }).lean().select('targetUserId');
  return new Set(blocks.map(b => b.targetUserId));
}

// Notify the shout owner + @mentioned users for replies that were
// actually stored. Call AFTER the shout save succeeds; never throws.
// - savedReplies: the replies array as stored (post-filter).
// - preSaveIds: ids present before this save (new = not in this set).
// - senderId: the token holder who posted the replies.
// - senderUser: resolved sender doc (name/username/avatar) or null.
async function notifyForNewReplies({ shoutId, ownerId, savedReplies, preSaveIds, senderId, senderUser }) {
  try {
    if (!Array.isArray(savedReplies)) return;
    const senderName = (senderUser && (senderUser.name || senderUser.username)) || 'Someone';
    const senderAvatar = (senderUser && senderUser.avatar) || '';
    const link = `/shouts?id=${shoutId}`;
    const newReplies = savedReplies.filter(r => r && r.id && !(preSaveIds || new Set()).has(r.id));
    for (const reply of newReplies) {
      const replySenderId = reply.userId || senderId;
      const replySenderName = reply.userName || senderName;
      // Owner REPLY notification (one doc per sender per shout).
      if (await shouldNotify({ ownerId, senderId: replySenderId, shoutId, kind: 'reply' })) {
        await sendNotification({
          id: `reply:${shoutId}:${replySenderId}`,
          userId: ownerId,
          senderId: replySenderId,
          senderName: replySenderName,
          senderAvatar: reply.userAvatar || senderAvatar,
          type: 'REPLY',
          message: replyMessage(replySenderName),
          timestamp: reply.timestamp || Date.now(),
          link,
          shoutId,
        });
        // Browser push (fire-and-forget; never breaks the reply save).
        firePush(ownerId, 'shout-reply', {
          title: `${replySenderName} replied to your shout`,
          body: String(reply.content || '').slice(0, 200),
          url: link,
          replyUrl: link,
          tag: `friendsbd:reply:${shoutId}`,
        });
      }
      // @mentions inside this reply: every mentioned user except the
      // sender and the shout owner (the owner already got the REPLY
      // notification above).
      const mentioned = await resolveMentionedUsers(parseMentions(reply.content));
      for (const target of mentioned) {
        if (!target || !target.id || target.id === replySenderId || target.id === ownerId) continue;
        if (await shouldNotify({ ownerId: target.id, senderId: replySenderId, shoutId, kind: 'mention' })) {
          await sendNotification({
            id: `mention:${shoutId}:${replySenderId}:${target.id}`,
            userId: target.id,
            senderId: replySenderId,
            senderName: replySenderName,
            senderAvatar: reply.userAvatar || senderAvatar,
            type: 'MENTION',
            message: mentionMessage(replySenderName),
            timestamp: reply.timestamp || Date.now(),
            link,
            shoutId,
          });
          // Browser push (fire-and-forget).
          firePush(target.id, 'shout-mention', {
            title: `${replySenderName} mentioned you`,
            body: String(reply.content || '').slice(0, 200),
            url: link,
            replyUrl: link,
            tag: `friendsbd:mention:${shoutId}:${target.id}`,
          });
        }
      }
    }
  } catch (err) {
    console.error('notifyForNewReplies error:', err.message);
  }
}

module.exports = {
  normalizeUserReactions,
  normalizeEntry,
  shouldNotify,
  sendNotification,
  resolveNames,
  reactionGrouped,
  replyMessage,
  mentionMessage,
  replyReactionMessage,
  milestoneMessage,
  parseMentions,
  resolveMentionedUsers,
  blockedUserIds,
  notifyForNewReplies,
  PREF_KEY,
};
