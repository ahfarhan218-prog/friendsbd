const express = require('express');
const router = express.Router();
const Message = require('../models/Message');
const Conversation = require('../models/Conversation');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { firePush } = require('../utils/pushSender');
const { isPremiumActive } = require('../utils/membership');

// Allow-list helper: only the named fields from `source` are kept.
function pick(source, keys) {
  const out = {};
  if (!source) return out;
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

// C-4: a missing Conversation document DENIES access — never allow.
// (The old code returned true for a missing doc ("legacy behaviour"), so
// anyone who could guess a deterministic pm_ id could read DMs whose
// Conversation row was never saved.)

// DM conversation ids are deterministic: pm_<sortedUserA>_<sortedUserB>
// (see utils/convId.ts). User ids themselves contain underscores, so the
// two participants cannot be recovered by a naive split — try every split
// point and accept the one where BOTH halves are real user ids.
async function derivePmParticipants(convId) {
  if (typeof convId !== 'string' || !convId.startsWith('pm_')) return null;
  const parts = convId.slice(3).split('_');
  for (let i = 1; i < parts.length; i++) {
    const a = parts.slice(0, i).join('_');
    const b = parts.slice(i).join('_');
    if (a === b) continue;
    const found = await User.find({ id: { $in: [a, b] } }).lean().select('id');
    if (found.length === 2) return [a, b];
  }
  return null;
}

// True when `userId` may see/write this conversation. When no Conversation
// document exists, the ONLY way in is a pm_ id whose two encoded
// participants are real users and include the caller — in that case the
// document is created server-side from the id itself (never from client
// input), so the first message of a brand-new DM still works. Every other
// missing document denies access.
async function isParticipant(convId, userId) {
  const conv = await Conversation.findOne({ id: convId }).lean();
  if (conv) return (conv.participantIds || []).includes(userId);
  const participants = await derivePmParticipants(convId);
  if (!participants || !participants.includes(userId)) return false;
  await Conversation.findOneAndUpdate(
    { id: convId },
    { $setOnInsert: { id: convId, participantIds: participants, isGroup: false } },
    { upsert: true, new: true }
  ).catch(() => {});
  return true;
}

// ── MESSAGES ──────────────────────────────────────

// GET messages for a conversation — private DM content, so the caller must
// be authenticated and a participant (missing Conversation doc → deny,
// except for a pm_ id that names the caller — see isParticipant).
router.get('/conv/:convId/messages', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const messages = await Message.find({ convId: req.params.convId })
      .sort({ timestamp: 1 }).limit(200).lean();
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST send message to a conversation — sender identity comes from the token.
router.post('/conv/:convId/messages', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    // Block enforcement: a blocked user cannot DM the blocker (either
    // direction — if either side blocked the other, messaging is closed).
    const Block = require('../models/Block');
    const conv = await Conversation.findOne({ id: req.params.convId }).lean();
    const participants = conv ? (conv.participantIds || []) : (await derivePmParticipants(req.params.convId)) || [];
    const otherId = participants.find(p => p !== req.user.id);
    if (otherId) {
      const blocked = await Block.findOne({
        $or: [
          { userId: req.user.id, targetUserId: otherId, kind: 'block' },
          { userId: otherId, targetUserId: req.user.id, kind: 'block' },
        ],
      }).lean();
      if (blocked) {
        return res.status(403).json({ error: 'Messaging is not available with this user.' });
      }
    }
    const sender = await User.findOne({ id: req.user.id }).lean();
    const msg = {
      ...pick(req.body, ['id', 'text', 'time', 'timestamp', 'senderPublicKey', 'isEncrypted', 'displayText']),
      convId: req.params.convId,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || req.body.senderName || 'Unknown',
      senderAvatar: sender?.avatar || req.body.senderAvatar || '',
      isRead: false,
    };
    if (!msg.id) msg.id = 'M' + Date.now();
    if (!msg.timestamp) msg.timestamp = Date.now();
    await Message.findOneAndUpdate(
      { convId: req.params.convId, id: msg.id },
      { $set: msg },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    // FIX-16: a sent message must create/update the chat-list entry for
    // BOTH sides. Previously only the Message row was saved (and the
    // Conversation row was only ever created bare, with no lastMessage /
    // lastTimestamp), so the recipient's PMS list never showed the chat —
    // "NO CHATS FOUND" even after a message was sent. The sender's client
    // used to paper over this with localStorage, which the recipient never
    // sees. Update the shared Conversation doc here instead: last message
    // preview (never the ciphertext of an encrypted message), timestamp,
    // and +1 unread for every other participant.
    try {
      const conv = await Conversation.findOne({ id: req.params.convId }).lean();
      const participants = conv ? (conv.participantIds || []) : (await derivePmParticipants(req.params.convId)) || [];
      if (participants.length > 0) {
        const preview = msg.isEncrypted
          ? '🔒 Encrypted message'
          : String(msg.displayText || msg.text || '').slice(0, 200);
        const inc = {};
        for (const p of participants) {
          if (p !== req.user.id) inc[`unread_${p}`] = 1;
        }
        const convUpdate = {
          $set: { lastMessage: preview, lastTimestamp: msg.timestamp, lastSenderId: req.user.id },
        };
        // An empty $inc object is rejected by MongoDB, so only add it when
        // there is another participant to count unread for.
        if (Object.keys(inc).length > 0) convUpdate.$inc = inc;
        await Conversation.findOneAndUpdate(
          { id: req.params.convId },
          convUpdate,
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
      }
    } catch (convErr) {
      console.warn('Conversation update after send failed (non-fatal):', convErr.message);
    }
    // Browser push to the OTHER participant only (never the sender's own
    // message). Fire-and-forget; the recipient's pref gates it.
    if (otherId) {
      // Circular popup (2026-12-16): instant socket event to the
      // recipient on any page — sender name/avatar only, NO message
      // text in the payload by design.
      try {
        if (global.__socketEmitter) {
          global.__socketEmitter.emitToUser(otherId, 'inbox:message', {
            senderId: req.user.id,
            senderName: msg.senderName,
            senderAvatar: msg.senderAvatar,
            convId: req.params.convId,
            timestamp: msg.timestamp,
          });
        }
      } catch (_) { /* popup is best-effort; badge poll still lands */ }
      const preview = msg.isEncrypted
        ? '🔒 You received an encrypted message. Tap to read it in your inbox.'
        : String(msg.displayText || msg.text || '').slice(0, 200);
      firePush(otherId, 'inbox-message', {
        title: `💬 New message from ${msg.senderName}`,
        body: preview,
        url: `/inbox?conv=${encodeURIComponent(req.params.convId)}`,
        replyUrl: `/inbox?conv=${encodeURIComponent(req.params.convId)}`,
        tag: `friendsbd:dm:${req.params.convId}`,
        actions: [{ action: 'open', title: 'Open' }, { action: 'reply', title: 'Reply' }],
      });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH mark message as read
router.patch('/conv/:convId/messages/:msgId/read', authenticateToken, async (req, res) => {
  try {
    if (!(await isParticipant(req.params.convId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    await Message.findOneAndUpdate(
      { convId: req.params.convId, id: req.params.msgId, senderId: { $ne: req.user.id } },
      { $set: { isRead: true } }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CONVERSATIONS ─────────────────────────────────

// GET conversations for a user — ONLY the user themselves (2026-12-22:
// admin exception removed; nobody, admin included, may list another
// member's inbox).
router.get('/conversations/:userId', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    // Bigger Inbox (Elite, Group D): the conversation list shows the
    // latest 50 for everyone, 200 for active Elite — decided from the
    // caller's live DB record, never a client/JWT claim.
    const caller = await User.findOne({ id: req.user.id }).lean();
    const limit = isPremiumActive(caller) ? 200 : 50;
    const convs = await Conversation.find({ participantIds: req.params.userId })
      .sort({ lastTimestamp: -1 }).limit(limit).lean();
    res.json(convs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET unread message count — only the user themselves.
router.get('/conversations/:userId/unread-count', authenticateToken, async (req, res) => {
  try {
    if (req.params.userId !== req.user.id) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const convs = await Conversation.find({ participantIds: req.params.userId }).lean();
    let count = 0;
    const field = `unread_${req.params.userId}`;
    convs.forEach(c => { count += (c[field] || 0); });
    res.json({ count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST save/update conversation metadata.
//
// C-4: this endpoint NEVER upserts by a client-supplied id with
// caller-chosen participants. Rules:
//  - The caller must be among the participants.
//  - New conversation: every participant must be a real user, and a pm_
//    id must encode exactly the two participants (pm_<sortedA>_<sortedB>)
//    — an attacker can no longer post pm_<victimA>_<victimB> with
//    themselves added and take over two strangers' DM.
//  - Existing conversation: the caller must ALREADY be a participant, and
//    the participant list can never change through this endpoint — only
//    metadata (last message / timestamps / group name / icon) and unread
//    counters for existing participants are updated.
router.post('/conversations', authenticateToken, async (req, res) => {
  try {
    const body = req.body || {};
    const convId = body.id;
    if (typeof convId !== 'string' || !convId.trim()) {
      return res.status(400).json({ error: 'Conversation id is required' });
    }
    const requested = Array.isArray(body.participantIds)
      ? [...new Set(body.participantIds.filter(p => typeof p === 'string' && p))]
      : [];
    if (!requested.includes(req.user.id)) {
      return res.status(403).json({ error: 'You must be a participant of this conversation.' });
    }

    const existing = await Conversation.findOne({ id: convId }).lean();
    if (existing) {
      const stored = existing.participantIds || [];
      if (!stored.includes(req.user.id)) {
        return res.status(403).json({ error: 'You must be a participant of this conversation.' });
      }
      if (
        requested.length > 0 &&
        JSON.stringify([...requested].sort()) !== JSON.stringify([...stored].sort())
      ) {
        return res.status(403).json({ error: 'Conversation participants cannot be changed here.' });
      }
      // Privacy/integrity (2026-12-22): clients may only reset their OWN
      // unread counter here. lastMessage/lastTimestamp/lastSenderId are
      // written by the server when a real message is sent — a client
      // $set could inject a fake preview into every participant's list,
      // and unread_<other> could fake badges on someone else's inbox.
      const conv = {};
      if (body[`unread_${req.user.id}`] === 0) conv[`unread_${req.user.id}`] = 0;
      if (Object.keys(conv).length === 0) return res.json({ success: true });
      await Conversation.findOneAndUpdate({ id: convId }, { $set: conv }, { new: true });
      return res.json({ success: true });
    }

    // ── New conversation: validate every participant server-side ──
    if (requested.length === 0 || requested.length > 50) {
      return res.status(400).json({ error: 'A conversation needs 1–50 participants.' });
    }
    const foundUsers = await User.find({ id: { $in: requested } }).lean().select('id');
    if (foundUsers.length !== requested.length) {
      return res.status(400).json({ error: 'Unknown participant.' });
    }
    if (convId.startsWith('pm_')) {
      if (requested.length !== 2) {
        return res.status(400).json({ error: 'A direct conversation has exactly two participants.' });
      }
      const expected = `pm_${[...requested].sort().join('_')}`;
      if (convId !== expected) {
        return res.status(400).json({ error: 'Conversation id does not match its participants.' });
      }
    }
    // No client-supplied preview/timestamp/unread on creation either:
    // the row starts blank and the first real message fills it in.
    const conv = {
      ...pick(body, ['isGroup', 'groupName', 'icon']),
      id: convId,
      participantIds: requested,
    };
    await Conversation.findOneAndUpdate(
      { id: convId },
      { $setOnInsert: conv },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST send message notification — verified against a real message.
// The caller and recipient must BOTH be participants of convId, and the
// preview is derived from the caller's latest stored message in that
// conversation (never client-supplied text), so nobody can inject a
// fake "sent you a message" alert into another member's inbox.
router.post('/message-notification', authenticateToken, async (req, res) => {
  try {
    const { recipientId, convId } = req.body || {};
    if (!recipientId || !convId || recipientId === req.user.id) {
      return res.status(400).json({ error: 'recipientId and convId are required' });
    }
    if (!(await isParticipant(convId, req.user.id)) || !(await isParticipant(convId, recipientId))) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const latest = await Message.findOne({ convId, senderId: req.user.id })
      .sort({ timestamp: -1 }).lean();
    if (!latest) return res.status(400).json({ error: 'No message to notify about.' });
    const sender = await User.findOne({ id: req.user.id }).lean();
    const preview = latest.isEncrypted
      ? '🔒 Encrypted message'
      : String(latest.displayText || latest.text || '').slice(0, 50);
    const notif = {
      id: `msg_notif_${latest.id}`,
      userId: recipientId,
      senderId: req.user.id,
      senderName: sender?.name || sender?.username || 'Someone',
      senderAvatar: sender?.avatar || '',
      type: 'MESSAGE',
      message: `sent you a message: "${preview}${preview.length >= 50 ? '...' : ''}"`,
      timestamp: latest.timestamp || Date.now(),
      isRead: false,
      link: `/inbox?userId=${req.user.id}`,
      convId,
    };
    await Notification.findOneAndUpdate(
      { userId: recipientId, id: notif.id },
      { $setOnInsert: notif },
      { upsert: true, new: true }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
